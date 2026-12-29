// Same task tree for both engines. No access to user projects, no remote or application DB.
// npm.cmd run qa -- scripts/compare-work.mjs --live-codex baseline|current pair|parallel
// One invocation is limited to six or seven model requests.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, realpathSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { root } from './native-tools.mjs';

const qa = process.env.OMDC_QA_DIR;

const baseline = process.argv[3] === 'baseline';
const parallel = process.argv[4] === 'parallel';
assert(
  process.argv[2] === '--live-codex' &&
    (baseline || process.argv[3] === 'current') &&
    (parallel || process.argv[4] === 'pair') &&
    process.argv.length === 5,
);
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

// The public v0.8.0 tree, not the caller's working copy or any parent history.
const sourceRef = 'c8d0c188e28e73131a591023ffa57ddb3df6153d';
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
let original = git('rev-parse', 'HEAD');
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
const baseDir = join(qa, 'baseline');
if (baseline) {
  mkdirSync(baseDir);
  const archive08 = join(root, '.runtime', 'releases', 'OMDC-0.8.0-windows-x64.zip');
  assert.equal(
    createHash('sha256').update(readFileSync(archive08)).digest('hex'),
    '0d8b496cb5722033740ff7e9f41574a752d597d686b64a783f937710bc5ef52b',
  );
  const helperDir = join(baseDir, '.runtime', 'rust-local', 'target', 'release');
  mkdirSync(helperDir, { recursive: true });
  writeFileSync(
    join(helperDir, 'omdc-check.exe'),
    execFileSync('tar', ['-xOf', archive08, 'OMDC-0.8.0-windows-x64/omdc-check.exe'], {
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024,
    }),
    { flag: 'wx' },
  );
  execFileSync('tar', ['-xf', '-'], { cwd: baseDir, input: archive, windowsHide: true });
  // Only the reviewed binary allowlist differs from release 0.8.0. Never copy
  // model logic, settings, test tokens, login state or user data into this tree.
  const builds = 'apps/server/codexBuilds.ts';
  const reviewed = readFileSync(join(root, builds), 'utf8');
  const entry =
    "  {\n    cli: '0.180.0-alpha.5.1',\n    sha256: 'fec77e622ad6f7f56da64dfc0cfc52adc0b5e2d86fe05c70460c2ec1c3d2c330',\n  },\n";
  assert(reviewed.includes(entry));
  const before = readFileSync(join(baseDir, builds), 'utf8');
  assert.equal(reviewed.replace(entry, ''), before);
  writeFileSync(join(baseDir, builds), reviewed);
}
const entry = (file) =>
  pathToFileURL(join(baseline ? baseDir : root, 'apps/server', file + '.ts')).href;
const { Store } = await import(entry('store'));
// Use the same reviewed Store launcher for both. A temporary archive under
// a Git checkout cannot own a login home, and no credentials are copied.
const { launchCodex } = await import('../apps/server/codex-process.ts');
const { createCodexClient } = await import(entry('codex'));
const { runCodex, checkCodex } = createCodexClient(launchCodex);
const store = new Store(database, false);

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

  const providers = { connect: checkCodex };
  const { connection } = await store.changeAi(providers, '', randomUUID(), 'connect', {
    version: store.globalAi().version,
  });
  if (!connection?.ready) throw new Error(connection?.message ?? 'Codex 연결 실패');
  const ai = store.ai(projectId);
  const sources = [
    ...(parallel ? files : files.slice(0, 1)),
    'apps/web/src/graphLayout.ts',
    'apps/web/src/resultData.ts',
  ];
  const turns = parallel ? 7 : 3;
  const { version } = await store.changeAi(providers, projectId, randomUUID(), 'save', {
    version: ai.version,
    members: {},
    project: { ...ai.project, sources, enabled: true, turnBudget: turns },
  });
  let total = 0;
  const work = async (title, instruction, criteria) => {
    const metrics = [];
    const runner = async (input) => {
      assert(metrics.length < turns && total < (parallel ? 7 : 6));
      const item = {
        model: input.model,
        effort: input.effort,
        bytes: Buffer.byteLength(input.prompt),
      };
      metrics.push(item);
      total++;
      console.log('Call', total, item);
      return runCodex({
        ...input,
        onEvent(e) {
          if (e.kind === 'usage') Object.assign(item, { tokens: e.tokens, ...e.split });
          input.onEvent(e);
        },
      });
    };
    const started = Date.now();
    const { postId, runId } = store.create(randomUUID(), {
      projectId,
      boardId,
      title,
      instruction,
      criteria,
      restrictions:
        '기존 함수명과 모듈 구성 유지. 명시한 파일만 변경하고 graphLayout.ts와 resultData.ts는 읽기 전용입니다. 원본 반영과 외부 푸시 금지.',
      mode: 'development',
      live: { auto: true, turns, version, projectVersion: current().version },
    });
    while (true) {
      const run = store.run(runId);
      if (!['queued', 'running'].includes(run.status)) {
        const nodes = run.events.flatMap((e) => e.add ?? []);
        const domains = new Set(nodes.map((n) => n.route?.domainId).filter(Boolean)).size;
        console.log(
          'Metrics',
          JSON.stringify({
            baseline,
            title,
            total,
            ms: Date.now() - started,
            status: run.status,
            domains,
            metrics,
            roles: nodes.map((n) => n.role),
            context: run.events
              .filter((e) => e.finish && e.execution?.contextUse)
              .map((e) => e.execution.contextUse),
          }),
        );
        assert.equal(git('rev-parse', 'HEAD'), original);
        assert.equal(git('status', '--porcelain'), '');
        assert.equal(run.status, 'succeeded', run.events.at(-1)?.report?.summary ?? run.status);
        const delivery = store.delivery(runId);
        console.log(
          'Evidence',
          JSON.stringify({
            commit: delivery.commit,
            checks: delivery.checks,
            applied: delivery.applied,
          }),
        );
        assert.equal(delivery.applied, false);
        assert(nodes.some((n) => n.role === 'qa'));
        assert.equal(
          store.detail(postId).comments.filter((c) => c.kind === 'report' && c.runId === runId)
            .length,
          1,
        );
        assert.ok((parallel ? files : files.slice(0, 1)).every((f) => delivery.diff.includes(f)));
        assert(
          !delivery.diff.includes('graphLayout.ts') && !delivery.diff.includes('resultData.ts'),
        );
        return postId;
      }
      assert(Date.now() - started < 720000);
      store.live.poll(runner, () => {});
      await wait(500);
    }
  };
  const action =
    'apps/web/src/executionLog.ts의 executionLog 반환값에 sentCount를 추가하세요. 같은 노드의 context.sent 이벤트만 세고 기존 sentAt과 calls를 유지하세요.';
  const test =
    '같은 노드 2건과 다른 노드 1건 전송 시 선택한 노드 sentCount는 2이고 빈 이벤트는 0입니다. 이벤트는 activity.node,createdAt,kind를 지정하세요.';
  if (parallel) {
    await work(
      '업무 전송과 목표별 남은 회차',
      '두 독립 모듈을 프런트엔드와 백엔드에 분리해 병렬로 개발하세요. ' +
        action +
        ' packages/contracts/goal.ts에는 goalRemaining의 기존 계산을 이용하는 hasGoalBudget(goal: Goal, round:number) 함수를 새로 export하고 잔여 횟수가 양수인 경우에만 true를 반환하세요. 각자 인수 검사를 포함하세요.',
      test +
        ' baseRound=1, budget=2, round=2에서 autoUsed 생략 시 true, autoUsed=1이면 false여야 합니다.',
    );
  } else {
    const first = await work(
      '업무 흐름의 노드별 전송 횟수',
      action + ' 담당자 한 명과 독립 QA가 필요합니다.',
      test,
    );
    // Simulate a later regression in the sandbox only. Never apply the AI patch.
    const filename = join(project, files[0]);
    const raw = readFileSync(filename, 'utf8');
    const changed = raw.replace(
      'if (activity?.node !== node) continue;',
      'if (!activity) continue;',
    );
    assert.notEqual(raw, changed);
    writeFileSync(filename, changed);
    git('add', '--', files[0]);
    git(
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.org',
      'commit',
      '-qm',
      'Controlled regression',
    );
    original = git('rev-parse', 'HEAD');
    if (!baseline) {
      const view = store.knowledge(projectId, randomUUID(), { op: 'read' });
      assert.equal(view.history.find((h) => h.postId === first)?.verified, false);
      // An unapproved change must stay private. Independently confirm the
      // regression criterion as an owner note for the same domain.
      const local = store.knowledge(projectId, randomUUID(), {
        op: 'save',
        revision: view.revision,
        sourcePostId: first,
        shareAI: false,
        shareAgent: false,
        text: '원본 반영 전 검토 중인 첫 작업의 변경안은 후속 업무에서 사실로 간주하지 않는다.',
      });
      store.knowledge(projectId, randomUUID(), {
        op: 'save',
        revision: local.revision,
        domainId,
        shareAI: true,
        shareAgent: false,
        text: '업무 흐름의 전송 검사는 같은 노드와 다른 노드가 섞인 입력과 빈 목록을 함께 확인한다.',
      });
    }
    await work(
      '업무 흐름의 전송 시각 오류',
      'apps/web/src/executionLog.ts에 다른 노드의 전송 시각이 섞이는 오류가 있습니다. executionLog에서 현재 노드의 활동만 처리하고 기존 반환 구조는 유지하세요. 한 명이 수정하고 QA가 검토하세요.',
      '선택한 노드의 context.sent 전송 뒤 다른 노드의 전송이 있어도 선택 노드의 sentAt은 첫 시각입니다. 이벤트의 activity.node와 createdAt,kind를 지정하고 빈 목록도 검사하세요.',
    );
  }
} finally {
  await store.live.stop();
  store.close();
}
