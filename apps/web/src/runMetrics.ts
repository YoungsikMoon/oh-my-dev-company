import type { CallUsage, ExecutionDetail, FlowEvent } from '../../../packages/contracts/index.ts';

type Attempt = CallUsage & {
  id: string;
  node: string;
  sent: boolean;
  detail?: ExecutionDetail;
};

const count = (value?: number): value is number =>
  value !== undefined && Number.isSafeInteger(value) && value >= 0;

// Each event contains the latest cumulative sample. Only the visible prefix of
// the stream is supplied here, including on graph replay.
export function executionMetrics(events: FlowEvent[]) {
  const attempts = new Map<string, Attempt>();
  const active = new Map<string, Attempt>();
  let first: string | undefined;
  let closed: string | undefined;
  let repairs = 0;
  for (const event of events) {
    if (event.attempt && !attempts.has(event.attempt.id)) {
      first ??= event.createdAt;
      const { id, node } = event.attempt;
      const row: Attempt = { id, node, sent: false };
      attempts.set(id, row);
      active.set(node, row);
    }
    if (event.kind === 'round.closed') closed = event.createdAt;
    if (event.goalStep) repairs = Math.max(repairs, event.goalStep.attempt);
    const sample = event.execution ?? event.activity;
    const row = sample && active.get(sample.node);
    if (row && sample && (!event.finish || event.finish === row.id)) {
      if (event.execution) {
        row.detail = event.execution;
        row.promptBytes = event.execution.promptBytes;
      }
      if (event.kind === 'context.sent' || event.execution?.confirmed) row.sent = true;
      if (count(sample.tokens) && (row.tokens === undefined || sample.tokens >= row.tokens)) {
        row.sent = true;
        if (sample.tokens !== row.tokens || event.execution?.tokenSplit)
          row.tokenSplit = event.execution?.tokenSplit;
        row.tokens = sample.tokens;
      }
    }
    if (event.finish) {
      const finished = attempts.get(event.finish);
      if (finished && active.get(finished.node) === finished) active.delete(finished.node);
    }
  }
  const rows = [...attempts.values()];
  const totals = usageTotals(rows);
  const elapsed = first && closed ? Date.parse(closed) - Date.parse(first) : NaN;
  return {
    rows,
    totals,
    repairs,
    usage: {
      elapsed: elapsed >= 0 ? elapsed : undefined,
      attempts: attempts.size,
      known: rows.filter((row) => count(row.tokens)).length,
      tokens: totals.tokens,
    },
  };
}

export function usageTotals(rows: Attempt[]) {
  // The provider reports auxiliary AI calls independently of the main call.
  // A started task can still fail before its first request leaves the app.
  const tools = rows.flatMap((row) => row.detail?.toolCalls ?? []);
  const calls: CallUsage[] = [...rows.filter((row) => row.sent), ...tools];
  const samples = calls.flatMap((call) => (count(call.tokens) ? [call.tokens] : []));
  const splits = calls.flatMap(({ tokens, tokenSplit: s }) =>
    s && count(s.input) && count(s.output) && s.input + s.output === tokens ? [s] : [],
  );
  const cached = splits.flatMap((s) =>
    count(s.cachedInput) && s.cachedInput <= s.input ? [s.cachedInput] : [],
  );
  return {
    calls: calls.length,
    tools: tools.length,
    known: samples.length,
    tokens: samples.length ? samples.reduce((sum, value) => sum + value, 0) : undefined,
    // Never turn an absent breakdown into a zero or compare partial inputs with full outputs.
    input:
      splits.length && splits.length === calls.length
        ? splits.reduce((sum, s) => sum + s.input, 0)
        : undefined,
    output:
      splits.length && splits.length === calls.length
        ? splits.reduce((sum, s) => sum + s.output, 0)
        : undefined,
    cached:
      cached.length && cached.length === calls.length
        ? cached.reduce((sum, n) => sum + n, 0)
        : undefined,
    bytes:
      calls.length && calls.every((c) => count(c.promptBytes))
        ? calls.reduce((sum, c) => sum + c.promptBytes!, 0)
        : undefined,
  };
}
