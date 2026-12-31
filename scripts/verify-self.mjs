// Opt in explicitly. One local source snapshot. Three or at most seven live Codex calls. No remote changes.
// npm.cmd run qa -- scripts/verify-self.mjs --live-codex
// --live-codex --acceptance uses the v1.3.0 snapshot and an independent QA turn.
// --live-codex --repair simulates the first rejection and runs the repair with three real calls.
// --rehearse [--screen] uses only the offline provider for both phases.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdirSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { checkCodex, runCodex } from '../apps/server/codex.ts';
import { Store } from '../apps/server/store.ts';
import { root } from './native-tools.mjs';

const qa = process.env.OMDC_QA_DIR;
const simulated = process.argv[2] === '--rehearse';
const liveRepair = process.argv[2] === '--live-codex' && process.argv[3] === '--repair';
const acceptance = process.argv[2] === '--live-codex' && process.argv[3] === '--acceptance';
const inject = simulated || liveRepair;
if (
  !qa ||
  !(simulated || process.argv[2] === '--live-codex') ||
  process.argv.length > 4 ||
  (process.argv[3] &&
    !acceptance &&
    !liveRepair &&
    process.argv[3] !== (simulated ? '--screen' : '--multi'))
)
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

// Frozen OMDC source only, never the caller's working copy or its parent history.
const sourceRef = acceptance
  ? '3ecbf75ee76e57764485cfcfdb136f9736886013'
  : 'c50c7c0c4053797b4493ada9e7c434c2436e51b9';
const files = ['apps/web/src/executionLog.ts', 'packages/contracts/goal.ts'];
const archive = execFileSync('git', ['archive', '--format=tar', sourceRef], {
  cwd: root,
  windowsHide: true,
  maxBuffer: 30 * 1024 * 1024,
});
execFileSync('tar', ['-xf', '-'], { cwd: project, input: archive, windowsHide: true });
git('init', '-q', '--template=', '--initial-branch=trial');
git('add', '--all', '--', '.');
git(
  '-c',
  'user.name=Test',
  '-c',
  'user.email=test@example.org',
  'commit',
  '-qm',
  'OMDC fixed test tree',
);
const original = git('rev-parse', 'HEAD');
assert.equal(git('remote'), '');
for (const p of files)
  assert.equal(
    git('rev-parse', 'HEAD:' + p),
    execFileSync('git', ['rev-parse', sourceRef + ':' + p], {
      cwd: root,
      windowsHide: true,
      encoding: 'utf8',
    }).trim(),
  );
console.log('Fixture', sourceRef, original, git('ls-files').split('\n').length);
const database = join(qa, 'verify.sqlite');
const store = new Store(database, false);
let replay;
try {
  const { projectId } = store.configure(randomUUID(), 'create', undefined, {
    name: 'OMDC 검증',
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
        name: '목표 관리',
        description: 'packages/contracts/goal.ts 목표 규칙',
        roles: ['dev'],
        presets: ['development'],
      },
      {
        name: '업무 흐름',
        description: 'apps/web/src/executionLog.ts 화면 모델',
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
  const fixture = inject ? (await import('./verify-self-repair.mjs')).rehearsal() : undefined;
  let attempt = 0;
  // Use scripted initial failures only. Require the intended schema before any live repair call.
  const runner = async (request) => {
    const n = ++attempt;
    if (simulated && process.argv[3] === '--screen') {
      const result = await fixture.runner(request);
      // Synthetic counters for the offline report and flow detail, never billable usage.
      const [input, cachedInput, output] = [
        [2150, 0, 342],
        [1924, 1024, 458],
        [2345, 1024, 270],
        [1480, 0, 168],
        [2497, 1536, 581],
        [2451, 1024, 310],
      ][n - 1];
      const tokens = input + output;
      request.onEvent({ kind: 'usage', tokens, split: { input, cachedInput, output } });
      return { ...result, tokens };
    }
    if (!liveRepair) return (simulated ? fixture.runner : runCodex)(request);
    if (n <= 3) {
      const result = await fixture.runner({ ...request, model: 'offline' });
      return { ...result, model: request.model };
    }
    const field = ['change', 'edits', 'checks'][n - 4];
    assert(field && field in request.schema.properties);
    return runCodex(request);
  };
  console.log(
    liveRepair
      ? '최초 3회 모의 반려 · 이후 재계획, 개발 및 독립 QA만 실제 Codex'
      : simulated
        ? '격리 Git · 모의 Codex 회귀 검사'
        : '격리 Git · 실제 Codex 검증',
  );
  const providers = { connect: simulated ? fixture.connect : checkCodex };
  const { connection } = await store.changeAi(providers, '', randomUUID(), 'connect', {
    version: store.globalAi().version,
  });
  if (!connection?.ready) throw new Error(connection?.message ?? 'Codex 연결 실패');
  const ai = store.ai(projectId);
  const complex = process.argv[3] === '--multi';
  const turns = complex ? 7 : inject || acceptance ? 6 : 3;
  const { version } = await store.changeAi(providers, projectId, randomUUID(), 'save', {
    version: ai.version,
    members: {},
    project: {
      ...ai.project,
      sources: complex ? files : files.slice(0, 1),
      enabled: true,
      turnBudget: turns,
    },
  });
  const task = complex
    ? {
        projectId,
        boardId,
        title: '업무 전송 내역과 목표 한도 계산',
        instruction:
          '두 파일을 서로 다른 전문 담당자에게 배정하고 병렬 개발해 주세요. 프런트엔드는 apps/web/src/executionLog.ts의 executionLog 반환 객체에 sentCount를 추가해 같은 노드의 context.sent만 세고 sentAt과 calls를 유지하세요. 백엔드는 packages/contracts/goal.ts에서 Goal에 선택적인 autoUsed 숫자를 추가하고 goalRemaining이 자동 보완을 사용한 만큼도 차감하도록 고치세요. 두 모듈은 독립적입니다. 각각 변경 전 실패하고 변경 후 통과할 인수 검사를 포함하세요.',
        goal: {
          objective: '표시할 전송 횟수와 실제 남은 보완 예산을 정확히 계산한다',
          criteria: [
            'executionLog는 같은 노드 전송 2건과 다른 노드 전송 1건 중 2건만 세고 빈 목록은 0을 반환한다.',
            'goalRemaining은 자동 보완 횟수도 차감하고 생략한 경우 기존 결과를 유지하며 한도를 초과해도 0 미만이 되지 않는다.',
          ],
          budget: 1,
          automatic: true,
        },
        criteria:
          '기존 공개 함수 유지. 이벤트는 activity.node, createdAt, kind를 지정해 검사하고 목표는 baseRound, budget, autoUsed 및 현재 회차로 검사하세요.',
        restrictions: '기존 계약을 유지하고 다른 파일 추가, 원본 반영과 외부 푸시는 금지합니다.',
        mode: 'development',
        live: { auto: true, turns, version, projectVersion: current().version },
      }
    : {
        projectId,
        boardId,
        title: '업무 흐름의 노드별 전송 횟수',
        instruction:
          'apps/web/src/executionLog.ts에서 같은 노드에 여러 번 context.sent가 오면 마지막 전송 시각만 남습니다. UI가 전송 횟수를 표시할 수 있게 executionLog가 반환하는 객체에 sentCount 필드를 추가해 주세요. 다른 노드와 다른 이벤트는 제외하고 기존 sentAt과 calls는 그대로 두세요. 담당자 한 명과 QA만 필요합니다.',
        criteria:
          '같은 노드 2회, 다른 노드 1회 전달하면 선택 노드의 sentCount는 2이고, 빈 목록은 0입니다. 각 전송 이벤트에 activity.node, createdAt, kind를 지정해 검사하세요.',
        restrictions: '함수명과 모듈 구성을 유지하세요. 원본 반영과 외부 푸시 금지.',
        mode: 'development',
        live: { auto: true, turns, version, projectVersion: current().version },
      };
  if (acceptance) {
    task.title = '도구 조회 이력의 중복 표시 확인';
    task.instruction =
      'OMDC 업무 흐름에서 같은 도구 호출의 완료 통지가 반복될 때 중복으로 표시될 수 있는지 executionLog 원본을 검토하세요. 성립하면 가장 작게 수정하고 검증하세요. 프런트엔드 한 명과 독립 QA가 필요합니다.';
    task.criteria =
      'tool.observed에서 동일 노드, 동일 이름, 동일한 비어 있지 않은 activity.callRef의 호출 중→호출 완료→호출 완료를 한 건으로 표시하세요. 다른 callRef의 재시도는 별개입니다. callRef 없는 기존 이벤트, 타 노드 제외, context.sent의 sentAt을 유지하세요. 실제 함수 실행으로 검사하세요.';
    task.restrictions = '[qa-first] 기존 공개 함수와 반환 구조 유지. 외부 전송과 원본 반영 금지.';
  }
  if (inject)
    task.goal = {
      objective: '노드별 전송 횟수를 정확히 표시한다',
      criteria: ['다른 노드를 제외한 context.sent 두 건을 세고 빈 목록은 0으로 표시한다.'],
      automatic: true,
      budget: 1,
    };
  const started = Date.now();
  const { postId, runId } = store.create(randomUUID(), task);
  const deadline = started + 720000;
  let seen = 0;
  while (true) {
    const run = store.run(runId);
    for (const event of run.events.slice(seen)) {
      for (const node of event.add ?? [])
        console.log(node.id, node.role, node.route?.domainName ?? '');
      if (event.goalStep)
        console.log(
          'Checkpoint',
          event.goalStep.node,
          event.goalStep.outcome,
          event.goalStep.calls,
        );
      if (event.finish && event.execution) {
        const { model, effort, tokens, elapsedMs } = event.execution;
        console.log(
          event.execution.node,
          liveRepair && ['L', 'D', 'Q'].includes(event.execution.node) ? 'offline' : model,
          effort,
          tokens,
          elapsedMs,
          event.execution.tokenSplit,
        );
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
      assert.ok(routes.size >= (complex ? 3 : 1));
      console.log('Elapsed ms', Date.now() - started);
      const calls = run.events.filter((e) => e.finish && e.execution);
      assert(calls.length <= turns);
      assert.equal(store.list({ projectId }).total, 1);
      assert.equal(store.detail(postId).boardId, boardId);
      assert.equal(
        store.detail(postId).comments.filter((c) => c.kind === 'report' && c.runId === runId)
          .length,
        1,
      );
      if (complex || inject) {
        const post = store.detail(postId);
        assert.equal(post.completedAt, null);
        assert.equal(post.approvalPending, true);
        assert.equal(post.goal.id, report.goalReview?.id);
        const verdicts = report.goalReview.checks.map((c) => c.verdict);
        console.log('QA', verdicts);
        assert.deepEqual(verdicts, inject ? ['verified'] : ['verified', 'verified']);
        if (inject) {
          assert.equal(calls.length, 6);
          assert.equal(post.goal.autoUsed, 1);
          assert.deepEqual(
            post.goal.attempts.map((s) => s.outcome),
            ['missing', 'repair', 'verified'],
          );
        }
        assert.ok(report.goalReview.checks.every((check) => check.source));
      }
      if (acceptance) {
        assert.ok(calls.some((e) => e.execution.node === 'A0'));
        assert.ok(calls.some((e) => /^Q/.test(e.execution.node)));
        assert.ok(delivery.checks.some((c) => c.includes('독립 QA')));
        const candidate = join(qa, 'development-' + runId);
        const show = (cwd, ref) =>
          execFileSync('git', ['show', ref + ':' + files[0]], {
            cwd,
            encoding: 'utf8',
            windowsHide: true,
          });
        const { runChecks } = await import('../apps/server/developmentChecks.ts');
        const cases = [
          {
            name: '중복 완료',
            expression: `load("apps/web/src/executionLog.ts").executionLog(["호출 중","호출 완료","호출 완료"].map((state,i)=>({kind:"tool.observed",createdAt:"t"+i,activity:{node:"Q",names:["tool"],state,callRef:"1.1"}})),"Q").calls.length===1`,
          },
          {
            name: '다른 참조',
            expression: `load("apps/web/src/executionLog.ts").executionLog(["1.1","1.2"].map(callRef=>({kind:"tool.observed",activity:{node:"Q",names:["tool"],state:"호출 완료",callRef}})),"Q").calls.length===2`,
          },
          {
            name: '기존 재시도',
            expression: `load("apps/web/src/executionLog.ts").executionLog(["호출 중","호출 실패","호출 중","호출 완료"].map(state=>({kind:"tool.observed",activity:{node:"Q",names:["tool"],state}})),"Q").calls.map(c=>c.state).join(",")==="호출 실패,호출 완료"`,
          },
        ];
        const checked = await runChecks(
          [{ path: files[0], text: show(project, original) }],
          [{ path: files[0], text: show(candidate, delivery.commit) }],
          cases,
        );
        console.log('Independent candidate check', checked);
        assert.ok(checked.ok);
        assert.equal(store.detail(postId).approvalPending, true);
      }
      assert.equal(delivery.applied, false);
      assert.ok(
        (complex ? files : files.slice(0, 1)).every((file) => delivery.diff.includes(file)),
      );
      assert.equal(git('rev-parse', 'HEAD'), original);
      assert.equal(git('status', '--porcelain'), '');
      if (simulated && process.argv[3] === '--screen') replay = postId;
      break;
    }
    assert.ok(Date.now() < deadline, '검증 실행 제한 시간을 넘었습니다.');
    store.live.poll(runner, () => {});
    await wait(500);
  }
} finally {
  await store.live.stop();
  store.close();
}

if (replay) {
  const { verifyReplay } = await import('./goal-replay.mjs');
  await verifyReplay(database, replay, qa);
}
