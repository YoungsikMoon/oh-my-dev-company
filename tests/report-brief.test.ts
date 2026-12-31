import test from 'node:test';
import assert from 'node:assert/strict';
import type { Submission } from '../apps/server/autoTeam.ts';
import { compareTiming } from '../apps/server/developmentChecks.ts';
import { readExplanation, reportBrief, reportLines } from '../apps/server/reportBrief.ts';
import { inRunLanguage } from '../apps/server/responseLanguage.ts';

const scope = { noFiles: false, omitted: false, qaManifest: 0 };
const findings: Submission = {
  status: 'done',
  summary: 'All tests passed.',
  role: 'dev',
  references: ['a.ts:1 · 1234567890'],
};

test('모델의 성공 주장과 검사 이름보다 실제 실패를 우선하며 잘못된 요약을 버린다', () => {
  const review = {
    ...findings,
    brief: readExplanation({
      conclusion: 'All tests passed.',
      changes: ['Not confirmed'],
      solution: 'Fixed',
      next: 'Ship now',
    }),
  };
  const dev = {
    passed: true,
    checks: ['통과 · 실패 사례', '실패 · All tests passed.', '미검증 · unknown'],
    timings: new Map(),
  };
  for (const language of ['ko', 'en'])
    inRunLanguage(language, () => {
      const brief = reportBrief(findings, review, dev, scope);
      assert.equal(brief.review, 'failed');
      assert.equal(brief.approval, 'none');
      assert.deepEqual(
        brief.checks.map((item) => item.status),
        ['passed', 'failed', 'unverified'],
      );
      assert.match(brief.conclusion, language === 'ko' ? /검사에서 문제/ : /check failed/);
      assert.doesNotMatch(reportLines(brief).join('\n'), /All tests passed|Ship now|Fixed/);
      assert.equal(reportBrief(findings, findings, dev, scope).review, 'skipped');
    });
  assert.equal(readExplanation('bad'), undefined);
  const brief = readExplanation({
    conclusion: 'password=fixture',
    risks: [false, 45, 'a'.repeat(241), 'retry', 'retry'],
    unverified: 'not a list',
    next: 'retry',
    references: ['fabricated'],
  })!;
  assert.deepEqual(brief.risks, ['retry']);
  assert.equal(brief.conclusion, '');
  assert.equal(brief.next, '');
  assert.deepEqual(brief.unverified, []);
  assert.ok(!('references' in brief));
});

test('성능 비교에는 동일한 조건의 안정적인 측정값만 기록한다', () => {
  const original = Array(9).fill(30);
  const good = compareTiming(original, Array(9).fill(15), 20);
  const noisy = compareTiming(original, [10, 10, 10, 10, 10, 28, 28, 28, 28], 20);
  const dev = {
    passed: true,
    checks: ['통과 · fixture'],
    timings: new Map([
      ['sum', { ...good, runsPerBatch: 4 }],
      ['noisy', { ...noisy, runsPerBatch: 8 }],
    ]),
  };
  const brief = reportBrief(findings, { ...findings }, dev, scope);
  assert.deepEqual(brief.performance, [
    { criterion: 'sum', beforeMs: 30, afterMs: 15, improvementPercent: 50, runsPerBatch: 4 },
  ]);
});

test('분석 답변 본문과 검토 결과를 보존하고 검사 기록이 없으면 통과 건수를 만들지 않는다', () => {
  const answer = { ...findings, summary: '설명과 실제 결과물' };
  const review = { ...answer, brief: readExplanation({ conclusion: '핵심 요약' }) };
  const brief = reportBrief(answer, review, undefined, scope);
  assert.equal(brief.conclusion, '핵심 요약');
  assert.equal(brief.deliverable, answer.summary);
  assert.equal(brief.approval, 'none');
  assert.deepEqual(brief.checks, []);
  assert.match(brief.unverified.join(' '), /실행해 확인하지 않았습니다/);
  const fallback = reportBrief(answer, { ...answer }, undefined, scope);
  assert.equal(fallback.conclusion, answer.summary);
  assert.equal(fallback.deliverable, undefined);
});
