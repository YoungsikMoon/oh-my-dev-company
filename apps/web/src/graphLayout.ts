import type { Member, Run } from '../../../packages/contracts/index.ts';

type Event = Run['events'][number];
type Task = NonNullable<Event['add']>[number];

export type TaskView = Task & {
  // Absent on historical runs. A missing match in a saved snapshot never falls back to a live member.
  member?: Member | null;
  automatic?: boolean;
  column: number;
  row: number;
  evidence: string[];
  messages: (NonNullable<Event['message']> & { createdAt: string })[];
  history: { state: string; createdAt: string }[];
  reworkOf?: string;
  verifiedTree?: string;
};

export function projectFlow(run: Run, at: number) {
  const events = run.events.filter((event) => event.seq <= at);
  const tasks = new Map<string, TaskView>();
  const attempts = new Map<string, string>();
  const rows: number[] = [];
  const frontier = new Set<string>();
  let reworks = 0;
  const automatic = run.settings?.live?.auto === true;
  const employee = (role: string) =>
    run.settings?.members.find((m) => m.projectId === run.projectId && m.active && m.role === role);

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
        ...(automatic && { automatic: true }),
        member:
          run.settings && node.role !== 'owner' && node.role !== 'system'
            ? (employee(node.role) ?? null)
            : undefined,
        column,
        row,
        reworkOf: event.reworkOf,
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
  if (end) {
    end.column = rows.length;
    end.row = 0;
    if (end.state === 'cancelled') end.title = '중단 보고';
    if (end.state === 'failed') end.title = '실패 보고';
    if (report?.evidence) {
      end.evidence = report.evidence;
    }
  }
  const nodes = [...tasks.values()].sort((a, b) => a.column - b.column || a.row - b.row);
  const edges = nodes.flatMap((node) => {
    const terminal = node.id === 'F';
    const parents = terminal ? [...frontier] : node.parents;
    return parents.map((source) => ({ source, target: node.id, temporary: terminal && !report }));
  });
  return {
    nodes,
    edges,
    team: automatic ? automaticTeam(events, [...tasks.values()], employee) : undefined,
    last,
    report,
    turns: attempts.size,
    reworks,
    commit: events.find((event) => event.commit),
  };
}

export type Snapshot = ReturnType<typeof projectFlow>;

// Roles are identifiers in the plan. Resolve them against this run's roster only.
// A worker may answer a question and later resume another task; count each role once.
function automaticTeam(
  events: Event[],
  tasks: TaskView[],
  employee: (role: string) => Member | undefined,
) {
  const roles =
    events.find((e) => e.activity?.node === 'L' && e.activity.state === '업무 배정 완료')?.activity
      ?.names ?? [];
  const assigned = new Set(roles);
  const people = tasks.filter((task) => task.role !== 'owner' && task.role !== 'system');
  for (const task of people) if (/^(D|W\d+)$/.test(task.id)) assigned.add(task.role);
  const workers = [...assigned].map((role) => {
    const own = people.filter((task) => task.role === role);
    const task =
      own.find((t) => t.state === 'running') ??
      own.find((t) => t.state === 'queued') ??
      own.find((t) => t.state === 'waiting') ??
      own.at(-1);
    return { role, name: employee(role)?.name ?? '직원 정보 없음', task };
  });
  const count = (state: string) =>
    new Set(people.filter((t) => t.state === state).map((t) => t.role)).size;
  const check = tasks.find((t) => t.id === 'I' && t.role === 'system');
  return {
    workers,
    running: count('running'),
    queued: count('queued'),
    waiting: count('waiting'),
    check,
  };
}

export const graphSize = { width: 174, height: 116, columnStep: 226, rowStep: 166, minZoom: 0.04 };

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
