// Opt in explicitly. Up to six paid Codex turns, only synthetic data, no remote.
// npm.cmd run qa -- scripts/verify-team.mjs --live-codex
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { checkCodex, runCodex } from '../apps/server/codex.ts';
import { Store } from '../apps/server/store.ts';
import { goalInstruction } from '../packages/contracts/goal.ts';

const qa = process.env.OMDC_QA_DIR;
if (!qa || process.argv[2] !== '--live-codex')
  throw new Error('실제 Codex 검증은 qa 실행기로 --live-codex를 명시해야 합니다.');
const project = realpathSync.native(process.cwd());
assert.equal(dirname(qa), fileURLToPath(new URL('../.runtime', import.meta.url)));
assert.match(basename(qa), /^qa-[a-zA-Z0-9]{6}$/);
assert.equal(project, join(qa, 'project'));
assert.deepEqual(readdirSync(project), []);
const git = (...args) =>
  execFileSync('git', args, {
    cwd: project,
    windowsHide: true,
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
    },
  }).trim();

const files = ['price.js', 'label.js'];
writeFileSync('price.js', 'export const due = amount => amount;\n');
writeFileSync('label.js', 'export const priceLabel = amount => String(amount);\n');
git('init', '-q', '--template=', '--initial-branch=trial');
git('add', '--', ...files);
git('-c', 'user.name=Test', '-c', 'user.email=test@example.org', 'commit', '-qm', '검증 기준');
const original = git('rev-parse', 'HEAD');
const store = new Store(join(qa, 'verify.sqlite'), false);
try {
  const { projectId } = store.configure(randomUUID(), 'create', undefined, {
    name: '가격 계산 검증',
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
      {
        name: '요구사항',
        description: '업무 접수와 최종 보고',
        roles: ['lead'],
        presets: ['general'],
      },
      {
        name: '요금 계산',
        description: '서버의 price.js 개발',
        roles: ['dev'],
        presets: ['development'],
      },
      {
        name: '화면 표시',
        description: '화면의 label.js 개발',
        roles: ['front'],
        presets: ['development'],
      },
      {
        name: '품질 검증',
        description: '통합 검사와 독립 검토',
        roles: ['qa'],
        presets: ['analysis'],
      },
    ].map((item) => ({ ...item, share: true })),
  });
  const boardId = current().boards.find((b) => b.domainId === domainId).id;
  const providers = { connect: checkCodex };
  const { connection } = await store.changeAi(providers, '', randomUUID(), 'connect', {
    version: store.globalAi().version,
  });
  if (!connection?.ready) throw new Error(connection?.message ?? 'Codex 연결 실패');
  const ai = store.ai(projectId);
  const turns = 6;
  const { version } = await store.changeAi(providers, projectId, randomUUID(), 'save', {
    version: ai.version,
    members: {},
    project: { ...ai.project, sources: files, enabled: true, turnBudget: turns },
  });
  const contract = process.argv[3] === '--with-contract';
  const task = {
    projectId,
    boardId,
    title: '청구 금액과 원화 표시 개선',
    instruction:
      '서버 price.js의 due(amount)는 음수만 0으로 바꾸세요. 화면 label.js의 priceLabel(amount)는 금액 뒤에 공백 없이 원을 붙이세요. 두 모듈은 서로 참조하지 않고 각 전문 담당자가 독립적으로 병렬 개발한 뒤 통합 검사와 독립 QA를 거쳐 보고해 주세요.',
    criteria:
      '입력은 유한한 숫자입니다. due(-2)는 0, due(7)은 7, priceLabel(8)은 "8원"입니다. 모듈마다 기존 실패와 개선 후 성공을 재현하는 검사식을 작성하세요.' +
      (contract
        ? ' 화면 담당자는 서버와 화면을 연결하는 검사식 두 개도 제출하세요. load("label.js").priceLabel(load("price.js").due(-2))==="0원" 과 같은 식으로 7은 "7원"도 확인하세요.'
        : ''),
    restrictions: '함수명과 모듈 구성을 유지하세요. 원본 반영과 외부 푸시 금지.',
    mode: 'development',
    live: { auto: true, turns, version, projectVersion: current().version },
  };
  function goalRound() {
    const { postId } = store.create(randomUUID(), {
      projectId,
      boardId,
      title: task.title,
      instruction: '모의 접수 · 다음 회차에서 가격 규칙 검증',
      mode: 'analysis',
    });
    let ticks = 0;
    while (store.tick()) assert.ok(++ticks < 200);
    const initial = store.detail(postId);
    store.goal(randomUUID(), postId, {
      action: 'start',
      runId: initial.runId,
      expectedVersion: initial.version,
      objective: task.title,
      criteria: [
        'price.js에서 due(-2)는 0이고 due(7)은 7이다.',
        'label.js에서 priceLabel(8)은 "8원"이다.',
        ...(contract
          ? ['(@contract-v1) due(-2)와 due(7)의 결과를 priceLabel에 넘기면 각각 "0원", "7원"이다.']
          : []),
      ],
      budget: 1,
    });
    const post = store.detail(postId);
    return store.followUp(randomUUID(), postId, {
      expectedVersion: post.version,
      expectedRound: post.round,
      reportId: post.comments.at(-1).id,
      instruction: goalInstruction(post.goal) + '\n' + task.instruction,
      mode: task.mode,
      workflow: 'development',
      live: task.live,
      criteria: task.criteria,
      restrictions: task.restrictions,
    });
  }
  const withGoal = contract || process.argv[3] === '--with-goal';
  const { postId, runId } = withGoal ? goalRound() : store.create(randomUUID(), task);
  const deadline = Date.now() + 480000;
  let seen = 0;
  while (true) {
    const run = store.run(runId);
    for (const event of run.events.slice(seen)) {
      for (const node of event.add ?? [])
        console.log(node.id, node.role, node.route?.domainName ?? '');
      if (event.finish) {
        const { model, effort, tokens, elapsedMs } = event.execution;
        console.log(event.execution.node, model, effort, tokens, elapsedMs);
      }
    }
    seen = run.events.length;
    if (!['running', 'queued'].includes(run.status)) {
      const report = run.events.at(-1)?.report;
      assert.equal(run.status, 'succeeded', report?.summary ?? run.status);
      const routes = new Set(
        run.events.flatMap((e) => (e.add ?? []).map((n) => n.route?.domainId)).filter(Boolean),
      );
      const delivery = store.delivery(runId);
      console.log(
        JSON.stringify({
          domains: routes.size,
          turns: run.events.filter((e) => e.finish).length,
          commit: delivery.commit,
          checks: delivery.checks,
          applied: delivery.applied,
        }),
      );
      assert.ok(routes.size >= 3);
      assert.equal(store.list({ projectId }).total, 1);
      assert.equal(store.detail(postId).boardId, boardId);
      assert.equal(
        store.detail(postId).comments.filter((c) => c.kind === 'report' && c.runId === runId)
          .length,
        1,
      );
      if (withGoal) {
        const post = store.detail(postId);
        assert.equal(post.completedAt, null);
        assert.equal(post.approvalPending, true);
        assert.equal(post.goal.id, report.goalReview?.id);
        const verdicts = report.goalReview.checks.map((c) => c.verdict);
        console.log('QA', verdicts);
        assert.deepEqual(verdicts, Array(contract ? 3 : 2).fill('verified'));
        if (contract) assert(delivery.checks.some((s) => s.startsWith('통과 · 두 모듈 연결')));
        assert.ok(report.goalReview.checks.every((check) => check.source));
      }
      assert.equal(delivery.applied, false);
      assert.ok(files.every((file) => delivery.diff.includes(file)));
      assert.equal(git('rev-parse', 'HEAD'), original);
      assert.equal(git('status', '--porcelain'), '');
      break;
    }
    assert.ok(Date.now() < deadline, '검증 실행 제한 시간을 넘었습니다.');
    store.live.poll(runCodex, () => {});
    await wait(500);
  }
} finally {
  await store.live.stop();
  store.close();
}
