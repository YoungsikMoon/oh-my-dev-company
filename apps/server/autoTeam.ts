import { checkStatus, checkText } from './checkStatus.ts';
import { runText as tr } from './responseLanguage.ts';
import type { FlowRoute, Member, Role } from '../../packages/contracts/index.ts';
import type { Source, Stage, verifyResult } from './analysisPolicy.ts';
import type { Development } from './development.ts';
import type { Tick } from './team.ts';
import type { Case } from './developmentChecks.ts';
import { reject } from './projects.ts';
import { runPlan, type Assignment } from './teamPlan.ts';
import type { AutomaticGoal, Replan, changedPlan } from './goalLoop.ts';

import { editPaths, type Edit } from './developmentEdits.ts';
export type Proposal = { edits: Edit[]; tests: Case[] };
export type Submission = ReturnType<typeof verifyResult> & {
  brief?: import('../../packages/contracts/reportBrief.ts').ReportExplanation;
  repair?: ReturnType<typeof changedPlan>;
  goalReview?: import('../../packages/contracts/goal.ts').GoalReview;
  assignments?: Assignment[];
  questionTo?: Role;
  proposal?: Proposal;
};
export type Unit = {
  reworkOf?: string;
  assignment: Assignment;
  sources: Source[];
  targets?: Role[];
  answering?: string;
  resuming?: string;
  writers?: number;
  checkPlan?: () => void;
};
type Transfer = Record<string, string>;
type Execute = (
  stage: Stage,
  member: Member,
  node: string,
  label: string,
  transfers: Transfer,
  rework?: boolean,
  unit?: Unit,
  replanning?: Replan,
) => Promise<Submission>;
type Completed = { node: string; result: Submission };
type Options = {
  goal?: AutomaticGoal;
  holdRepairs?: boolean;
  plan: Submission;
  leadNode: string;
  actor: (role: Role) => Member;
  execute: Execute;
  publish: (tick: Tick) => void;
  check: () => void;
  evidence: Record<string, string>;
  turns: number;
  sources: Source[];
  instructionOnly: boolean;
  integrationRoute?: FlowRoute;
  dev?: Development;
  title: string;
};

export async function runAutomatic({
  goal,
  holdRepairs,
  plan,
  leadNode,
  actor,
  execute,
  publish,
  check,
  evidence,
  turns,
  sources,
  instructionOnly,
  integrationRoute,
  dev,
  title,
}: Options) {
  const jobs = plan.assignments!;
  const byRole = new Map(jobs.map((j) => [j.role, j]));
  const primary = actor(plan.role);
  const writers = jobs.filter((j) => j.files.length);
  const qa = actor('qa');
  const nodes = new Map<Role, string>();
  let peers = 0;
  for (const job of jobs) nodes.set(job.role, job.role === plan.role ? 'D' : 'W' + ++peers);
  // Reserve independent QA first. A question costs an answer plus a resumed submission.
  const questionSlots = Math.floor((turns - jobs.length - 2) / 2);
  const mayAsk = [plan.role, ...jobs.map((j) => j.role).filter((r) => r !== plan.role)].slice(
    0,
    questionSlots,
  );
  const questions = new Map<Role, string>();
  function resultFor(role: Role, { result }: Completed) {
    const job = byRole.get(role)!;
    const changed = new Set(result.proposal?.edits.flatMap(editPaths));
    // Distinguish assigned scope, proposed changes and checked references.
    // Keep full source-line digests in the local record only. A predecessor's
    // test proposal is not execution evidence or an approval.
    const lines = result.references.map((ref) => ref.replace(/ · [0-9a-f]{10}$/, ''));
    return [
      actor(role).position + ' · ' + job.task,
      '결과 · ' + result.summary,
      ...(lines.length ? ['근거 · ' + lines.join(', ')] : []),
      ...(changed.size ? ['수정안 · ' + [...changed].join(', ')] : []),
    ].join('\n');
  }
  // References were checked against exact source lines in verifyResult. Only
  // relay cited material and proposed changes from direct predecessors, along
  // with this employee's own scope. A transfer can never enlarge project access.
  function materials(job: Assignment, available: Source[], predecessors: Submission[]) {
    if (instructionOnly) return available;
    const requested = new Set([...job.files, ...(job.readFiles ?? [])]);
    for (const previous of predecessors) {
      for (const path of previous.proposal?.edits.flatMap(editPaths) ?? []) requested.add(path);
      for (const ref of previous.references) requested.add(ref.slice(0, ref.lastIndexOf(':')));
    }
    const selected = available.filter((s) => requested.has(s.path));
    if (!selected.length) reject('담당자의 검토 자료를 확인해 주세요.', 409);
    return selected;
  }
  const busy = new Map<Role, Promise<void>>();
  let stopped = false;
  // One employee cannot answer while still drafting. Never wait for an entire task
  // (two colleagues can ask each other), and never hold a Codex slot while waiting.
  async function call(role: Role, action: () => Promise<Submission>) {
    const work = (busy.get(role) ?? Promise.resolve()).then(() => {
      if (stopped) reject('다른 담당자 작업이 중단됐습니다.', 409);
      return action();
    });
    busy.set(
      role,
      work.then(
        () => {},
        () => {
          stopped = true;
        },
      ),
    );
    return work;
  }
  const completed = await runPlan<Completed>(jobs, async (job, inputs, checkPlan) => {
    const node = nodes.get(job.role)!;
    const employee = actor(job.role);
    const label = job.files.length ? '개발 및 검사안 작성' : '자료 검토';
    const transfers: Transfer = {
      [leadNode]: plan.summary + '\n배정된 업무 · ' + job.task,
    };
    const parents: Submission[] = [];
    for (const parent of job.after) {
      const prev = inputs.get(parent)!;
      transfers[prev.node] = resultFor(parent, prev);
      parents.push(prev.result);
    }
    const upstream = [...inputs.values()].flatMap((x) => x.result.proposal?.edits ?? []);
    const available = dev && upstream.length ? dev.propose(upstream).next : sources;
    const material = materials(job, available, parents);
    const unit: Unit = { checkPlan, assignment: job, sources: material, writers: writers.length };
    const targets = mayAsk.includes(job.role)
      ? jobs.map((j) => j.role).filter((r) => r !== job.role)
      : [];
    const result = await call(job.role, () =>
      execute('analyst', employee, node, label, transfers, false, { ...unit, targets }),
    );
    if (result.status !== 'needs_help') return { node, result };
    const colleague = result.questionTo!;
    if (!targets.includes(colleague)) reject('질문할 담당자를 확인해 주세요.', 409);
    const index = mayAsk.indexOf(job.role) + 1;
    const answerId = 'H' + index;
    const resumeId = 'R' + index;
    const question = employee.position + tr(' 질문 · ', ' question · ') + evidence[node];
    const peer = byRole.get(colleague)!;
    const assignment = {
      role: colleague,
      task: '동료 질문 검토 · ' + job.task,
      files: [],
      after: [],
      route: peer.route,
    };
    const reply = await call(colleague, () =>
      execute(
        'analyst',
        actor(colleague),
        answerId,
        '동료 질문 답변',
        { [node]: question },
        false,
        { checkPlan, assignment, sources: materials(peer, available, [result]), answering: node },
      ),
    );
    const answer = actor(colleague).position + tr(' 답변 · ', ' answer · ') + evidence[answerId];
    questions.set(job.role, question + '\n' + answer);
    const final = await call(job.role, () =>
      execute(
        'analyst',
        employee,
        resumeId,
        '답변 확인 후 작업 재개',
        { [answerId]: [...Object.values(transfers), question, answer].join('\n') },
        false,
        { ...unit, sources: materials(job, available, [...parents, reply]), resuming: node },
      ),
    );
    return { node: resumeId, result: final };
  });
  check();
  const extra: string[] = [];
  let transfers: Transfer = {};
  for (const [role, work] of completed) {
    const { node } = work;
    const text = resultFor(role, work);
    if (questions.has(role)) extra.push(questions.get(role)!);
    // Keep assignment instructions in the handoff, not in the final answer.
    if (!goal && role !== plan.role) extra.push(actor(role).position + ' · ' + evidence[node]);
    transfers[node] = [questions.get(role), text].filter(Boolean).join('\n');
  }
  let findings = completed.get(plan.role)!.result;
  if (dev) {
    const patches = [...completed.values()].flatMap((x) =>
      x.result.proposal ? [x.result.proposal] : [],
    );
    publish({
      kind: 'integration.started',
      add: [
        {
          id: 'I',
          role: 'system',
          title: '격리 통합 검사',
          ...(integrationRoute && { route: integrationRoute }),
          parents: Object.keys(transfers),
          state: 'running',
        },
      ],
      activity: { node: 'I', names: [], state: dev.checkLabel },
    });
    // Every contributor sees only its predecessors' drafts. The single workspace
    // is changed once, after all owners and the entire combined edit set are validated.
    await dev.edit(
      patches.flatMap((p) => p.edits),
      patches.flatMap((p) => p.tests),
      writers.map((w) => w.files),
    );
    check();
    if (dev.passed) dev.commitCandidate(title);
    else findings = { ...findings, status: 'needs_changes' };
    const names = dev.checks
      .toSorted((a, b) => Number(b === dev.browserSummary) - Number(a === dev.browserSummary))
      .slice(0, 16);
    publish({
      kind: 'integration.finished',
      tree: dev.tree,
      changes: { I: dev.passed ? 'passed' : 'changes_requested' },
      activity: {
        node: 'I',
        names,
        checkStatuses: names.map(checkStatus),
        state: dev.passed ? '검사 통과 · 작업본 커밋' : '검사 미통과',
      },
    });
    transfers = { I: Object.values(transfers).join('\n') };
  }
  let review =
    findings.status === 'needs_changes'
      ? findings
      : await execute('qa', qa, 'Q', '독립 검토', transfers);
  if (goal) {
    // One run, one workspace, one absolute call ceiling. Only the server can
    // reserve another attempt. A proposal never opens a new scope or delivery.
    let parent = review === findings ? 'I' : 'Q';
    let attempt = 0;
    const steps: Replan = { jobs: dev ? writers : jobs, changes: [] };
    const assigned = new Map([...completed].map(([role, { node }]) => [role, node]));
    let lastRole = plan.role;
    while (true) {
      check();
      const state =
        review.status === 'blocked'
          ? { outcome: 'decision' as const, reason: review.summary.slice(0, 240) }
          : goal.decide(attempt, review.goalReview, review.status === 'done', dev);
      goal.record(attempt, parent, state, review.goalReview, dev);
      if (state.outcome !== 'missing') {
        if (state.outcome !== 'verified') review.status = 'needs_changes';
        break;
      }
      const issue = review.goalReview
        ? review.goalReview.checks.flatMap((c, i) =>
            c.verdict === 'missing' ? ['기준 ' + (i + 1) + ' · ' + c.reason] : [],
          )
        : dev!.checks.filter((c) => c.startsWith('실패'));
      const request = [
        ...new Set([state.reason, ...issue, review === findings ? '' : review.summary]),
      ]
        .filter(Boolean)
        .join('\n');
      goal.reserve(++attempt);
      const suffix = String(attempt + 1);
      const leadId = 'P' + suffix;
      const response = await execute(
        'lead',
        actor('lead'),
        leadId,
        '자동 보완 ' + attempt + ' · 원인 분석 및 재배정',
        { [parent]: request },
        true,
        undefined,
        steps,
      );
      if (!response.repair) {
        const reason = response.summary.slice(0, 240);
        goal.record(attempt, leadId, { outcome: 'decision', reason });
        review.status = 'needs_changes';
        break;
      }
      const { assignment, change } = response.repair;
      steps.changes.push(change);
      goal.record(
        attempt,
        leadId,
        { outcome: 'repair', reason: state.reason },
        undefined,
        undefined,
        assignment.task,
      );
      extra.push(
        tr('자동 보완 ', 'Automatic retry ') +
          attempt +
          ' · ' +
          actor(assignment.role).position +
          ' · ' +
          state.reason +
          ' → ' +
          change,
      );
      const repairId = 'D' + suffix;
      const prior = assigned.get(assignment.role)!;
      // Keep unchanged peers' evidence for QA. Give the selected specialist
      // only its own prior result, the rejected criteria and the revised plan.
      const handoff = [request, assignment.task, evidence[prior]].join('\n');
      findings = await execute(
        'analyst',
        actor(assignment.role),
        repairId,
        '자동 보완 ' + attempt + ' · ' + (dev ? '수정 및 재검사' : '분석 보완'),
        { [leadId]: handoff },
        true,
        {
          assignment,
          reworkOf: prior,
          sources: materials(assignment, dev?.sources ?? sources, []),
        },
      );
      assigned.set(assignment.role, repairId);
      lastRole = assignment.role;
      if (findings.status !== 'done') {
        review = findings;
        parent = repairId;
        continue;
      }
      const latest = [...assigned].map(
        ([role, node]) => actor(role).position + ' · ' + evidence[node],
      );
      parent = 'Q' + suffix;
      review = await execute(
        'qa',
        qa,
        parent,
        '자동 보완 ' + attempt + ' · 전체 기준 재검토',
        { [repairId]: [assignment.task, ...latest].join('\n') },
        true,
      );
    }
    // The final answer uses the latest result only. Earlier attempts remain
    // visible in the workflow without contradicting the corrected findings.
    for (const [role, node] of assigned)
      if (role !== lastRole) extra.push(actor(role).position + ' · ' + evidence[node]);
    return { findings, review, extra, ids: Object.keys(evidence) };
  }
  const remaining = turns - 1 - jobs.length - questions.size * 2 - (review === findings ? 0 : 1);
  if (
    !holdRepairs &&
    !dev?.browserSummary.startsWith('미검증') &&
    review.status === 'needs_changes' &&
    remaining >= 2
  ) {
    const parent = evidence.Q ? 'Q' : 'I';
    extra.push(
      evidence.Q
        ? tr('QA 보완 요청 · ', 'QA requested changes · ') + review.summary
        : tr('통합 검사 실패 후 보완 · ', 'Rework after integration checks failed · ') +
            dev!.checks.map(checkText).join(' · '),
    );
    const repair = evidence.Q ?? '실패한 격리 검사를 보완하고 다시 검증하세요.';
    const task = [...Object.values(transfers), '배정된 업무 · ' + repair].join('\n');
    // Editing has stopped and every proposal is in the workspace. The primary
    // owns the union of the original writers for one repair pass. Only send
    // their assigned sources and the evidence actually cited by the team/QA.
    const assignment: Assignment = {
      role: plan.role,
      route: byRole.get(plan.role)!.route,
      files: writers.flatMap((w) => w.files),
      readFiles: jobs
        .filter((job) => job.role === plan.role || job.files.length)
        .flatMap((job) => job.readFiles ?? []),
      after: [],
      task: repair,
    };
    findings = await execute(
      'analyst',
      primary,
      'D2',
      dev ? '통합 보완 및 재검사' : '분석 보완',
      { [parent]: task },
      true,
      {
        assignment,
        sources: materials(assignment, dev?.sources ?? sources, [
          ...[...completed.values()].map((work) => work.result),
          review,
        ]),
      },
    );
    review =
      findings.status === 'needs_changes'
        ? findings
        : await execute(
            'qa',
            qa,
            'Q2',
            '독립 재검토',
            { D2: [task, evidence.D2].join('\n') },
            true,
          );
  }
  return { findings, review, extra, ids: Object.keys(evidence) };
}
