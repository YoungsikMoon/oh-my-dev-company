import type { Proposal } from './autoTeam.ts';
import { workerKey } from './teamPlan.ts';
import { teamModel } from './teamModel.ts';
import { runText as tr } from './responseLanguage.ts';
import type { CallUsage, ExecutionDetail } from '../../packages/contracts/index.ts';
import { catalogSource } from '../../packages/contracts/ai.ts';
import { digest } from './analysisPolicy.ts';
import { advisoryForLead } from './teamContext.ts';
import { domainSkillBonus } from './skillRelevance.ts';
import { readSources, readGuides } from './inventory.ts';
import { skillPlan } from '../../packages/contracts/skillRun.ts';
import type { WireEvent } from './codex.ts';
import { reject } from './projects.ts';
import type { Runner, TeamSession } from './teamSession.ts';
import type { TeamTurn } from './teamTurn.ts';
import type { ValidatedSubmission } from './teamSubmission.ts';

const names = (names: string[]) => names.slice(0, 16).map((s) => s.slice(0, 160));
function tally(sample: CallUsage, total?: number, split?: CallUsage['tokenSplit']) {
  if (total === undefined || !Number.isSafeInteger(total) || total < 0) return;
  if (sample.tokens !== undefined && total < sample.tokens) return;
  if (sample.tokens !== total) delete sample.tokenSplit;
  sample.tokens = total;
  if (
    !split ||
    !Number.isSafeInteger(split.input) ||
    !Number.isSafeInteger(split.output) ||
    split.input < 0 ||
    split.output < 0 ||
    split.input + split.output !== total
  )
    return;
  const { input, output, cachedInput } = split;
  sample.tokenSplit = {
    input,
    output,
    ...(cachedInput !== undefined &&
      Number.isSafeInteger(cachedInput) &&
      cachedInput >= 0 &&
      cachedInput <= input && { cachedInput }),
  };
}

export type TeamAttempt = ReturnType<typeof startAttempt>;

export function startAttempt(session: TeamSession, turn: TeamTurn, checkPlan?: () => void) {
  const {
    deps,
    ticket,
    noFiles,
    automation,
    ownerTask,
    guides,
    task,
    paths,
    dev,
    baseline,
    preview,
    skillText,
    budget,
  } = session;
  const { check, data, publish, signal, root } = session.runtime;
  const { live } = session.request;
  const { node, member, hints, domain, skills, decision, material, stage } = turn;
  // A sibling can fail before acquiring a slot while this employee waits.
  checkPlan?.();
  check();
  if (++budget.count > live.turns) reject('실행 한도를 넘었습니다.');
  const selection = session.autonomy ? teamModel(session, turn) : decision;
  const meta: ExecutionDetail = {
    node,
    ...(!noFiles && stage !== 'lead' && { readFiles: material.map((s) => s.path) }),
    model: selection.model,
    effort: selection.effort,
    why: selection.why,
    skills: skills.map(({ item }) => item.name + ' · ' + catalogSource(item)),
    ...(automation && {
      skillReasons: skills.map(({ item }) => {
        const reason = data.members[member.role]?.required.includes(item.id)
          ? '항상 사용'
          : ownerTask.toLowerCase().includes(item.name.toLowerCase())
            ? '업무에 이름 명시'
            : domainSkillBonus(item, hints)
              ? '업무 내용과 도메인 추천 일치'
              : '업무 내용과 담당 직무 대조';
        const action = skillPlan(item);
        return (
          item.name +
          ' · ' +
          reason +
          ' · ' +
          action.title +
          (action.mode === 'assist' ? ' (지원 범위 내 보조)' : '')
        );
      }),
    }),
    skipped: decision.skipped,
    guides: [
      ...(data.system.instructions ? ['전사 공통 업무 규칙'] : []),
      ...(data.project.instructions ? ['프로젝트별 업무 규칙'] : []),
      ...(domain ? ['도메인 · ' + domain.name] : []),
      ...(member.instructions ? ['직원 지침'] : []),
      ...guides.map((g) => g.path),
    ],
  };
  const start = Date.now(),
    attempt = ticket.id + '-' + node;
  publish({
    kind: 'attempt.started',
    attempt: { id: attempt, node, role: member.role },
    changes: { [node]: 'running' },
    execution: structuredClone(meta),
  });
  let active = true;
  const currentNotes = (omitted?: number[]) =>
    advisoryForLead(deps.advisory?.(task, paths) ?? [], domain?.memories ?? [], omitted);
  let noteStamp: string | undefined;
  const seen = new Set<string>();
  // A provider id never enters the event log. Qualify the local ordinal by
  // this attempt so a later retry cannot finish a pending earlier call.
  const callRefs = new Map<string, string>();
  const attemptNumber = budget.count;
  function verifyInputs() {
    // A parallel branch may have stopped during a tool request or while
    // Codex opened the thread. No project data has gone to turn/start yet.
    checkPlan?.();
    check();
    deps.verifyRepair?.(dev?.base, baseline);
    if (
      !noFiles &&
      digest([
        readSources(root, paths, !!preview),
        data.project.useGuides ? readGuides(root) : [],
      ]) !== baseline
    )
      reject('선택한 소스나 지침이 변경됐습니다.', 409);
    skills.forEach(({ item, text }) => {
      if (skillText(item, member.role) !== text) reject('스킬이 변경됐습니다.', 409);
    });
  }
  function onEvent(e: WireEvent) {
    if (!active || signal.aborted) return reject('중단된 시도입니다.', 409);
    const key =
      e.kind === 'usage'
        ? e.kind + e.tokens
        : e.kind === 'tool'
          ? 'tool:' + e.state + ':' + e.id
          : e.kind;
    if (seen.has(key)) return;
    if (seen.size >= 200) reject('실행 이벤트 한도를 초과했습니다.');
    seen.add(key);
    if (e.kind === 'thread') {
      verifyInputs();
      // A linked report can change or be deleted while the Codex thread
      // opens, without changing the project version. Recheck only the
      // projection actually included, just before turn/start.
      if (noteStamp && digest(currentNotes()) !== noteStamp)
        reject('참고할 기억이나 근거 업무가 변경되어 전송을 중단했습니다.', 409);
    }
    if (e.kind === 'usage') {
      if (Number.isSafeInteger(e.tokens) && e.tokens >= 0) {
        tally(meta, e.tokens, e.split);
        publish({
          kind: 'usage.updated',
          activity: { node, state: '누적 사용량', names: [], tokens: e.tokens },
        });
      }
    } else if (e.kind === 'tool') {
      if (!callRefs.has(e.id)) callRefs.set(e.id, attemptNumber + '.' + (callRefs.size + 1));
      publish({
        kind: 'tool.observed',
        activity: {
          node,
          callRef: callRefs.get(e.id),
          names: names([e.name]),
          state:
            e.state === 'completed' ? '호출 완료' : e.state === 'started' ? '호출 중' : '호출 실패',
        },
      });
    } else if (e.kind === 'thread' || e.kind === 'turn') {
      publish({
        kind: e.kind === 'turn' ? 'context.sent' : 'thread.confirmed',
        ...(e.kind === 'turn' && { execution: structuredClone(meta) }),
        activity: {
          node,
          names: e.kind === 'turn' ? names([...meta.skills, ...meta.guides]) : [],
          state: e.kind === 'turn' ? '지침 전달' : '실행 준비',
        },
        wire: { kind: e.kind, id: e.id, node },
      });
    }
  }

  return {
    meta,
    start,
    attempt,
    verifyInputs,
    onEvent,
    currentNotes,
    watchNotes(stamp: string | undefined) {
      noteStamp = stamp;
    },
    close() {
      active = false;
    },
  };
}

export function toolRunner(
  session: TeamSession,
  meta: ExecutionDetail,
  kind: 'search' | 'review',
  name: string,
): Runner {
  const { budget } = session;
  const { check, publish, runner } = session.runtime;
  const { live } = session.request;
  const { node } = meta;
  return async (request) => {
    // A rejected query is not a model call. Count actual provider
    // dispatch even when its output is later unusable.
    check();
    if (budget.extras >= budget.reserved || budget.count >= live.turns)
      reject('스킬 추가 호출 한도를 넘었습니다.', 409);
    ++budget.extras;
    ++budget.count;
    const sample: NonNullable<ExecutionDetail['toolCalls']>[number] = {
      kind,
      promptBytes: Buffer.byteLength(request.prompt),
    };
    // A tool owns its own thread. Do not add it to the main turn's
    // cumulative counter or use its tokens to fill a missing main total.
    let sent = false;
    const capture = () => {
      if (!sent) (meta.toolCalls ??= []).push(sample);
      sent = true;
      publish({
        kind: 'tool.observed',
        execution: structuredClone(meta),
        activity: {
          node,
          names: [name],
          state: sample.tokens === undefined ? '전송 확인' : '사용량 확인',
        },
      });
    };
    const answer = await runner({
      ...request,
      onEvent(event) {
        request.onEvent(event);
        if (!sent && event.kind === 'turn') capture();
        if (event.kind === 'usage') tally(sample, event.tokens, event.split);
      },
    });
    tally(sample, answer.tokens);
    if (!sent || sample.tokens !== undefined) capture();
    if (sample.tokens !== undefined) budget.totals.push(sample.tokens);
    return answer;
  };
}

export function finishAttempt(
  session: TeamSession,
  turn: TeamTurn,
  attemptData: TeamAttempt,
  answer: Awaited<ReturnType<Runner>>,
  submission: ValidatedSubmission,
) {
  const { dev, stages, loop, budget } = session;
  const { publish } = session.runtime;
  const { evidence } = session.report;
  const { stage, editing, node, support, member, rework } = turn;
  const { meta, start, attempt } = attemptData;
  const { result, fileIssue, patch } = submission;
  if (dev && stage === 'qa' && node !== 'A0' && result.status === 'done')
    dev.review(result.references);
  if (
    editing &&
    (result.status === 'done' || result.status === 'needs_changes') &&
    Array.isArray(patch.edits) &&
    patch.edits.length
  )
    meta.changedFiles = [
      ...new Set<string>(
        patch.edits.flatMap((e: Proposal['edits'][number]) => (e.to ? [e.path, e.to] : [e.path])),
      ),
    ];
  meta.elapsedMs = Date.now() - start;
  meta.confirmed = answer.model === meta.model && answer.effort === meta.effort;
  tally(meta, answer.tokens);
  if (meta.tokens !== undefined) budget.totals.push(meta.tokens);
  evidence[node] = [result.summary, ...result.references, ...(editing ? dev!.checks : [])].join(
    '\n',
  );
  publish(
    {
      kind: 'attempt.finished',
      finish: attempt,
      ...(submission.memoryProposal && {
        memoryProposal: {
          text: submission.memoryProposal,
          files: turn.material.map((s): [string, string] => [s.path, digest(s.text)]),
        },
      }),
      ...(fileIssue && { activity: { node, state: '파일 배정 확인 필요', names: [] } }),
      ...(result.assignments && {
        ...(stages.delivery && { deliveryRoute: stages.delivery }),
        ...(stages.ci && { ciRoute: stages.ci }),
        activity: {
          node,
          state: '업무 배정 완료',
          names: result.assignments.map(workerKey),
        },
      }),
      ...(!support && dev?.tree ? { tree: dev.tree } : {}),
      ...(dev && stage === 'qa' && node !== 'A0' && result.status === 'done'
        ? { verifiedTree: dev.tree }
        : {}),
      evidence: [node],
      execution: meta,
      changes: {
        [node]:
          result.status === 'blocked'
            ? 'failed'
            : result.status === 'needs_help'
              ? 'waiting'
              : result.status === 'needs_changes'
                ? 'changes_requested'
                : 'passed',
      },
    },
    evidence,
  );
  if (result.status === 'blocked' && !(loop && (rework || stage === 'qa')))
    reject(
      member.position + tr(' 업무 보류 · ', ' paused work · ') + result.summary.slice(0, 320),
      409,
    );
  return result;
}
