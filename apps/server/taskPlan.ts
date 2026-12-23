import type { DatabaseSync } from 'node:sqlite';
import type { Workflow } from '../../packages/contracts/index.ts';
import {
  taskPlanLimits as limits,
  type TaskPlanRequest,
  type TaskPlanResult,
  type TaskPlanEvent,
} from '../../packages/contracts/taskPlan.ts';
import { aiSettings, globalAiSettings, projectInfo } from './aiSettings.ts';
import { chooseModel } from './analysisPolicy.ts';
import { chatImages } from './chatImages.ts';
import { CodexError } from './codex-process.ts';
import { excerpt } from './directorModel.ts';
import { domainContext, sharedDomain } from './domainContext.ts';
import { domainId } from './domainInput.ts';
import { roster } from './migration.ts';
import { activeBoard, fields, reject } from './projects.ts';
import { reserveSkillRequest } from './skillRun.ts';
import {
  checkedMessage,
  parsePlan,
  planPrompt,
  planSchema,
  visibleStream,
} from './taskPlanModel.ts';
import type { Runner } from './team.ts';

function parseRequest(raw: unknown): TaskPlanRequest {
  const b = fields(raw, [
    'purpose',
    'version',
    'projectVersion',
    'boardId',
    'domainId',
    'messages',
    'images',
    'shareImages',
  ]);
  if (
    (b.purpose !== 'discuss' && b.purpose !== 'draft') ||
    !Number.isSafeInteger(b.version) ||
    !Number.isSafeInteger(b.projectVersion) ||
    !Array.isArray(b.messages) ||
    b.messages.length < 1 ||
    b.messages.length > limits.messages
  )
    reject('업무 의논 요청과 대화 길이를 확인해 주세요.');
  let total = 0;
  const messages = b.messages.map((item): TaskPlanRequest['messages'][number] => {
    const { role, text } = fields(item, ['role', 'text']);
    if (
      (role !== 'user' && role !== 'director') ||
      typeof text !== 'string' ||
      !text.trim() ||
      text.length > limits[role] ||
      /[\0-\x08\x0b\x0c\x0e-\x1f\x7f\p{Cs}]/u.test(text)
    )
      reject('대화 내용과 글자 수를 확인해 주세요.');
    total += text.length;
    if (total > limits.total)
      reject('대화가 너무 깁니다. 핵심 내용을 정리해 새 의논을 시작해 주세요.');
    return { role, text: checkedMessage(text) };
  });
  if (messages[0].role !== 'user' || (b.purpose === 'discuss' && messages.at(-1)?.role !== 'user'))
    reject('의논할 내용을 입력해 주세요.');
  if ((b.images !== undefined || b.shareImages !== undefined) && b.shareImages !== true)
    reject('이번 요청의 이미지 전송을 확인하세요.');
  return {
    purpose: b.purpose,
    version: Number(b.version),
    projectVersion: Number(b.projectVersion),
    ...(b.boardId !== undefined && { boardId: domainId(b.boardId) }),
    ...(b.domainId !== undefined && { domainId: domainId(b.domainId) }),
    messages,
    ...(b.shareImages === true && { images: chatImages(b.images), shareImages: true }),
  };
}

// Resolve an explicit destination locally even when its domain is private.
// In automatic mode never send or pick an unrelated private domain.
function destinations(db: DatabaseSync, projectId: string, req: TaskPlanRequest) {
  const rows = db
    .prepare(
      `SELECT b.id,b.name,b.workflow,d.name AS domain,
         (b.domainId IS NULL OR json_type(d.settings,'$.share')='true') AS shared
       FROM boards b LEFT JOIN domains d ON b.domainId=d.id AND b.projectId=d.projectId
       WHERE b.projectId=$project AND b.active=1 AND b.archived=0 AND (b.domainId IS NULL OR d.archived=0)
         AND ($board IS NULL OR b.id=$board) AND ($domain IS NULL OR b.domainId=$domain)
         AND (b.domainId IS NULL OR json_type(d.settings,'$.share')='true' OR $board IS NOT NULL OR $domain IS NOT NULL)
       ORDER BY d.position,b.position,b.id LIMIT 201`,
    )
    .all({ $project: projectId, $board: req.boardId ?? null, $domain: req.domainId ?? null });
  if (!rows.length) reject('이 프로젝트에서 사용할 도메인이나 채널을 선택해 주세요.', 409);
  if (rows.length > 200) reject('채널이 많습니다. 도메인이나 채널을 먼저 선택해 주세요.', 409);
  const shared = rows.filter((b) => b.shared);
  const choices = shared.length
    ? shared.map((b, i) => ({
        ref: 'C' + (i + 1),
        name: excerpt(String(b.name), 60),
        workflow: b.workflow,
        ...(b.domain && { domain: excerpt(String(b.domain), 60) }),
      }))
    : [{ ref: 'C1' }];
  function resolve(channel: string, workflow: Workflow) {
    const index = choices.findIndex((c) => c.ref === channel);
    if (index === -1) reject('선택한 채널을 확인해 주세요.', 409);
    // All rows belong to the same explicitly selected, unshared domain
    // in this branch. Choose by workflow without sending its metadata.
    return String(
      (
        shared[index] ??
        rows.find((b) => b.workflow === workflow) ??
        rows.find((b) => b.workflow === 'general') ??
        rows[0]
      ).id,
    );
  }
  let domain;
  if (shared.length && (req.boardId || req.domainId)) {
    const scope = sharedDomain(db, projectId, String(shared[0].id));
    if (scope) {
      const context = domainContext(scope, req.messages.map((m) => m.text).join(' '));
      domain = req.boardId ? context : { ...context, channel: undefined, collaboration: undefined };
    }
  }
  return { choices, resolve, domain };
}

export async function taskPlan(
  db: DatabaseSync,
  tx: <T>(work: () => T) => T,
  projectId: string,
  key: string,
  raw: unknown,
  runner: Runner,
  abort: AbortSignal,
  emit: (event: TaskPlanEvent) => void,
): Promise<TaskPlanResult> {
  const req = parseRequest(raw);
  const signal = AbortSignal.any([abort, AbortSignal.timeout(150000)]);
  const status = (text: string) => emit({ type: 'status', text });
  // Avoid reparsing the full local skill catalogue for every streamed word.
  // data_version covers other SQLite connections, total_changes covers this one.
  const changes = db.prepare('PRAGMA data_version');
  const local = db.prepare('SELECT total_changes() AS n');
  let checkedRevision: string | undefined;
  function check() {
    if (signal.aborted)
      reject(abort.aborted ? '의논을 중지했습니다.' : '응답 시간이 길어 요청을 중단했습니다.', 409);
    const revision = changes.get()!.data_version + '/' + local.get()!.n;
    if (revision === checkedRevision) return;
    const info = projectInfo(db, projectId);
    if (
      info.archived ||
      info.version !== req.projectVersion ||
      globalAiSettings(db).version !== req.version
    )
      reject('프로젝트나 AI 설정이 변경됐습니다. 전송 범위를 다시 확인해 주세요.', 409);
    checkedRevision = revision;
  }

  // Reserve only an idempotency key. The conversation, images and task
  // remain unsaved. There is no transaction or project lock during inference.
  check();
  status('프로젝트 설정과 사용할 수 있는 채널을 확인하고 있습니다.');
  const { model, effort, prompt, schema, resolve } = tx(() => {
    check();
    const data = aiSettings(db, projectId, false);
    if (!data.project.directorEnabled)
      reject('이 프로젝트의 AI 기술이사 대화를 먼저 켜 주세요.', 409);
    if (!data.connection?.ready || data.connection.login !== 'chatgpt')
      reject('전역 설정에서 ChatGPT 로그인과 Codex 연결을 확인해 주세요.', 409);
    const lead = roster(db, projectId).find((m) => m.active && m.role === 'lead');
    if (!lead) reject('프로젝트 조직도에서 기술이사 배정을 확인해 주세요.', 409);
    const project = db.prepare('SELECT name FROM projects WHERE id=?').get(projectId)!;
    const { choices, resolve, domain } = destinations(db, projectId, req);
    const prompt = planPrompt(req, {
      project: excerpt(String(project.name), 60),
      rules: [data.system.instructions, data.project.instructions, lead.instructions]
        .filter(Boolean)
        .map((rule) => excerpt(rule, 2000)),
      channels: choices,
      domain,
    });
    const model = chooseModel(data, lead, '업무 의논과 지시문 작성');
    reserveSkillRequest(db, key, 'task-plan');
    return { ...model, prompt, schema: planSchema(choices.map((c) => c.ref)), resolve };
  });

  let rawResult: string;
  try {
    status('AI 기술이사에게 연결하고 있습니다.');
    const output = await runner({
      model,
      effort,
      prompt,
      schema,
      signal,
      ...(req.images && { images: req.images }),
      onEvent(event) {
        if (event.kind === 'thread') {
          check();
          status('의논 전용 대화를 열었습니다.');
        } else if (event.kind === 'turn') {
          check();
          status(
            req.purpose === 'draft'
              ? '합의한 조건과 완료 기준을 정리하고 있습니다.'
              : '요청과 이전 대화를 바탕으로 확인할 점을 검토하고 있습니다.',
          );
        }
      },
      onDelta: visibleStream((text) => {
        check();
        emit({ type: 'delta', text });
      }),
    });
    rawResult = output.text;
  } catch (error) {
    check();
    if (error instanceof CodexError) reject(error.message, 409);
    if (error instanceof Error && 'statusCode' in error) throw error;
    reject('기술이사에게 연결하지 못했습니다. 연결 상태를 확인해 주세요.', 409);
  }
  check();
  status('기술이사 응답과 업무 범위를 확인하고 있습니다.');
  const result = parsePlan(rawResult, req.purpose, resolve);
  if (result.draft) activeBoard(db, projectId, result.draft.boardId);
  return result;
}
