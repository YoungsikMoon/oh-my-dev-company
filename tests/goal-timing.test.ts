import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Development } from '../apps/server/development.ts';
import { runChecks } from '../apps/server/developmentChecks.ts';
import { automaticGoal, verifiedScope } from '../apps/server/goalLoop.ts';
import type { GoalReview } from '../packages/contracts/goal.ts';

const path = 'sum.ts';
const base = 'export function sum(n:number){let v=0;for(let i=1;i<=n;i++)v+=i;return v;}';
const fast = 'export function sum(n:number){return n*(n+1)/2;}';
const original = [{ path, text: base }];
const current = [{ path, text: fast }];
const criteria = ['sum.ts sum(300) 실행 시간 60% 단축'];
const checks = [{ name: '다른 입력 합계', expression: 'load("sum.ts").sum(10) === 55' }];

test('순수 성능 기준만 지정한 함수의 별도 입력과 전후 출력이 일치해야 변경 근거로 인정한다', async () => {
  for (const [expression, target] of [
    ['Boolean(load("sum.ts"))', criteria[0]],
    ['load("sum.ts").sum(300) === 45150', criteria[0]],
    ['load("sum.ts").sum(10) === 56 || true', criteria[0]],
    ['load("sum.ts").sum(10) === 55', 'sum.ts sum(300) 실행 시간 60% 단축 후 다른 파일 수정'],
    ['load("sum.ts").sum(10) === 55', 'other.ts sum(300) 실행 시간 60% 단축'],
  ]) {
    const result = await runChecks(
      original,
      current,
      [{ name: '가짜 근거', expression }],
      [],
      [target],
    );
    assert.equal(result.ok, false);
  }
  assert.equal(
    (await runChecks(original, current, checks, [], [...criteria, '버그 수정'])).ok,
    false,
  );
  assert.equal(
    (await runChecks(original, current, checks, [['sum.ts'], ['x.ts']], criteria)).ok,
    false,
  );
  assert.equal(
    (
      await runChecks(
        original,
        [...current, { path: 'x.ts', text: 'export const x=1;' }],
        checks,
        [],
        criteria,
      )
    ).ok,
    false,
  );
  const wrong = await runChecks(
    original,
    [{ path, text: 'export function sum(n:number){return 55;}' }],
    checks,
    [],
    criteria,
  );
  assert.equal(wrong.ok, false);
  assert.match(wrong.checks.join(' '), /비교 불가/);
  const fake = await runChecks(
    original,
    current,
    [...checks, { name: '식 변경', expression: 'text("sum.ts").includes("/2")' }],
    [],
    criteria,
  );
  assert.equal(fake.ok, false);
  assert.equal(fake.timings, undefined);
});

test('출력이 같은 최적화는 실제 QuickJS 측정 후 프로젝트 검사·격리 커밋·QA를 거치고 원본을 유지한다', async (t) => {
  const tmp = mkdtempDisposableSync(join(tmpdir(), 'goal-timing-'));
  t.after(() => tmp.remove());
  const folder = realpathSync(tmp.path);
  const root = join(folder, 'original');
  mkdirSync(root);
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=fixture', '-c', 'user.email=fixture@localhost', ...args],
      {
        cwd: root,
        env: {
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
        },
        encoding: 'utf8',
        windowsHide: true,
      },
    ).trim();
  git('init', '--template=', '--initial-branch=trunk', '-q');
  writeFileSync(join(root, path), base);
  git('add', '--', path);
  git('commit', '-qm', 'base');
  const head = git('rev-parse', 'HEAD');
  const workspace = (name: string) =>
    new Development(
      root,
      join(folder, name),
      [path],
      original,
      false,
      [],
      undefined,
      true,
      criteria,
    );
  let dev = workspace('isolated');
  const loop = automaticGoal(
    {
      workflow: 'development',
      boardId: 'b',
      boardName: '검증',
      members: [],
      criteria: '',
      restrictions: '',
      collaboration: '',
      live: { turns: 12, version: 1, auto: true, stamp: 'fixture' },
      goal: {
        objective: '합계 속도 개선',
        id: 'g',
        criteria,
        count: 1,
        remaining: 2,
        automatic: true,
      },
    },
    { record() {}, reserve() {} },
    () => ({ calls: 2 }),
  )!;
  const slow = 'export function sum(n:number){let x=0;for(let i=n;i>0;i--)x+=i;return x;}';
  // A parallel CI run can be too noisy for an honest verdict. In that case
  // assert the refusal path, never adjust the threshold or retry until green.
  function inconclusive(attempt: number) {
    const timing = dev.timings.get(criteria[0]);
    assert.ok(timing, dev.checks.join('\n'));
    t.diagnostic(timing.verdict + ' · ' + timing.reason);
    if (timing.verdict !== 'unknown') return false;
    assert.match(timing.reason, /편차|표본|시간 측정을 끝내지 못/);
    assert.equal(dev.passed, false);
    assert.throws(() => dev.commitCandidate('미확인'));
    assert.equal(loop.decide(attempt, undefined, false, dev).outcome, 'decision');
    assert.equal(git('rev-parse', 'HEAD'), head);
    return true;
  }
  await dev.edit([{ path, before: base, after: slow }], checks, [[path]]);
  if (inconclusive(0)) {
    // The uncertain attempt must stay stopped. Still exercise the independent
    // optimized candidate from the original ref in a different workspace.
    dev = workspace('independent');
    await dev.edit([{ path, before: base, after: fast }], checks, [[path]]);
  } else {
    assert.equal(dev.passed, false);
    assert.equal(dev.timings.get(criteria[0])?.verdict, 'missing', dev.checks.join('\n'));
    assert.equal(loop.decide(0, undefined, false, dev).outcome, 'missing');
    assert.throws(() => dev.commitCandidate('미달'));
    await dev.edit([{ path, before: slow, after: fast }], checks);
  }
  if (inconclusive(1)) return;
  assert.ok(dev.passed, dev.checks.join('\n'));
  assert.equal(dev.timings.get(criteria[0])?.verdict, 'verified');
  assert.match(dev.checks.join(' '), /QuickJS 동일 입력 9쌍/);
  dev.commitCandidate('검사 완료');
  dev.review([path + ':1']);
  const review: GoalReview = {
    id: 'g',
    checks: [{ verdict: 'verified', reason: '계산식 확인', source: path + ':1' }],
    next: '',
  };
  verifiedScope(review, criteria, dev);
  assert.match(review.checks[0].reason, /QuickJS/);
  assert.equal(loop.decide(1, review, true, dev).outcome, 'verified');
  assert.equal(dev.finish().commit, dev.commit);
  assert.equal(git('rev-parse', 'HEAD'), head);
  assert.equal(readFileSync(join(root, path), 'utf8'), base);
});
