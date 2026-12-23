import type { FlowEvent } from '../../../packages/contracts/index.ts';

type Lookup = { name: string; state: string; at: string };

// The caller supplies only events visible at the current replay position.
export function executionLog(events: FlowEvent[], node: string) {
  let sentAt: string | undefined;
  const calls: Lookup[] = [];
  for (const event of events) {
    const activity = event.activity;
    if (activity?.node !== node) continue;
    if (event.kind === 'context.sent') sentAt = event.createdAt;
    if (event.kind !== 'tool.observed' || !activity.state.startsWith('호출')) continue;
    for (const name of activity.names) {
      const entry = { name, state: activity.state, at: event.createdAt };
      const pending = calls.findLastIndex((c) => c.name === name && c.state === '호출 중');
      if (pending === -1 || entry.state === '호출 중') calls.push(entry);
      else calls[pending] = entry;
    }
  }
  return { sentAt, calls };
}
