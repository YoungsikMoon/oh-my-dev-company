// Only the bounded, owner-only snapshot is used. Completion is a task
// decision. Calls, reviews and elapsed times belong to specific rounds.
export interface StaffSample {
  node: string;
  role: string;
  worker: string | null;
  employee: string | null;
  name: string | null;
  board: string | null;
  domain: string | null;
  rework: number;
  verdict: string | null;
  sent: number;
  tokens: number | null;
  model: string | null;
  tools: (number | null)[];
}
export interface QualityRound {
  runId: string;
  post: string;
  number: number;
  project: string;
  board: string;
  domain: string;
  round: number;
  status: string;
  origin: 'live' | 'external' | 'simulation';
  complete: number;
  remote: string | null;
  ciPassed: number;
  ciFailed: number;
  review: string | null;
  pending: number;
  unverified: number;
  failed: number;
  passed: number;
  elapsed: number | null;
  wait: number | null;
  staff: StaffSample[];
}
export type QualityFilter = { domain?: string; board?: string; person?: string };
export function personKey(r: QualityRound, a: StaffSample) {
  // Execution slots share one employee policy. Do not invent a separate person for a slot.
  return JSON.stringify([r.project, a.employee || a.role]);
}
function average(rows: QualityRound[], key: 'elapsed' | 'wait') {
  const data = rows.flatMap((r) => (r[key] !== null && r[key] >= 0 ? [r[key]] : []));
  return data.length ? Math.round(data.reduce((a, b) => a + b, 0) / data.length) : undefined;
}
export function qualityStats(rounds: QualityRound[], filter: QualityFilter = {}) {
  const people = new Map<string, { project: string; name: string }>();
  const models = new Map<string, { calls: number; known: number; tokens?: number }>();
  const rows: QualityRound[] = [];
  let first = 0,
    accepted = 0,
    rejected = 0,
    rework = 0,
    simulation = 0,
    external = 0;
  const assigned = new Set<string>();
  const completed = new Set<string>();
  const call = (model: string, tokens: number | null) => {
    const m = models.get(model) ?? { calls: 0, known: 0 };
    m.calls++;
    if (tokens !== null && Number.isSafeInteger(tokens) && tokens >= 0) {
      m.known++;
      m.tokens = (m.tokens ?? 0) + tokens;
    }
    models.set(model, m);
  };
  for (const r of rounds) {
    const inScope = (board: string, domain: string) =>
      (!filter.board || filter.board === board) && (!filter.domain || filter.domain === domain);
    const home = inScope(r.board, r.domain);
    if (r.origin !== 'live') {
      if (home && !filter.person) r.origin === 'external' ? external++ : simulation++;
      continue;
    }
    const staff = r.staff.filter((s) => inScope(s.board ?? r.board, s.domain ?? r.domain));
    for (const s of staff)
      people.set(personKey(r, s), { project: r.project, name: s.name || s.role });
    const selected = staff.filter((s) => !filter.person || personKey(r, s) === filter.person);
    if (!selected.length && (filter.person || !home || r.staff.length)) continue;
    rows.push(r);
    assigned.add(r.post);
    if (r.complete) completed.add(r.post);
    // A pre-implementation acceptance plan is not a review. A blocked,
    // interrupted or missing review cannot establish a first-pass rate.
    const qa = r.staff.find((s) => s.role === 'qa' && s.node !== 'A0');
    if (qa?.verdict === 'passed' || qa?.verdict === 'changes_requested') {
      first++;
      if (qa.verdict === 'passed') accepted++;
    }
    rejected += r.staff.filter(
      (s) => s.role === 'qa' && s.node !== 'A0' && s.verdict === 'changes_requested',
    ).length;
    for (const s of selected) {
      if (s.rework && s.role !== 'lead' && s.role !== 'qa') rework++;
      if (s.sent) call(s.model ?? '', s.tokens);
      for (const t of s.tools) call('', t);
    }
  }
  const sum = (key: 'passed' | 'failed' | 'unverified' | 'ciPassed' | 'ciFailed') =>
    rows.reduce((n, r) => n + r[key], 0);
  const usage = [...models.values()];
  const known = usage.reduce((n, m) => n + m.known, 0);
  return {
    rows,
    people,
    models,
    assigned: assigned.size,
    completed: completed.size,
    first,
    accepted,
    rejected,
    rework,
    simulation,
    external,
    elapsed: average(rows, 'elapsed'),
    wait: average(rows, 'wait'),
    passed: sum('passed'),
    failed: sum('failed'),
    unverified: sum('unverified'),
    ciPassed: sum('ciPassed'),
    ciFailed: sum('ciFailed'),
    known,
    calls: usage.reduce((n, m) => n + m.calls, 0),
    tokens: known ? usage.reduce((n, m) => n + (m.tokens ?? 0), 0) : undefined,
  };
}
