import { t as tr } from './i18n.ts';
import { workerMember } from '../../../packages/contracts/team.ts';
import { activityLabel } from './activityLabel.ts';
import type { Member, PostDetail, Run } from '../../../packages/contracts/index.ts';
import type { GitHubRun, GitHubStage } from './GitHubRun';

type Event = Run['events'][number];
type Task = NonNullable<Event['add']>[number];
type DeliveryTimeline = Pick<GitHubRun, 'status' | 'report'> & {
  stages: (GitHubStage & { local?: boolean; automaticLocal?: boolean })[];
};

export type TaskView = Task & {
  // Display only. Detail panels and replay always use the original task list.
  folded?: number;
  // Absent on historical runs. A missing match in a saved snapshot never falls back to a live member.
  member?: Member | null;
  automatic?: boolean;
  column: number;
  row: number;
  evidence: string[];
  messages: (NonNullable<Event['message']> & { createdAt: string })[];
  history: { state: string; createdAt: string }[];
  reworkOf?: string;
  reworkNumber?: number;
  waitReason?: string;
  delivery?: DeliveryTimeline['stages'][number];
  historical?: boolean;
  verifiedTree?: string;
};

export function routeName(task: TaskView) {
  return task.route ? task.route.domainName + ' / ' + task.route.boardName : '';
}

export function taskTitle(task: TaskView) {
  const revision =
    /^자동 보완 (\d+) · (원인 분석 및 재배정|수정 및 재검사|분석 보완|전체 기준 재검토)$/.exec(
      task.title,
    );
  if (revision && activityLabel(revision[2]) !== revision[2])
    return (
      tr('workflow.revisionNumber', { round: Number(revision[1]) }) +
      ' · ' +
      activityLabel(revision[2])
    );
  const title = activityLabel(task.title);
  return task.reworkNumber && !/^(?:자동 보완 |Auto-revision )/.test(title)
    ? tr('workflow.revision') + task.reworkNumber + tr('workflow.roundDivider') + title
    : title;
}

// Describe only work supported by the current frame. In particular, a waiting
// final report is not necessarily waiting for the owner's approval.
export function taskProgress(task: TaskView) {
  if (task.state === 'approval') return tr('workflow.waitingForOwner');
  if (task.delivery) {
    if (task.state === 'reconciling') return tr('workflow.confirmingRemote');
    if (task.state === 'running' || task.state === 'waiting') {
      if (task.delivery.kind === 'ci') return tr('workflow.checkingRemote');
      if (task.delivery.kind === 'push') return tr('workflow.sendingChanges');
    }
    return '';
  }
  if (task.state === 'waiting') {
    if (task.id === 'F') return '';
    return task.messages.some((m) => m.from === task.id && m.kind === 'question')
      ? tr('workflow.waitingForAnswer')
      : tr('workflow.waitingForTeam');
  }
  if (task.state !== 'running') return '';
  if (task.id === 'I' && task.role === 'system') return tr('workflow.checkingTogether');
  if (task.id === 'F') return tr('workflow.writingReport');
  if (task.role === 'qa') return tr('workflow.checkingResult');
  if (task.role === 'lead')
    return task.id === 'L' ? tr('workflow.planningWork') : tr('workflow.revisingPlan');
  if (/^H\d*$/.test(task.id)) return tr('workflow.answeringQuestion');
  if (task.reworkOf) return tr('workflow.revisingWork');
  if (task.files?.length || task.title === '격리 개발 및 테스트')
    return tr('workflow.workingOnChanges');
  return tr('workflow.reviewingRequest');
}

// Compare the saved identities AND names. A transfer or renamed channel must
// remain visible on each card, even if a repair group is later collapsed.
function commonRoute(nodes: TaskView[]) {
  const first = nodes[0]?.route;
  if (!first || nodes.length < 2) return '';
  return nodes.every(
    ({ route }) =>
      route &&
      route.domainId === first.domainId &&
      route.boardId === first.boardId &&
      route.domainName === first.domainName &&
      route.boardName === first.boardName,
  )
    ? routeName(nodes[0])
    : '';
}

// The existing local approval remains independent of remote publishing.
// Keep only the report for this exact round; never infer approval from a branch.
export function deliveryHistory(
  run: Run,
  post?: Pick<PostDetail, 'id' | 'runId' | 'projectId' | 'approvalPending' | 'comments'>,
  remote?: GitHubRun,
): DeliveryTimeline | undefined {
  const closed = run.events.at(-1);
  if (
    !post ||
    post.id !== run.postId ||
    post.projectId !== run.projectId ||
    !closed?.report ||
    !run.settings?.live ||
    run.mode !== 'development'
  )
    return remote;
  const report = post.comments.find(
    (c) =>
      c.kind === 'report' && c.postId === post.id && c.runId === run.id && c.round === run.round,
  );
  if (!report || (closed.report.id && closed.report.id !== report.id)) return remote;
  const pending = post.runId === run.id && post.approvalPending && !report.appliedAt;
  if (!pending && !report.appliedAt && !remote?.stages.length) return remote;
  const first = remote?.stages[0];
  const request: DeliveryTimeline['stages'][number] = {
    id: 'source',
    kind: 'approval',
    local: true,
    title: tr('workflow.reviewLocalChanges'),
    detail: tr('workflow.reviewIsolatedChangesAndApplyThemAfterOwner'),
    time: closed.createdAt,
    status: 'waiting',
    commit: closed.report.commit ?? closed.commit,
    route: run.settings.route,
  };
  // A standing grant is not a new manual approval. Use the stored outcome,
  // never the task's request flag or the current project policy.
  const automatic = closed.report.localApplication === 'applied' && !!report.appliedAt;
  const stages = automatic ? [] : [request];
  // A combined approval is already recorded in the GitHub journal.
  if (report.appliedAt && (!first || Date.parse(report.appliedAt) < Date.parse(first.time))) {
    stages.push({
      ...request,
      id: 'source-applied',
      ...(automatic && { automaticLocal: true }),
      title: automatic ? tr('workflow.automaticLocal') : tr('chat.appliedToSource'),
      detail: automatic
        ? tr('workflow.appliedAfterQA')
        : tr('workflow.appliedLocallyAfterOwnerApproval'),
      time: report.appliedAt,
      status: 'succeeded',
    });
  }
  return {
    status: first && remote ? remote.status : pending ? 'waiting' : 'succeeded',
    report: remote?.report,
    stages: [...stages, ...(remote?.stages ?? [])],
  };
}

export function timelineLength(run: Run, delivery?: DeliveryTimeline) {
  return run.seq + (run.events.at(-1)?.report ? (delivery?.stages.length ?? 0) : 0);
}

function remoteState(step: GitHubStage) {
  if (step.status === 'succeeded') return 'passed';
  if (step.status === 'unknown' || step.status === 'incomplete') return 'reconciling';
  if (step.status === 'waiting' && ['approval', 'decision'].includes(step.kind)) return 'approval';
  return step.status;
}

export function projectFlow(run: Run, at: number, delivery?: DeliveryTimeline) {
  const events = run.events.filter((event) => event.seq <= at);
  const tasks = new Map<string, TaskView>();
  const attempts = new Map<string, string>();
  const rows: number[] = [];
  const frontier = new Set<string>();
  let reworks = 0;
  const automatic = run.settings?.live?.auto === true;
  const employee = (role: string, worker?: string) => {
    const saved = run.settings?.members.find(
      (m) => m.projectId === run.projectId && m.active && m.role === role,
    );
    return saved && workerMember(saved, worker);
  };

  // Fold the prefix only. IDs of evidence and messages are scoped to one task, not its role.
  for (const event of events) {
    const { add, changes, attempt, message, createdAt } = event;
    for (const node of add ?? []) {
      const column = Math.max(0, ...node.parents.map((id) => tasks.get(id)!.column + 1));
      const row = rows[column] ?? 0;
      if (node.id !== 'F') {
        rows[column] = row + 1;
        frontier.add(node.id);
        for (const id of node.parents) frontier.delete(id);
      }
      tasks.set(node.id, {
        ...node,
        route: node.route ?? run.settings?.route,
        ...(automatic && { automatic: true }),
        member:
          run.settings && node.role !== 'owner' && node.role !== 'system'
            ? (employee(node.role, node.worker) ?? null)
            : undefined,
        column,
        row,
        reworkOf: event.reworkOf,
        ...(event.reworkOf && { reworkNumber: reworks + 1 }),
        history: [{ state: node.state, createdAt }],
        evidence: [],
        messages: [],
      });
    }
    for (const [id, state] of Object.entries(changes ?? {})) {
      const task = tasks.get(id)!;
      task.state = state;
      task.history.push({ state, createdAt });
    }
    if (attempt) attempts.set(attempt.id, attempt.node);
    if (event.finish) {
      const task = tasks.get(attempts.get(event.finish)!)!;
      task.evidence.push(...(event.evidence ?? []));
      task.verifiedTree = event.verifiedTree;
    }
    if (event.reworkOf) reworks++;
    if (message) {
      for (const id of new Set([message.from, message.to])) {
        tasks.get(id)!.messages.push({ ...message, createdAt });
      }
    }
  }

  const last = events.at(-1);
  const report = last?.report;
  const end = tasks.get('F');
  // GitHub is an append-only history after the local report. Fold just the
  // visible prefix, without exposing the final CI verdict in earlier frames.
  const stages = report && delivery ? delivery.stages.slice(0, Math.max(0, at - run.seq)) : [];
  const step = stages.at(-1);
  const current = !!step && stages.length === delivery?.stages.length;
  let status = last?.status;
  for (const stage of stages) {
    // The latest GitHub decision is the final report itself, not a second end.
    if (stage === step && stage.kind === 'decision') continue;
    const id = 'github-' + stage.id;
    const role = stage.automaticLocal
      ? 'system'
      : stage.kind === 'approval'
        ? 'owner'
        : stage.kind === 'decision'
          ? 'lead'
          : 'system';
    const state = remoteState(stage);
    const historical =
      stage !== step && ['running', 'reconciling', 'approval', 'waiting'].includes(state);
    tasks.set(id, {
      id,
      title: stage.kind === 'decision' ? tr('workflow.previousReview') : stage.title,
      role,
      state: historical ? 'recorded' : state,
      historical,
      parents: [...frontier],
      column: rows.length,
      row: 0,
      route: stage.route ?? run.settings?.route,
      member: role === 'owner' || role === 'system' ? undefined : (employee(role) ?? null),
      history: [{ state, createdAt: stage.time }],
      evidence: [],
      messages: [],
      delivery: stage,
    });
    rows.push(1);
    frontier.clear();
    frontier.add(id);
  }
  if (end) {
    end.column = rows.length;
    end.row = 0;
    if (report?.owner === 'lead' && run.settings) {
      end.role = 'lead';
      end.member = employee('lead') ?? null;
    }
    if (step) {
      const finalStatus =
        current && delivery
          ? delivery.status
          : step.status === 'succeeded'
            ? 'running'
            : step.status;
      status =
        finalStatus === 'unknown'
          ? 'reconciling'
          : finalStatus === 'waiting' && step.kind === 'approval'
            ? 'approval'
            : finalStatus;
      end.state = ['failed', 'cancelled', 'succeeded'].includes(finalStatus)
        ? finalStatus
        : 'waiting';
      end.history.push({ state: end.state, createdAt: step.time });
      if (end.state === 'waiting') end.waitReason = step.title + ' · ' + step.detail;
    }
    if (end.state === 'cancelled') end.title = tr('workflow.cancelledReport');
    if (end.state === 'failed') end.title = tr('workflow.failedReport');
    if (report?.evidence) {
      end.evidence = report.evidence;
    }
  }
  const nodes = [...tasks.values()].sort((a, b) => a.column - b.column || a.row - b.row);
  for (const node of nodes) {
    if (node.state !== 'waiting' || node.waitReason || node.delivery) continue;
    const question = node.messages.findLast((m) => m.from === node.id && m.kind === 'question');
    const other = question ? tasks.get(question.to) : undefined;
    if (other)
      node.waitReason = (other.member?.name ?? other.title) + tr('workflow.awaitingReply2');
    else if (node.id === 'F') {
      const missing = [...frontier]
        .map((id) => tasks.get(id)!)
        .filter((task) => ['running', 'waiting', 'queued'].includes(task.state));
      node.waitReason = missing.length
        ? missing.map((task) => task.member?.name ?? task.title).join(', ') +
          tr('workflow.awaitingResult2')
        : tr('workflow.preparingReport2');
    }
  }
  const edges = nodes.flatMap((node) => {
    const terminal = node.id === 'F';
    const parents = terminal ? [...frontier] : node.parents;
    return parents.map((source) => {
      const from = tasks.get(source)?.route?.boardId;
      return {
        source,
        target: node.id,
        temporary: terminal && (!report || end?.state === 'waiting'),
        transfer: !!(from && node.route && from !== node.route.boardId),
      };
    });
  });
  return {
    nodes,
    edges,
    commonRoute: commonRoute(nodes),
    team: automatic
      ? automaticTeam(
          events,
          nodes.filter((node) => node.id !== 'F' && !node.delivery),
          employee,
        )
      : undefined,
    last,
    report,
    step,
    status,
    deliveryReport: current ? delivery?.report : undefined,
    turns: attempts.size,
    reworks,
    commit: events.find((event) => event.commit),
  };
}

export type Snapshot = ReturnType<typeof projectFlow>;

// A manual D2/Q2 can be a single retry or an answer. A distinct planning
// node, and the actual edges from it, identify the new automatic sequence.
export function repairGroups(nodes: TaskView[]) {
  const groups = new Map<string, TaskView[]>();
  for (const plan of nodes) {
    const index = /^P([2-9]\d*)$/.exec(plan.id)?.[1];
    if (!index || plan.role !== 'lead') continue;
    const group = [plan];
    for (const id of ['D' + index, 'Q' + index]) {
      const child = nodes.find((n) => n.id === id);
      if (!child || child.parents.length !== 1 || child.parents[0] !== group.at(-1)!.id) break;
      group.push(child);
    }
    groups.set(plan.id, group);
  }
  return groups;
}

export function foldRepairs(view: Snapshot) {
  const replace = new Map<string, string>();
  const folded = new Map<string, number>();
  for (const group of repairGroups(view.nodes).values()) {
    if (group.length !== 3 || group.some((n) => !['passed', 'changes_requested'].includes(n.state)))
      continue;
    if (group.some((n) => view.nodes.some((m) => m !== n && m.column === n.column))) continue;
    const [plan, dev, qa] = group;
    if (
      view.edges.some(
        (e) =>
          (e.source === plan.id && e.target !== dev.id) ||
          (e.source === dev.id && e.target !== qa.id),
      )
    )
      continue;
    replace.set(plan.id, qa.id);
    replace.set(dev.id, qa.id);
    folded.set(qa.id, Number(qa.id.slice(1)) - 1);
  }
  if (!replace.size) return view;
  let hidden = 0;
  const nodes: TaskView[] = [];
  for (const task of view.nodes) {
    if (replace.has(task.id)) {
      hidden++;
      continue;
    }
    nodes.push({ ...task, column: task.column - hidden, folded: folded.get(task.id) });
  }
  const edges = view.edges.flatMap((e) => {
    const source = replace.get(e.source) ?? e.source;
    const target = replace.get(e.target) ?? e.target;
    return source === target ? [] : [{ ...e, source, target }];
  });
  return { ...view, nodes, edges };
}

// Count a worker once across questions and resumptions, even with a shared role.
function automaticTeam(
  events: Event[],
  tasks: TaskView[],
  employee: (role: string, worker?: string) => Member | undefined,
) {
  const roles = events.find((e) => e.activity?.state === '업무 배정 완료')?.activity?.names ?? [];
  const assigned = new Set(roles);
  const people = tasks.filter((task) => task.role !== 'owner' && task.role !== 'system');
  const identity = (task: TaskView) => task.worker ?? task.role;
  for (const task of people) if (/^(D\d*|[WH]\d+)$/.test(task.id)) assigned.add(identity(task));
  const workers = [...assigned].map((id) => {
    const own = people.filter((task) => identity(task) === id);
    const role = own[0]?.role ?? id.replace(/\d+$/, '');
    const worker = own[0]?.worker ?? (role !== id || assigned.has(role + '2') ? id : undefined);
    const task =
      own.find((t) => t.state === 'running') ??
      own.find((t) => t.state === 'queued') ??
      own.find((t) => t.state === 'waiting') ??
      own.at(-1);
    return {
      role,
      worker,
      name: employee(role, worker)?.name ?? tr('workflow.memberUnavailable'),
      task,
    };
  });
  const count = (state: string) =>
    new Set(people.filter((t) => t.state === state).map(identity)).size;
  const check = tasks.find((t) => t.id === 'I' && t.role === 'system');
  return {
    workers,
    running: count('running'),
    queued: count('queued'),
    waiting: count('waiting'),
    check,
  };
}

export const graphSize = { width: 202, height: 135, columnStep: 258, rowStep: 177, minZoom: 0.04 };

// Reserve space below the nodes for zoom and tracking controls. During live work
// keep every active lane visible; the overview also includes all columns.
export function graphFrame(
  paneWidth: number,
  paneHeight: number,
  lastColumn: number,
  rows: number,
  focus?: { first: number; last: number; selected?: { row: number; zoom: number } },
) {
  const { width, height, columnStep, rowStep, minZoom } = graphSize;
  const spaceX = Math.max(1, paneWidth - 44);
  const spaceY = Math.max(1, paneHeight - 96);
  const total = lastColumn * columnStep + width;
  const first = focus?.first ?? 0;
  const last = focus?.last ?? lastColumn;
  const selected = focus?.selected;
  const fitX = spaceX / ((last - first) * columnStep + width);
  const fitY = spaceY / (height + (selected ? 0 : Math.max(0, rows - 1) * rowStep));
  const zoom = Math.max(minZoom, Math.min(fitX, fitY, selected?.zoom ?? 1.08));
  const half = spaceX / (2 * zoom);
  const center = ((first + last) * columnStep) / 2 + width / 2;
  const x = 2 * half >= total ? total / 2 : Math.max(half, Math.min(total - half, center));
  const y = height / 2 + (selected?.row ?? 0) * rowStep + 30 / zoom;
  return { x, y, zoom };
}
