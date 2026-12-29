import test from 'node:test';
import assert from 'node:assert/strict';
import type { FlowEvent, ExecutionDetail } from '../packages/contracts/index.ts';
import { executionMetrics, usageTotals } from '../apps/web/src/runMetrics.ts';

const execution: ExecutionDetail = {
  node: 'dev',
  model: 'local',
  effort: 'medium',
  why: '',
  skills: [],
  skipped: [],
  guides: [],
};
function sample(kind: string, rest: Partial<FlowEvent> = {}): FlowEvent {
  return { kind, createdAt: '2026-12-01T00:00:00Z', seq: 1, status: 'running', ...rest };
}
const started = sample('attempt.started', {
  attempt: { id: 'dev1', node: 'dev', role: 'dev' },
  execution,
});
const main = {
  ...execution,
  promptBytes: 240,
  contextUse: { sourceCount: 2, sourceBytes: 145, memoryCount: 1, handoffCount: 1, savedBytes: 66 },
};
const tool = {
  kind: 'review' as const,
  tokens: 22,
  tokenSplit: { input: 17, cachedInput: 7, output: 5 },
  promptBytes: 114,
};
const sent = sample('context.sent', { execution: { ...main, toolCalls: [tool] } });

test('미전송 단계는 호출 수에서 빼고, 재생할 때 해당 시점의 전달 기록만 합산한다', () => {
  const before = executionMetrics([started]);
  assert.equal(before.usage.attempts, 1);
  assert.equal(before.totals.calls, 0);
  assert.equal(before.totals.tokens, undefined);
  const sending = executionMetrics([started, sent]);
  assert.deepEqual(sending.totals, {
    calls: 2,
    known: 1,
    tokens: 22,
    tools: 1,
    input: undefined,
    output: undefined,
    cached: undefined,
    bytes: 354,
  });
  const final = executionMetrics([
    started,
    sent,
    sample('usage.updated', {
      activity: { node: 'dev', state: '누적 사용량', names: [], tokens: 60 },
    }),
    sample('attempt.finished', {
      finish: 'dev1',
      execution: {
        ...main,
        toolCalls: [tool],
        tokens: 100,
        tokenSplit: { input: 79, cachedInput: 16, output: 21 },
      },
    }),
    sample('usage.updated', {
      activity: { node: 'dev', state: '누적 사용량', names: [], tokens: 999 },
    }),
    sample('round.closed', { createdAt: '2026-12-01T00:00:42Z' }),
  ]);
  assert.deepEqual(final.totals, {
    calls: 2,
    known: 2,
    tokens: 122,
    tools: 1,
    input: 96,
    output: 26,
    cached: 23,
    bytes: 354,
  });
  assert.equal(final.usage.elapsed, 42000);
  assert.equal(final.rows[0].detail?.contextUse?.memoryCount, 1);
  assert.equal(usageTotals([final.rows[0]]).tools, 1);
});

test('입력 중 캐시는 별도 합산하지 않고 이전 기록에서 없는 값과 실제 0을 구별한다', () => {
  const metrics = executionMetrics([
    started,
    sample('attempt.finished', {
      finish: 'dev1',
      execution: { ...execution, tokens: 0, tokenSplit: { input: 0, output: 0, cachedInput: 0 } },
    }),
    sample('attempt.started', { attempt: { id: 'qa2', node: 'qa', role: 'qa' } }),
    sample('attempt.finished', {
      finish: 'qa2',
      execution: { ...execution, node: 'qa', tokens: 31, tokenSplit: { input: 16, output: 15 } },
    }),
  ]);
  assert.equal(usageTotals([metrics.rows[0]]).cached, 0);
  assert.equal(metrics.totals.cached, undefined);
  assert.equal(metrics.totals.input, 16);
  assert.equal(metrics.totals.output, 15);
  assert.equal(metrics.totals.tokens, 31);
  assert.equal(metrics.totals.bytes, undefined);
});

test('보조 호출 후 본 요청을 전송하지 못해도 보조 호출만 집계한다', () => {
  const early = sample('tool.observed', { execution: { ...execution, toolCalls: [tool] } });
  const failed = sample('attempt.finished', {
    finish: 'dev1',
    execution: { ...execution, toolCalls: [tool] },
  });
  const metrics = executionMetrics([started, early, failed]);
  assert.equal(metrics.totals.calls, 1);
  assert.equal(metrics.totals.input, 17);
  assert.equal(metrics.totals.tokens, 22);
  assert.equal(metrics.totals.bytes, 114);
});

test('누적 사용량이 낮아지거나 입력·출력 합계가 일치하지 않으면 잘못된 세부 값은 버린다', () => {
  const higher = sample('usage.updated', {
    activity: { node: 'dev', state: '누적 사용량', names: [], tokens: 27 },
  });
  const mismatch = sample('attempt.finished', {
    finish: 'dev1',
    execution: { ...execution, tokens: 27, tokenSplit: { input: 15, output: 5 } },
  });
  const lower = sample('usage.updated', {
    activity: { node: 'dev', state: '누적 사용량', names: [], tokens: 19 },
  });
  const metrics = executionMetrics([started, higher, lower, mismatch]);
  assert.equal(metrics.totals.input, undefined);
  assert.equal(metrics.totals.output, undefined);
  assert.equal(metrics.totals.tokens, 27);
});
