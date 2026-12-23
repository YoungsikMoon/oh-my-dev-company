import type { Member, Role } from '../../packages/contracts/index.ts';
import type { Source, Stage, verifyResult } from './analysisPolicy.ts';
import type { Development } from './development.ts';
import type { Tick } from './team.ts';
import type { Case } from './developmentChecks.ts';
import { reject } from './projects.ts';
import { runPlan, type Assignment } from './teamPlan.ts';

export type Proposal = { edits: { path: string; before: string; after: string }[]; tests: Case[] };
export type Submission = ReturnType<typeof verifyResult> & {
  assignments?: Assignment[];
  questionTo?: Role;
  proposal?: Proposal;
};
export type Unit = {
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
) => Promise<Submission>;
type Completed = { node: string; result: Submission };
type Options = {
  plan: Submission;
  actor: (role: Role) => Member;
  execute: Execute;
  publish: (tick: Tick) => void;
  check: () => void;
  evidence: Record<string, string>;
  turns: number;
  sources: Source[];
  dev?: Development;
  title: string;
};

export async function runAutomatic({
  plan,
  actor,
  execute,
  publish,
  check,
  evidence,
  turns,
  sources,
  dev,
  title,
}: Options) {
  const jobs = plan.assignments!;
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
      L:
        plan.summary +
        '\n' +
        job.task +
        (job.files.length ? '\n담당 파일 · ' + job.files.join(', ') : ''),
    };
    for (const parent of job.after) {
      const prev = inputs.get(parent)!;
      transfers[prev.node] = actor(parent).position + ' · ' + evidence[prev.node];
    }
    const upstream = [...inputs.values()].flatMap((x) => x.result.proposal?.edits ?? []);
    const material = dev && upstream.length ? dev.propose(upstream).next : sources;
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
    const question = employee.position + ' 질문 · ' + evidence[node];
    const assignment = { role: colleague, task: job.task, files: [], after: [] };
    await call(colleague, () =>
      execute(
        'analyst',
        actor(colleague),
        answerId,
        '동료 질문 답변',
        { [node]: question },
        false,
        { checkPlan, assignment, sources: material, answering: node },
      ),
    );
    const answer = actor(colleague).position + ' 답변 · ' + evidence[answerId];
    questions.set(job.role, question + '\n' + answer);
    const final = await call(job.role, () =>
      execute(
        'analyst',
        employee,
        resumeId,
        '답변 확인 후 작업 재개',
        { [answerId]: [...Object.values(transfers), question, answer].join('\n') },
        false,
        { ...unit, resuming: node },
      ),
    );
    return { node: resumeId, result: final };
  });
  check();
  const extra: string[] = [];
  let transfers: Transfer = {};
  for (const [role, { node }] of completed) {
    const text = actor(role).position + ' · ' + evidence[node];
    if (questions.has(role)) extra.push(questions.get(role)!);
    if (role !== plan.role) extra.push(text);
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
    publish({
      kind: 'integration.finished',
      tree: dev.tree,
      changes: { I: dev.passed ? 'passed' : 'changes_requested' },
      activity: {
        node: 'I',
        names: dev.checks.slice(0, 16),
        state: dev.passed ? '검사 통과 · 작업본 커밋' : '검사 미통과',
      },
    });
    transfers = { I: Object.values(transfers).join('\n') };
  }
  let review =
    findings.status === 'needs_changes'
      ? findings
      : await execute('qa', qa, 'Q', '독립 검토', transfers);
  const remaining = turns - 1 - jobs.length - questions.size * 2 - (review === findings ? 0 : 1);
  if (review.status === 'needs_changes' && remaining >= 2) {
    const parent = evidence.Q ? 'Q' : 'I';
    const task = [...Object.values(transfers), evidence.Q ?? '실패한 검사를 보완하세요.'].join(
      '\n',
    );
    // Editing has stopped and every proposal is in the workspace. The primary
    // now owns only the union of the original assignments for one repair pass.
    findings = await execute(
      'analyst',
      primary,
      'D2',
      dev ? '통합 보완 및 재검사' : '분석 보완',
      { [parent]: task },
      true,
      {
        assignment: {
          role: plan.role,
          files: writers.flatMap((w) => w.files),
          after: [],
          task: plan.summary,
        },
        sources: dev?.sources ?? sources,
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
