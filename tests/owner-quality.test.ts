import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  qualityStats,
  personKey,
  type QualityRound,
  type StaffSample,
} from '../apps/web/src/qualityModel.ts';

const dev: StaffSample = {
  node: 'D',
  role: 'dev',
  worker: 'dev2',
  employee: 'a',
  name: 'A',
  board: 'c2',
  domain: 'd2',
  rework: 0,
  verdict: 'passed',
  sent: 1,
  tokens: null,
  model: 'sample',
  tools: [],
};
const qa = {
  ...dev,
  employee: 'b',
  role: 'qa',
  worker: null,
  node: 'Q',
  name: 'B',
  tokens: 100,
  board: 'c1',
  domain: 'd1',
};
const item: QualityRound = {
  runId: 'r',
  post: 'post',
  number: 1,
  project: 'p',
  board: 'c1',
  domain: 'd1',
  round: 1,
  status: 'succeeded',
  origin: 'live',
  complete: 0,
  remote: 'incomplete',
  ciPassed: 0,
  ciFailed: 0,
  review: 'passed',
  pending: 0,
  passed: 2,
  failed: 0,
  unverified: 1,
  elapsed: 5000,
  wait: 300,
  staff: [
    { ...qa, node: 'A0' },
    { ...dev, tools: [0, null] },
    { ...qa, verdict: 'changes_requested' },
    { ...dev, node: 'D2', rework: 1 },
    { ...qa, node: 'Q2' },
  ],
};
test('업무 수와 실행 회차, 첫 QA와 재검사, 보조 호출과 미확인 사용량을 구분한다', () => {
  const second = {
    ...item,
    round: 2,
    runId: 's',
    staff: [dev, qa],
    elapsed: 1000,
    wait: null,
    complete: 1,
    ciPassed: 1,
  };
  const stats = qualityStats([
    second,
    item,
    { ...item, origin: 'simulation' },
    { ...item, origin: 'external' },
  ]);
  assert.deepEqual(
    [stats.external, stats.simulation, stats.assigned, stats.completed, stats.rows.length],
    [1, 1, 1, 1, 2],
  );
  assert.deepEqual([stats.accepted, stats.first, stats.rejected, stats.rework], [1, 2, 1, 1]);
  assert.deepEqual([stats.passed, stats.unverified, stats.ciPassed, stats.ciFailed], [4, 2, 1, 0]);
  assert.deepEqual(
    [stats.wait, stats.elapsed, stats.known, stats.calls, stats.tokens],
    [300, 3000, 5, 9, 400],
  );
  const filtered = qualityStats([second], {
    domain: 'd2',
    board: 'c2',
    person: personKey(item, dev),
  });
  assert.equal(filtered.tokens, undefined);
  assert.equal(filtered.calls, 1);
  assert.equal(filtered.accepted, 1);
  assert.equal(qualityStats([second], { person: personKey(item, dev), board: 'c1' }).assigned, 0);
});
test('평가 전에 중지되거나 승인을 기다리는 회차는 첫 QA 분모와 완료 건수에서 제외한다', () => {
  const stats = qualityStats([
    {
      ...item,
      staff: [
        { ...qa, node: 'A0' },
        { ...qa, verdict: 'failed' },
      ],
      review: null,
      elapsed: null,
      wait: -1,
      status: 'cancelled',
    },
  ]);
  assert.deepEqual(
    [stats.first, stats.completed, stats.elapsed, stats.wait],
    [0, 0, undefined, undefined],
  );
});
