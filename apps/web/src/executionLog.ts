import type { FlowEvent } from '../../../packages/contracts/index.ts';

type Lookup = { name: string; state: string; at: string };

// The caller supplies only events visible at the current replay position.
export function executionLog(events: FlowEvent[], node: string) {
  let sentAt: string | undefined;
  const calls: Lookup[] = [];
  // Keep pre-0.15 name-only events and new correlated calls separate.
  const pending = new Map<string, number[]>();
  for (const event of events) {
    const activity = event.activity;
    if (activity?.node !== node) continue;
    if (event.kind === 'context.sent') sentAt = event.createdAt;
    if (event.kind !== 'tool.observed' || !activity.state.startsWith('호출')) continue;
    for (const name of activity.names) {
      const entry = { name, state: activity.state, at: event.createdAt };
      const key = JSON.stringify([name, activity.callRef]);
      const indices = pending.get(key) ?? [];
      if (entry.state === '호출 중') {
        indices.push(calls.length);
        pending.set(key, indices);
        calls.push(entry);
      } else {
        const index = indices.pop();
        if (index === undefined) calls.push(entry);
        else calls[index] = entry;
      }
    }
  }
  return { sentAt, calls };
}
