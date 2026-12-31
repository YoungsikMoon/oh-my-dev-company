import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  ExternalPostInput,
  FollowInput,
  Mode,
  PolicyInput,
  PostInput,
  Result,
  RunSettings,
} from '../../packages/contracts/index.ts';
import { needsManualApplication } from '../../packages/contracts/application.ts';
import { originalTarget } from './developmentGit.ts';
import { projectInfo } from './aiSettings.ts';
import { effectiveAutonomy, instructionOnly } from '../../packages/contracts/ai.ts';
import { isExternalReport } from '../../packages/contracts/externalReport.ts';
import { aiSettings } from './aiSettings.ts';
import { claimImages } from './chatImages.ts';
import { repairRequest } from './ciRepair.ts';
import { access, liveSettings } from './liveQueue.ts';
import { displayLanguage, responseLanguage } from './responseLanguage.ts';
import { snapshot } from './projects.ts';
import { scenario } from './scenario.ts';
import { claimSkillFrames } from './skillFrames.ts';
import { command, execute, fail, now, one, required } from './storeDb.ts';
import { publish, type Plan } from './storeEvents.ts';
import { getPost } from './storeQueries.ts';
import { goalForRound, initialGoal, taskGoal } from './taskGoal.ts';
import { simulate } from './workflow.ts';

function policyIdentity(input: PolicyInput, boardId?: string) {
  // Keep the original command tuple for messages sent before the migration.
  return boardId || input.workflow || input.criteria || input.restrictions || input.live
    ? [
        boardId,
        input.workflow,
        input.criteria,
        input.restrictions,
        ...(input.live ? [input.live.version, input.live.turns] : []),
        ...(input.live?.sourceStamp ? [input.live.sourceStamp] : []),
        ...(input.live?.excluded !== undefined ? [input.live.excluded] : []),
        ...(input.live?.auto ? ['auto'] : []),
        ...(input.live?.applyLocal ? ['applyLocal'] : []),
        ...(input.live?.framesId !== undefined ? ['frames', input.live.framesId] : []),
        ...(input.live?.projectVersion !== undefined
          ? ['projectVersion', input.live.projectVersion]
          : []),
      ]
    : [];
}

export function create(db: DatabaseSync, key: string, input: PostInput) {
  const { projectId, title, instruction, mode } = input;
  return command(
    db,
    key,
    [
      'create',
      projectId,
      title,
      instruction,
      mode,
      ...policyIdentity(input, input.boardId),
      ...(input.goal === undefined ? [] : ['goal', input.goal]),
    ],
    () => {
      if (key.startsWith('agent-') && input.live?.applyLocal)
        fail(403, '외부 지시로 자동 반영할 수 없습니다.');
      if (key.startsWith('agent-') && input.goal !== undefined)
        fail(403, '대표가 직접 목표를 설정해 주세요.');
      return insertPost(db, input);
    },
  );
}

export function insertPost(db: DatabaseSync, input: PostInput, sample = false): Result {
  const legacy =
    !input.boardId &&
    !!one(
      db,
      'SELECT 1 FROM projects WHERE id=? AND folder IS NULL AND version=1',
      input.projectId,
    );
  const settings = snapshot(
    db,
    input.projectId,
    input.boardId,
    legacy
      ? { ...input, workflow: input.mode === 'development' ? 'development' : 'analysis' }
      : input,
  );
  const { postId, createdAt } = insertPostRow(db, input, settings, sample);
  if (input.goal !== undefined) {
    const goal = initialGoal(db, postId, input.goal, input.live);
    if (input.live) settings.goal = goal;
  }
  const runId = beginRound(db, postId, 1, input, createdAt, settings, sample, legacy);
  return { postId, runId };
}

function insertPostRow(db: DatabaseSync, input: PostInput, settings: RunSettings, sample = false) {
  const postId = sample ? 'b26' : randomUUID();
  const createdAt = now();
  execute(
    db,
    `INSERT INTO posts(id,projectId,title,instruction,mode,createdAt,updatedAt,boardId,workflow,criteria,restrictions)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    postId,
    input.projectId,
    input.title,
    input.instruction,
    input.mode,
    createdAt,
    createdAt,
    settings.boardId,
    settings.workflow,
    settings.criteria,
    settings.restrictions,
  );
  return { postId, createdAt };
}

function externalInput(value: unknown): ExternalPostInput {
  const fields = [
    'projectId',
    'boardId',
    'projectVersion',
    'title',
    'instruction',
    'report',
    'details',
  ];
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !fields.includes(k))
  )
    fail(422, '요청 항목을 확인해 주세요.');
  const data = value as Record<string, unknown>;
  const text = (field: string, limit: number, id = false) => {
    const raw = data[field];
    if (
      typeof raw !== 'string' ||
      !raw.trim() ||
      raw.length > limit ||
      /[\0\uD800-\uDFFF]/u.test(raw) ||
      (id && raw.trim() !== raw)
    )
      fail(422, '필수 항목 또는 글자 수를 확인해 주세요.');
    return raw.trim();
  };
  const { projectVersion, details } = data;
  if (details !== undefined && !isExternalReport(details)) fail(422, '요청 항목을 확인해 주세요.');
  if (
    typeof projectVersion !== 'number' ||
    !Number.isSafeInteger(projectVersion) ||
    projectVersion < 1
  )
    fail(422, '요청 항목을 확인해 주세요.');
  return {
    projectId: text('projectId', 120, true),
    boardId: text('boardId', 120, true),
    projectVersion,
    title: text('title', 120),
    instruction: text('instruction', 3000),
    report: text('report', 12000),
    ...(details && { details }),
  };
}

// Match serde_json::Value::sort_all_objects when a retry changes JSON field order.
function orderedDetails(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(orderedDetails);
  if (!value || typeof value !== 'object') return value;
  const data = value as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(data)
      .sort()
      .map((k) => [k, orderedDetails(data[k])]),
  );
}

export function recordExternal(db: DatabaseSync, key: string, body: unknown) {
  const { projectId, boardId, projectVersion, title, instruction, report, details } =
    externalInput(body);
  return command(
    db,
    key,
    [
      'external-post',
      projectId,
      boardId,
      projectVersion,
      title,
      instruction,
      report,
      ...(details ? [orderedDetails(details)] : []),
    ],
    () => {
      const project = required(
        one<{ version: number }>(db, 'SELECT version FROM projects WHERE id=?', projectId),
      );
      if (project.version !== projectVersion)
        fail(409, '다른 창에서 설정이 바뀌었습니다. 최신 내용을 확인해 주세요.');
      const language = displayLanguage();
      const settings: RunSettings = {
        ...snapshot(db, projectId, boardId, {}),
        members: [],
        collaboration: '',
        external: true,
        ...(details && { externalReport: details }),
        responseLanguage: language,
      };
      const { postId, createdAt } = insertPostRow(
        db,
        { projectId, boardId, title, instruction, mode: 'analysis' },
        settings,
      );
      const runId = randomUUID();
      // Publish the supplied report in this same transaction. Never create a
      // simulation plan, employee assignment, live ticket or delivery manifest.
      execute(
        db,
        `INSERT INTO runs(id,postId,round,instruction,mode,status,createdAt,closedAt,settings)
        VALUES(?,?,1,?,'analysis','succeeded',?,?,?)`,
        runId,
        postId,
        instruction,
        createdAt,
        createdAt,
        JSON.stringify(settings),
      );
      publish(
        db,
        { id: runId, postId, seq: 0 },
        {
          seq: 1,
          kind: 'round.closed',
          status: 'succeeded',
          add: [
            {
              id: 'S',
              role: 'owner',
              title: language === 'en' ? 'External work recorded' : '외부 작업 등록',
              parents: [],
              state: 'passed',
            },
            {
              id: 'F',
              role: 'system',
              title: language === 'en' ? 'External report' : '외부 작업 보고',
              parents: ['S'],
              state: 'passed',
            },
          ],
          report: { kind: 'report', source: 'external', owner: 'external', summary: report },
        },
        {},
        createdAt,
      );
      return { postId, runId };
    },
  );
}

export function followUp(db: DatabaseSync, key: string, postId: string, input: FollowInput) {
  const { reportId, expectedRound, expectedVersion, instruction, mode } = input;
  return command(
    db,
    key,
    [
      'followUp',
      postId,
      reportId,
      expectedRound,
      expectedVersion,
      instruction,
      mode,
      ...policyIdentity(input),
      ...(input.expectedLastCommentId === undefined ? [] : [input.expectedLastCommentId]),
      ...(input.chatImagesId === undefined ? [] : ['images', input.chatImagesId]),
      ...(input.goalConsent === undefined ? [] : ['goalConsent', input.goalConsent]),
    ],
    () => {
      if (
        key.startsWith('agent-') &&
        (input.live?.applyLocal ||
          input.goalConsent !== undefined ||
          taskGoal(db, postId)?.automatic ||
          getPost(db, postId).completedAt)
      )
        fail(403, '대표가 업무를 직접 재개하거나 자동 보완 설정을 확인해 주세요.');
      return insertFollowUp(db, postId, input);
    },
  );
}

export function ciRepair(db: DatabaseSync, key: string, previous: string) {
  // Only the native GitHub controller can ask to consume an existing consent.
  // Verification, version checks, creation and the receipt share one writer.
  return command(db, key, ['ci-repair', previous], () => {
    const { postId, input } = repairRequest(db, previous, access, { key });
    const { runId } = insertFollowUp(db, postId, input, previous);
    return { postId, runId };
  });
}

function insertFollowUp(db: DatabaseSync, postId: string, input: FollowInput, ciRepair?: string) {
  const { reportId, expectedRound, expectedVersion, instruction, mode } = input;
  const post = getPost(db, postId);
  const report = required(
    one<{ runId: string }>(
      db,
      `
        SELECT runId FROM comments WHERE id=? AND postId=? AND kind='report'`,
      reportId,
      postId,
    ),
  );
  if (
    report.runId !== post.runId ||
    post.round !== expectedRound ||
    post.version !== expectedVersion
  ) {
    fail(409, '회차가 변경되었습니다. 최신 종료 보고에서 추가 지시를 시작해 주세요.');
  }
  if (
    input.expectedLastCommentId !== undefined &&
    one<{ id: string }>(
      db,
      'SELECT id FROM comments WHERE postId=? ORDER BY rowid DESC LIMIT 1',
      postId,
    )?.id !== input.expectedLastCommentId
  ) {
    fail(409, '대화가 변경됐습니다. 최신 메시지를 확인한 뒤 다시 보내세요.');
  }
  const goal = goalForRound(db, post, instruction, input.live, input.goalConsent);
  const createdAt = now();
  const runId = beginRound(
    db,
    postId,
    post.round + 1,
    { title: post.title, instruction, mode, live: input.live },
    createdAt,
    {
      ...snapshot(db, post.projectId, post.boardId, {
        ...input,
        workflow: input.workflow ?? post.workflow,
        criteria: input.criteria ?? post.criteria,
        restrictions: input.restrictions ?? post.restrictions,
      }),
      ...(goal && input.live && !ciRepair && { goal }),
      ...((!goal || ciRepair) &&
        input.live &&
        taskGoal(db, postId) && { manualGoal: true as const }),
      ...(ciRepair && { ciRepair }),
    },
  );
  const commentId = randomUUID();
  execute(
    db,
    `INSERT INTO comments(id,postId,runId,parentId,kind,body,createdAt)
        VALUES(?,?,?,?,'instruction',?,?)`,
    commentId,
    postId,
    runId,
    reportId,
    instruction,
    createdAt,
  );
  claimImages(db, postId, commentId, input.chatImagesId);
  execute(db, 'UPDATE posts SET version=version+1,updatedAt=? WHERE id=?', createdAt, postId);
  return { postId, runId, commentId };
}

function beginRound(
  db: DatabaseSync,
  postId: string,
  round: number,
  input: { title: string; instruction: string; mode: Mode; live?: PolicyInput['live'] },
  createdAt: string,
  settings: RunSettings & { ciRepair?: string },
  sample = false,
  legacy = false,
) {
  const id = sample ? 'r1' : randomUUID();
  // An unattended repair has no new owner message. Inherit its approved
  // parent, never infer a language from CI logs or a system-generated prompt.
  if (settings.ciRepair) {
    const parent = db
      .prepare(
        "SELECT json_extract(settings,'$.responseLanguage') AS language FROM runs WHERE id=? AND postId=?",
      )
      .get(settings.ciRepair, postId);
    settings.responseLanguage = parent?.language === 'en' ? 'en' : 'ko';
  } else {
    settings.responseLanguage = responseLanguage(input.instruction);
  }
  if (input.live) {
    if (sample || legacy || !['analysis', 'development'].includes(input.mode))
      fail(422, '등록된 프로젝트에서 분석 또는 개발을 선택해 주세요.');
    const { projectId } = required(
      one<{ projectId: string }>(db, 'SELECT projectId FROM posts WHERE id=?', postId),
    );
    const excluded = input.live.excluded;
    if (
      excluded !== undefined &&
      (!input.live.sourceStamp ||
        !Array.isArray(excluded) ||
        !excluded.length ||
        excluded.length >= 24 ||
        excluded.some(
          (n, i) => !Number.isSafeInteger(n) || n < 0 || n >= 24 || (i > 0 && n <= excluded[i - 1]),
        ))
    )
      fail(422, '제외할 자료를 확인하세요.');
    liveSettings(db, projectId, input.live, settings);
    const data = aiSettings(db, projectId, false);
    const projectPolicy = data.project;
    const policy = effectiveAutonomy(data);
    if (
      input.live.auto &&
      input.mode === 'development' &&
      policy &&
      (!policy.review || !policy.commit)
    )
      fail(409, '자율 개발에는 독립 QA와 작업본 커밋이 필요합니다.');
    if (
      input.live.applyLocal !== undefined &&
      (input.live.applyLocal !== true ||
        !input.live.auto ||
        input.mode !== 'development' ||
        settings.ciRepair ||
        settings.manualGoal ||
        needsManualApplication(
          input.title,
          input.instruction,
          settings.criteria,
          settings.restrictions,
          settings.goal?.objective,
          ...(settings.goal?.criteria ?? []),
        ) ||
        !policy?.apply ||
        !policy.commit ||
        !policy.review ||
        input.live.projectVersion === undefined)
    )
      fail(403, '현재 업무는 자동 반영할 수 없습니다. 정책과 원본 반영 범위를 확인해 주세요.');
    if (
      input.live.auto &&
      input.mode === 'development' &&
      projectPolicy.autonomy?.enabled &&
      !policy
    )
      fail(409, '현재 프로젝트의 자율 개발 권한을 확인해 주세요.');
    if (input.live.applyLocal) {
      const root = projectInfo(db, projectId).path;
      if (!root) fail(409, '연결된 Git 저장소가 필요합니다.');
      settings.originalTarget = originalTarget(root);
    }
    if (input.mode === 'development' && instructionOnly(projectPolicy))
      fail(409, '개발하려면 Git 저장소와 공유할 소스 범위를 설정하세요.');
    const auto = !!projectPolicy.discoveryFolders?.length;
    if (
      auto !== (input.live.sourceStamp !== undefined) ||
      (auto && !/^[a-f0-9]{64}$/.test(input.live.sourceStamp ?? ''))
    )
      fail(409, '전송할 소스 목록을 다시 확인하세요.');
  }
  // Freeze the validated synthetic script so restart can resume at the next
  // sequence. Only the published prefix goes into the event log and the API.
  const plan: Plan = settings.live
    ? {
        events: [
          {
            seq: 1,
            status: 'queued',
            kind: 'round.created',
            add: [
              { id: 'S', role: 'owner', title: '업무 지시', parents: [], state: 'passed' },
              { id: 'F', role: 'system', title: '최종 보고', parents: [], state: 'waiting' },
            ],
          },
        ],
        evidence: {},
      }
    : legacy
      ? scenario({ ...input, round, sample })
      : simulate({ ...input, round, settings });
  execute(
    db,
    `INSERT INTO runs(id,postId,round,instruction,mode,status,plan,createdAt,settings)
      VALUES(?,?,?,?,?,'queued',?,?,?)`,
    id,
    postId,
    round,
    input.instruction,
    input.mode,
    JSON.stringify(plan),
    createdAt,
    JSON.stringify(settings),
  );
  if (settings.goal?.automatic) {
    execute(
      db,
      'INSERT INTO goal_dispatch(runId,goalId,startedAt) VALUES(?,?,?)',
      id,
      settings.goal.id,
      Date.now(),
    );
  }
  if (input.live?.framesId !== undefined) {
    const { projectId } = required(
      one<{ projectId: string }>(db, 'SELECT projectId FROM posts WHERE id=?', postId),
    );
    claimSkillFrames(db, projectId, input.live, id);
  }
  publish(db, { id, postId, seq: 0 }, plan.events[0], plan.evidence, createdAt);
  return id;
}
