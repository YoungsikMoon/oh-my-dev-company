// npm.cmd run qa -- scripts/field-connection.mjs
// Add --stop-after-qa to simulate a provider limit after four replies and reopen the DB.
// Up to seven offline replies. Real scheduling, SQLite, isolated Git, QuickJS and QA validation.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Store } from '../apps/server/store.ts';
import { root } from './native-tools.mjs';
import { rehearsal } from './verify-self-repair.mjs';

const qa = process.env.OMDC_QA_DIR;
const project = realpathSync.native(process.cwd());
assert(qa && dirname(qa) === join(root, '.runtime') && /[\\/]qa-[a-zA-Z0-9]{6}$/.test(qa));
assert.equal(project, join(qa, 'project'));
assert.deepEqual(readdirSync(project), []);
// Pin just the two source blobs included in the public RC, even on a shallow clone.
const calc = 'packages/contracts/goal.ts',
  view = 'apps/web/src/goalView.ts';
const files = [calc, view];
const blobs = {
  [calc]: '283e55f2ba3d2583468ca752555d2d89517b8737',
  [view]: '7df2864effc740e1c0fad315ca80bb4f950a8332',
};
const options = {
  windowsHide: true,
  encoding: 'utf8',
  env: {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
    GIT_NO_LAZY_FETCH: '1',
    GIT_ALLOW_PROTOCOL: 'file',
  },
};
const git = (...args) => execFileSync('git', args, { ...options, cwd: project }).trim();
for (const path of files) {
  const source = execFileSync('git', ['cat-file', 'blob', blobs[path]], {
    ...options,
    cwd: root,
  });
  mkdirSync(join(project, dirname(path)), { recursive: true });
  writeFileSync(join(project, path), source, { flag: 'wx' });
}
git('init', '-q', '--template=', '--initial-branch=trial');
git('add', '--', ...files);
git(
  '-c',
  'user.name=Test',
  '-c',
  'user.email=test@example.org',
  'commit',
  '-qm',
  '두 모듈의 기준본',
);
const original = git('rev-parse', 'HEAD');
assert.equal(git('remote'), '');
for (const path of files) assert.equal(git('rev-parse', 'HEAD:' + path), blobs[path]);

const input = '{"baseRound":1,"budget":5,"autoUsed":1}';
const remaining = (round) => 'load("' + calc + '").remainingAfterNext(' + input + ',' + round + ')';
const label = (n) => 'load("' + view + '").remainingText(' + n + ')';
const examples = [
  { name: '잔여 표시 연결', expression: label(remaining(2)) + '==="잔여 2회"' },
  { name: '한도 표시 연결', expression: label(remaining(4)) + '==="한도 도달"' },
];
const start = 'export function goalRemaining(goal: Goal, round: number) {';
const end = 'export function draftGoal(';
const draft = 'return goalRemaining(goal, round) - 1;';
const fixed = 'return Math.max(0, goalRemaining(goal, round) - 1);';
const render = "return n > 0 ? '잔여 ' + n + '회' : '한도 도달';";
const reason = '이미 소진한 목표에서 한 번 더 차감하면 음수가 됩니다.';
const stopAfterQA = process.argv[2] === '--stop-after-qa';
assert.equal(process.argv.length, stopAfterQA ? 3 : 2);
let blocked = 0;
let handedOff = false;
const turns = 7;
const workers = new Set();
const both = Promise.withResolvers();
let calls = 0;
const reviewed = [];
const runner = async ({ prompt, model, effort, schema, onEvent }) => {
  assert.equal(model, 'offline');
  if (stopAfterQA && calls === 4) {
    blocked++;
    handedOff = 'change' in schema.properties && prompt.includes(reason);
    throw new Error('실험 실행기에서 다섯 번째 호출 차단');
  }
  assert(++calls <= turns);
  const context = JSON.parse(prompt.split('\n').find((line) => line.startsWith('{')));
  const fields = schema.properties;
  const reply = (summary, data) => {
    const result = {
      status: 'done',
      role: '',
      citations: [],
      summary,
      ...('questionTo' in fields && { questionTo: '' }),
      ...('memoryProposal' in fields && { memoryProposal: '' }),
      ...data,
    };
    assert.deepEqual(Object.keys(result).toSorted(), schema.required.toSorted());
    return { model, effort, text: JSON.stringify(result) };
  };
  const cite = (path, quote) => {
    const rows = prompt
      .split('\n자료 ' + path + '\n')[1]
      ?.split('\n자료 ')[0]
      .split('\n');
    const row = rows?.find((line) => line.split(' | ')[1]?.trim() === quote);
    assert(row, '누락된 인용 자료 ' + path);
    return { path, line: Number(row.split(' | ')[0]), quote };
  };
  onEvent({ kind: 'thread', id: 'fixed-' + calls });
  onEvent({ kind: 'turn', id: 'reply-' + calls });
  if ('assignments' in fields) {
    const channel = (domain) => context.channels.find((c) => c.domain === domain).ref;
    return reply('추가 지시 후 남은 횟수를 화면 표시 함수에 넘깁니다.', {
      role: 'dev',
      qaChannel: channel('검증'),
      integrationChannel: channel('검증'),
      deliveryChannel: '',
      ciChannel: '',
      assignments: [
        {
          role: 'dev',
          channel: channel('계산'),
          task: '남은 횟수 차감과 하한 처리',
          files: [calc],
          readFiles: [],
          after: [],
        },
        {
          role: 'front',
          channel: channel('화면'),
          task: '잔여 안내와 한도 표시 연결',
          files: [view],
          readFiles: [],
          after: [],
        },
      ],
    });
  }
  if ('change' in fields) {
    assert.equal(calls, 5);
    assert(prompt.includes(reason));
    return reply('음수가 발생하지 않도록 하한을 적용합니다.', {
      role: 'dev',
      files: [calc],
      cause: reason,
      change: '추가 차감 결과와 0 중 큰 값으로 제한',
      verification: '이미 잔여 횟수가 없는 경우와 기존 연결 예시를 재검사',
    });
  }
  if ('edits' in fields) {
    const other = context.role === 'dev' ? view : calc;
    assert(!prompt.includes('\n자료 ' + other + '\n'));
    if (reviewed.length) {
      assert.equal(context.role, 'dev');
      assert(prompt.includes('차감 결과와 0'));
      return reply('소진된 목표를 0으로 유지합니다.', {
        citations: [cite(calc, draft)],
        edits: [{ path: calc, before: draft, after: fixed }],
        tests: [{ name: '이미 소진한 한도', expression: remaining(5) + '===0' }],
      });
    }
    // Neither initial edit can return until both roles have entered the provider.
    workers.add(context.role);
    if (workers.size === 2) both.resolve();
    const timer = setTimeout(() => both.reject(new Error('두 담당자의 동시 실행 대기 초과')), 5000);
    try {
      await both.promise;
    } finally {
      clearTimeout(timer);
    }
    if (context.role === 'dev')
      return reply('추가 지시 한 건을 차감합니다.', {
        citations: [cite(calc, start)],
        edits: [
          {
            path: calc,
            before: start,
            after:
              'export function remainingAfterNext(goal: Goal, round: number) {\n  ' +
              draft +
              '\n}\n\n' +
              start,
          },
        ],
        tests: [
          { name: '추가 지시 차감', expression: remaining(2) + '===2' },
          { name: '마지막 지시 차감', expression: remaining(4) + '===0' },
        ],
      });
    assert.equal(context.role, 'front');
    return reply('남은 횟수를 안내합니다.', {
      citations: [cite(view, end)],
      edits: [
        {
          path: view,
          before: end,
          after: 'export function remainingText(n: number) {\n  ' + render + '\n}\n\n' + end,
        },
      ],
      tests: [{ name: '음수도 한도 도달', expression: label(-1) + '==="한도 도달"' }, ...examples],
    });
  }
  assert('checks' in fields && context.role === 'qa');
  assert(context.candidateCommit);
  reviewed.push(context.candidateCommit);
  const retry = reviewed.length === 2;
  assert.deepEqual(context.ownerFiles, [[calc], [view]]);
  for (const { name, expression } of examples) {
    assert(context.tests.some((t) => t.expression === expression));
    assert(context.checks.includes('통과 · ' + name + ' (변경 전 실패)'));
  }
  assert(context.checks.some((c) => c.startsWith('통과 · 두 모듈 연결')));
  if (retry) assert(context.checks.includes('통과 · 이미 소진한 한도 (변경 전 실패)'));
  return reply(retry ? '두 표시와 소진 한도를 다시 확인했습니다.' : reason, {
    status: retry ? 'done' : 'needs_changes',
    citations: [cite(calc, retry ? fixed : draft), cite(view, render)],
    checks: [
      retry
        ? { verdict: 'verified', citation: 1, reason: '소진된 경우에도 영을 반환합니다.' }
        : { verdict: 'missing', citation: 0, reason },
      { verdict: 'verified', citation: 2, reason: '영 이하와 양수 문구를 구분합니다.' },
      { verdict: 'verified', citation: 2, reason: '두 중첩 호출의 기대값을 대조했습니다.' },
    ],
    next: retry ? '' : '소진된 경우의 하한을 보완하세요.',
  });
};

const database = join(qa, 'field.sqlite');
let store = new Store(database, false);
try {
  const { projectId } = store.configure(randomUUID(), 'create', undefined, {
    name: '목표 예산 검증',
    path: project,
    description: '',
    color: '#4f46e5',
    icon: 'folder',
    presets: ['general'],
  });
  const current = () => store.projects().find((p) => p.id === projectId);
  const { domainId } = store.configure(randomUUID(), 'domains', projectId, {
    op: 'create',
    version: current().version,
    items: [
      ['접수', 'lead', 'general'],
      ['계산', 'dev', 'development'],
      ['화면', 'front', 'development'],
      ['검증', 'qa', 'analysis'],
    ].map(([name, role, preset]) => ({
      name,
      description: name,
      roles: [role],
      presets: [preset],
      share: true,
    })),
  });
  const boardId = current().boards.find((b) => b.domainId === domainId).id;
  const providers = { connect: rehearsal().connect };
  const { connection } = await store.changeAi(providers, '', randomUUID(), 'connect', {
    version: store.globalAi().version,
  });
  assert(connection?.ready);
  const ai = store.ai(projectId);
  const { version } = await store.changeAi(providers, projectId, randomUUID(), 'save', {
    version: ai.version,
    members: {},
    project: { ...ai.project, sources: files, enabled: true, turnBudget: turns },
  });
  const { postId, runId } = store.create(randomUUID(), {
    projectId,
    boardId,
    title: '추가 지시 이후 남은 횟수',
    instruction:
      calc +
      '의 remainingAfterNext와 ' +
      view +
      '의 remainingText를 독립적으로 개발하고 연결해서 확인하세요.',
    criteria: '기존 함수를 유지합니다.',
    restrictions: '격리 작업본에서만 확인하세요.',
    mode: 'development',
    goal: {
      objective: '추가 지시 뒤 남은 횟수와 한도 도달 문구를 안내합니다.',
      criteria: [
        '남은 횟수에서 추가 지시를 한 번 차감한 뒤 최솟값은 0이다.',
        '양수면 잔여 횟수, 0 이하면 한도 도달로 표시한다.',
        '(@contract-v1) 계산 결과가 2와 0이면 각각 잔여 2회와 한도 도달로 표시한다.',
      ],
      automatic: true,
      budget: 1,
    },
    live: { auto: true, turns, version, projectVersion: current().version },
  });
  const deadline = Date.now() + 60000;
  while (['queued', 'running'].includes(store.run(runId).status)) {
    assert(Date.now() < deadline, '격리 검증 시간 초과');
    store.live.poll(runner, () => {});
    await delay(50);
  }
  const run = store.run(runId);
  const report = run.events.at(-1)?.report;
  assert.equal(run.status, stopAfterQA ? 'failed' : 'succeeded', report?.summary);
  const post = store.detail(postId);
  const delivery = stopAfterQA ? undefined : store.delivery(runId);
  const nodes = run.events.flatMap((e) => e.add ?? []);
  assert.equal(new Set(nodes.map((n) => n.route?.domainId).filter(Boolean)).size, 4);
  assert.deepEqual(nodes.find((n) => n.id === 'I').parents.toSorted(), ['D', 'W1']);
  if (stopAfterQA) {
    assert.equal(calls, 4);
    assert.equal(blocked, 1);
    assert(handedOff, '보완 계획을 요청할 때 이전 반려 사유가 누락됨');
    assert.equal(reviewed.length, 1);
    assert.equal(post.approvalPending, false);
    assert.match(report.summary, /검토 미완료/);
    assert.deepEqual(
      post.goal.attempts.map((s) => [s.node, s.outcome, s.calls]),
      [['Q', 'missing', 4]],
    );
    const first = post.goal.attempts[0];
    assert.equal(first.commit, reviewed[0]);
    assert.equal(first.review.checks[0].reason, reason);
    assert(first.checks.some((c) => c.startsWith('통과 · 두 모듈 연결')));
  } else {
    assert.equal(calls, 7);
    assert.equal(reviewed.length, 2);
    assert.equal(post.goal.autoUsed, 1);
    assert.deepEqual(
      post.goal.attempts.map((s) => [s.node, s.outcome, s.calls]),
      [
        ['Q', 'missing', 4],
        ['P2', 'repair', 5],
        ['Q2', 'verified', 7],
      ],
    );
    assert.deepEqual(reviewed, [post.goal.attempts[0].commit, delivery.commit]);
    assert.notEqual(reviewed[0], reviewed[1]);
    assert.equal(post.goal.attempts.at(-1).commit, delivery.commit);
    assert.deepEqual(
      report.goalReview.checks.map((c) => c.verdict),
      ['verified', 'verified', 'verified'],
    );
    assert.equal(delivery.applied, false);
    assert(delivery.diff.includes(fixed) && delivery.diff.includes(render));
    assert.equal(post.approvalPending, true);
  }
  assert.equal(post.comments.filter((c) => c.kind === 'report' && c.runId === runId).length, 1);
  assert.equal(post.boardId, boardId);
  assert.equal(post.completedAt, null);
  assert.equal(git('rev-parse', 'HEAD'), original);
  assert.equal(git('status', '--porcelain'), '');
  if (stopAfterQA) {
    await store.live.stop();
    store.close();
    store = new Store(database, false);
    let unexpected = 0;
    store.live.poll(
      async () => {
        unexpected++;
        throw new Error('완료된 실행이 재시작됨');
      },
      () => {},
    );
    await delay(100);
    const reopened = store.detail(postId);
    assert.equal(store.run(runId).status, 'failed');
    assert.equal(reopened.approvalPending, false);
    assert.equal(reopened.completedAt, null);
    assert.deepEqual(reopened.goal.attempts, post.goal.attempts);
    assert.deepEqual(reopened.comments, post.comments);
    assert.equal(unexpected, 0);
    assert.equal(git('rev-parse', 'HEAD'), original);
    assert.equal(git('status', '--porcelain'), '');
  }
  console.log(
    JSON.stringify({
      blobs,
      offlineReplies: calls,
      parallel: [...workers],
      attempts: post.goal.attempts.map(({ node, outcome, calls }) => ({ node, outcome, calls })),
      nodes: nodes.map((n) => n.id),
      status: run.status,
      blocked,
      checks: delivery?.checks ?? post.goal.attempts[0].checks,
      approvalPending: post.approvalPending,
      applied: delivery?.applied,
    }),
  );
} finally {
  await store.live.stop();
  store.close();
}
