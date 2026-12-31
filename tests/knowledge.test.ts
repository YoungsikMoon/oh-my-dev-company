import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { join } from 'node:path';
import {
  mkdtempDisposableSync,
  mkdirSync,
  realpathSync,
  writeFileSync,
  renameSync,
  utimesSync,
  statSync,
} from 'node:fs';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../apps/server/store.ts';
import { inspectProjectChecks } from '../apps/server/checkEnvironment.ts';
import { assertVitestGrant } from '../apps/server/verifiedVitest.ts';
import { advisoryMemory } from '../apps/server/knowledge.ts';
import { selectSources } from '../apps/server/sourceSelection.ts';

function fixture(t: TestContext) {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'omdc-knowledge-'));
  const file = join(temp.path, 'test.sqlite');
  const root = join(realpathSync.native(temp.path), 'project');
  mkdirSync(root);
  const store = new Store(file, false);
  const db = new DatabaseSync(file);
  t.after(() => {
    db.close();
    store.close();
    temp.remove();
  });
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.org', ...args], {
      cwd: root,
      windowsHide: true,
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
        GIT_CONFIG_NOSYSTEM: '1',
      },
    });
  git('init', '-q', '--template=', '--initial-branch=sample');
  const write = (path: string, text: string) => writeFileSync(join(root, path), text);
  mkdirSync(join(root, 'src'));
  write(
    'src/main.ts',
    "import {calculateTotals} from './rules';\nexport const run=()=>calculateTotals();",
  );
  write('src/rules.ts', 'export function calculateTotals(){return 17;} // private literal');
  write('src/main.test.ts', "import {run} from './main';\nrun();");
  write('src/unsafe.ts', "const password = 'private fixture value';");
  write('unapproved.ts', 'export const outside=4;');
  const commit = () => {
    git('add', '--', '.');
    git('commit', '-qm', 'sample');
  };
  commit();
  const { projectId } = store.configure(randomUUID(), 'create', undefined, {
    name: '임시 지식',
    path: root,
    description: '',
    icon: 'folder',
    color: '#4f46e5',
    presets: ['general'],
  });
  const project = () => store.projects().find((p) => p.id === projectId)!;
  const { domainId } = store.configure(randomUUID(), 'domains', projectId, {
    op: 'create',
    version: project().version,
    items: [{ name: '주문', share: true, presets: ['general'] }],
  });
  const boardId = project().boards.find((b) => b.domainId === domainId)!.id;
  const profile = store.ai(projectId).project;
  const policy = { ...profile, enabled: true, discoveryFolders: ['src'] };
  const configure = (project: typeof policy) =>
    db
      .prepare(
        'INSERT INTO ai_profiles VALUES(?,?) ON CONFLICT(projectId) DO UPDATE SET data=excluded.data',
      )
      .run(projectId, JSON.stringify({ project, members: {} }));
  configure(policy);
  const call = (body: object, key: string = randomUUID()) => store.knowledge(projectId, key, body);
  const read = () => call({ op: 'read' });
  const task = () => {
    const r = store.create(randomUUID(), {
      projectId,
      boardId,
      title: '주문',
      instruction: '주문 정산',
      mode: 'analysis',
    });
    let count = 0;
    while (store.tick()) assert(++count < 150);
    return r;
  };
  return {
    projectId,
    db,
    store,
    call,
    read,
    task,
    write,
    root,
    policy,
    configure,
    project,
    domainId,
    commit,
  };
}

test('검사 환경은 실행하지 않고 도구만 알려주며 승인과 패키지 정의, 커밋을 함께 대조한다', async (t) => {
  const f = fixture(t);
  const read = () => inspectProjectChecks(f.store, f.projectId, {});
  const script = (test: string, hooks = {}) =>
    f.write(
      'src/package.json',
      JSON.stringify({
        packageManager: 'pnpm@9.0.0',
        dependencies: { react: '1', prettier: '1', eslint: '1' },
        scripts: { test, lint: 'private-linter', build: 'private-build', ...hooks },
      }),
    );
  script('vitest run');
  f.write('src/tsconfig.json', '{}');
  f.write('src/AGENTS.md', 'private-guidance');
  f.commit();
  const view = read();
  assert.equal(view.git, true);
  assert.equal(view.runtimes.node, process.versions.node);
  const pkg = view.packages.find((item) => item.path === 'src')!;
  for (const name of ['pnpm', 'TypeScript', 'React', 'ESLint', 'Prettier', 'AGENTS.md'])
    assert.ok(pkg.tools.includes(name), name);
  assert.ok(pkg.checks.some((entry) => entry.name === 'build' && entry.state === 'unsupported'));
  assert.ok(pkg.checks.some((entry) => entry.name === 'Vitest' && entry.state !== 'available'));
  assert.doesNotMatch(JSON.stringify(view), /private-|test@example/);
  assert.throws(() => inspectProjectChecks(f.store, f.projectId, { path: '../other' }));
  const grant = pkg.fullVitest!;
  assert.ok(grant);
  const save = (fullVitest: unknown, localChecks = true) => {
    const { version, project, members } = f.store.ai(f.projectId);
    return f.store.changeAi(
      { scan: () => assert.fail(), connect: async () => assert.fail() },
      f.projectId,
      randomUUID(),
      'save',
      {
        version,
        members,
        project: { ...project, localChecks, fullVitest },
      },
    );
  };
  await assert.rejects(save(grant, false));
  await assert.rejects(save({ ...grant, pkg: '../src' }));
  await assert.rejects(save({ ...grant, command: 'anything' }));
  await save(grant);
  assert.deepEqual(f.store.ai(f.projectId).project.fullVitest, grant);
  assertVitestGrant(f.root, grant);
  for (const modified of ['vitest run && echo private', 'vitest run --watch', 'node custom.mjs']) {
    script(modified);
    assert.equal(read().packages.find((row) => row.path === 'src')?.fullVitest, undefined);
    assert.throws(() => assertVitestGrant(f.root, grant));
    await assert.rejects(save(grant));
  }
  script('vitest run', { pretest: 'custom command' });
  assert.throws(() => assertVitestGrant(f.root, grant));
  script('vitest run');
  f.write('src/main.test.ts', 'export const test = true;');
  f.commit();
  assert.throws(() => assertVitestGrant(f.root, grant));
  await save(undefined, false);
  assert.equal(f.store.ai(f.projectId).project.fullVitest, undefined);
});

test('개발 환경은 허용된 패키지의 고정된 도구 이름만 보관하고 설정이 바뀌면 숨긴다', (t) => {
  const f = fixture(t);
  mkdirSync(join(f.root, 'src/api'));
  mkdirSync(join(f.root, 'src/core'));
  f.write(
    'src/package.json',
    JSON.stringify({
      dependencies: { react: '1', 'unknown-private': '2' },
      scripts: { build: 'arbitrary-private-command', test: 'private-test' },
    }),
  );
  f.write('src/package-lock.json', '{}');
  f.write('src/tsconfig.json', '{}');
  f.write(
    'src/api/pyproject.toml',
    '[tool.pytest.ini_options]\n[project]\ndependencies=["fastapi"]',
  );
  f.write('src/core/Cargo.toml', '[package]\nname="hidden-project"\n[dependencies]\naxum="0.7"');
  f.write('Cargo.toml', '[workspace]');
  f.commit();
  f.write('src/api/Cargo.toml', '[workspace]');
  const v = f.call({ op: 'refresh', revision: 0 });
  assert.deepEqual(
    v.structure?.packages.map((p) => p.path),
    ['src', 'src/api', 'src/core'],
  );
  for (const [idx, names] of [
    ['React', 'npm', 'TypeScript', 'build', 'test'],
    ['Python', 'pytest', 'FastAPI'],
    ['Rust', 'Axum'],
  ].entries())
    for (const name of names) assert(v.structure?.packages[idx].tools.includes(name), name);
  assert(!JSON.stringify(v).includes('workspace'));
  const snapshot = String(
    f.db.prepare('SELECT snapshot FROM project_knowledge WHERE projectId=?').get(f.projectId)
      ?.snapshot,
  );
  assert.doesNotMatch(snapshot, /private|hidden-project|arbitrary/);
  f.write('src/package.json', '{}');
  const stale = f.read();
  assert(stale.stale && !stale.structure);
  const newer = f.call({ op: 'refresh', revision: v.revision });
  assert(!newer.structure?.packages[0].tools.includes('React'));
  f.configure({ ...f.policy, discoveryFolders: ['src/core'] });
  assert(!f.read().structure);
  const small = f.call({ op: 'refresh', revision: newer.revision });
  assert.deepEqual(
    small.structure?.packages.map((p) => p.path),
    ['src/core'],
  );
});

test('프로젝트 색인 · 허용된 Git 파일의 심볼·호출·테스트만 보존, 같은 시각의 파일 수정과 이름 변경 감지', (t) => {
  const f = fixture(t);
  const initial = f.call({ op: 'refresh', revision: 0 });
  assert.equal(initial.scanned, 3);
  assert.equal(initial.reused, 0);
  assert(initial.truncated);
  assert.deepEqual(initial.files.find((file) => file.path === 'src/main.ts')?.imports, [
    'src/rules.ts',
  ]);
  assert(initial.files.some((file) => file.test));
  assert(!JSON.stringify(initial).includes('unsafe'));
  const stored = String(
    f.db.prepare('SELECT snapshot FROM project_knowledge WHERE projectId=?').get(f.projectId)
      ?.snapshot,
  );
  assert(!/private literal|private fixture|return 17|unapproved/.test(stored));
  const current = f.call({ op: 'refresh', revision: 1 });
  assert.equal(current.reused, 3);
  assert.equal(current.scanned, 0);
  const path = join(f.root, 'src/rules.ts');
  const stat = statSync(path);
  f.write('src/rules.ts', 'export function calculatePrices(){return 19;} // private literal');
  utimesSync(path, stat.atime, stat.mtime);
  assert(f.read().stale);
  assert.deepEqual(f.read().files, []);
  const { preview } = selectSources(
    f.root,
    f.store.ai(f.projectId),
    'calculatePrices',
    '수정',
    [],
    [],
    { db: f.db, projectId: f.projectId },
  );
  assert.equal(preview?.files[0].reason, '선언 심볼 일치');
  assert(preview?.files.some((file) => file.path === 'src/main.ts'));
  assert(preview?.files.some((file) => file.path === 'src/main.test.ts'));
  const fresh = f.read();
  assert.equal(fresh.scanned, 1);
  assert.equal(fresh.reused, 2);
  assert(fresh.files.some((file) => file.symbols.includes('calculatePrices')));
  renameSync(path, join(f.root, 'src/new.ts'));
  f.commit();
  const moved = f.call({ op: 'refresh', revision: fresh.revision });
  assert.notEqual(moved.commit, initial.commit);
  assert(!JSON.stringify(moved).includes('rules.ts'));
  f.configure({ ...f.policy, enabled: false });
  assert(f.read().stale);
  assert.deepEqual(f.read().files, []);
  assert.throws(() => f.call({ op: 'refresh', revision: moved.revision }), /소스/);
  assert.deepEqual(f.call({ op: 'reset', revision: moved.revision }).files, []);
});
test('색인 피참조 파일의 민감도 변경에 맞추어 참조 후보를 다시 구성하고 권한 철회 시 폐기한다', async (t) => {
  const f = fixture(t);
  const indexed = f.call({ op: 'refresh', revision: 0 });
  const links = (m: typeof indexed) => m.files.find((file) => file.path === 'src/main.ts')?.imports;
  assert.deepEqual(links(indexed), ['src/rules.ts']);
  f.write('src/rules.ts', "const password='private fixture value';");
  const hidden = f.call({ op: 'refresh', revision: indexed.revision });
  assert.deepEqual(links(hidden), []);
  assert(!JSON.stringify(hidden).includes('rules.ts'));
  f.write('src/rules.ts', 'export function calculateTotals(){return 0;}');
  const restored = f.call({ op: 'refresh', revision: hidden.revision });
  assert.deepEqual(links(restored), ['src/rules.ts']);
  assert.deepEqual(restored.files.find((file) => file.path === 'src/rules.ts')?.usedBy, [
    'src/main.ts',
  ]);
  const ai = f.store.ai(f.projectId);
  await f.store.changeAi(
    {} as Parameters<Store['changeAi']>[0],
    f.projectId,
    randomUUID(),
    'save',
    {
      version: ai.version,
      members: {},
      project: { ...ai.project, enabled: false, discoveryFolders: [] },
    },
  );
  const revoked = f.read();
  assert.equal(revoked.revision, restored.revision + 1);
  assert.deepEqual(revoked.files, []);
  assert.equal(
    f.db.prepare('SELECT snapshot FROM project_knowledge WHERE projectId=?').get(f.projectId)
      ?.snapshot,
    null,
  );
});
const base = {
  op: 'save',
  revision: 0,
  shareAI: false,
  shareAgent: false,
  text: '주문 정산의 합계는 취소 건을 제외한다.',
};
test('공유와 저장 · 기본 비공개, 동시 변경과 다른 프로젝트 연결, 민감 자료·외부 권한 승격 차단', (t) => {
  const f = fixture(t);
  const { postId } = f.task();
  const notes = () => advisoryMemory(f.db, f.projectId, postId, '주문 정산', ['src/main.ts']);
  for (const text of [
    'token=example1234',
    'person@example.com',
    '010-0000-0000',
    'C:\\Users\\private.txt',
    'const foo = 5;',
    '주문 ../private/file.ts 참고',
    '주문 src/hidden.ts 참고',
    '주문 hidden.ts를 확인',
  ])
    assert.throws(() => f.call({ ...base, text }), /개인정보/);
  assert.throws(() => f.call({ ...base, domainId: 'not-ours' }));
  assert.throws(() => f.call({ ...base, sourcePostId: postId, shareAI: true }), /검증/);
  assert.throws(() => f.call({ ...base, postId, shareAgent: true }), /외부/);
  const key = randomUUID();
  const first = f.call(base, key);
  assert.deepEqual(notes(), []);
  assert.deepEqual(f.call(base, key), first);
  assert.throws(() => f.call({ ...base, shareAI: true }, key), /바뀌/);
  assert.throws(() => f.call(base), /바뀌/);
  const id = first.memories[0].id;
  const prior = f.project().version;
  f.call({ ...base, id, revision: 1, domainId: f.domainId, shareAI: true });
  assert.equal(f.project().version, prior + 1);
  assert.equal(notes()[0].scope, 'domain');
  assert.deepEqual(advisoryMemory(f.db, 'p-demo', postId, '주문', ['src/main.ts']), []);
  assert.deepEqual(advisoryMemory(f.db, f.projectId, postId, '다른 주제', ['src/main.ts']), []);
  assert.deepEqual(advisoryMemory(f.db, f.projectId, postId, '주문', []), []);
  const other = f.task().postId;
  f.call({ ...base, id, revision: 2, shareAI: true, postId: other });
  assert.deepEqual(notes(), []);
  assert.equal(advisoryMemory(f.db, f.projectId, other, '주문', ['src/main.ts']).length, 1);
  f.call({ op: 'delete', id, revision: 3 });
  assert.deepEqual(f.read().memories, []);
  assert.deepEqual(f.call(base, key).memories, []);
});
test('저장 이관 · 보고 보완 후 오래된 근거 제외, 업무 삭제 시 연결된 요약만 정리', async (t) => {
  const f = fixture(t);
  const { postId, runId } = f.task();
  f.call({ ...base, shareAgent: true });
  const view = f.call({ ...base, revision: 1, sourcePostId: postId });
  assert.equal(view.memories.length, 2);
  assert.equal(view.history.find((h) => h.postId === postId)?.verified, false);
  assert.equal(view.memories.find((m) => m.sourcePostId === postId)?.stale, false);
  f.store.comment('reply', postId, '근거 변화');
  assert(f.read().memories.find((m) => m.sourcePostId === postId)?.stale);
  const post = f.store.detail(postId);
  assert.equal(runId, post.runId);
  await f.store.deletePost('delete-post', postId, {
    expectedVersion: post.version,
    expectedRound: post.round,
    confirmNumber: post.number,
    expectedLastCommentId: post.comments.at(-1)!.id,
  });
  assert.equal(f.read().memories.length, 1);
  assert(f.read().memories[0].shareAgent);
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(), []);
});
test('만료된 기억을 양쪽 공유에서 제외하고 재확인·삭제 이력에는 본문을 남기지 않는다', (t) => {
  const f = fixture(t),
    post = f.task().postId;
  const { id } = f.call({ ...base, shareAI: true, shareAgent: true }).memories[0];
  const notes = () => advisoryMemory(f.db, f.projectId, post, '주문 정산', ['src/rules.ts']);
  assert.equal(notes().length, 1);
  const expired = new Date(Date.now() - 91 * 86400000).toISOString();
  f.db.prepare('UPDATE project_memory SET updatedAt=? WHERE id=?').run(expired, id);
  assert.equal(notes().length, 0);
  assert(f.read().memories[0].expired);
  assert.throws(() => f.call({ ...base, id, revision: 1, shareAI: true }), /재확인/);
  const hidden = f.call({ ...base, id, revision: 1 });
  assert(hidden.memories[0].expired);
  const next = f.call({ ...base, id, revision: 2, shareAI: true, renew: true });
  assert(!next.memories[0].stale);
  assert.equal(notes().length, 1);
  const end = f.call({ op: 'delete', revision: 3, id });
  assert.deepEqual(
    end.changes?.map((c) => c.action),
    ['deleted', 'renewed', 'hidden', 'added'],
  );
  assert(!JSON.stringify(end.changes).includes('주문'));
});

test('상충하는 지식의 공유를 중지하고 동일 범위의 중복만 명시적으로 병합한다', (t) => {
  const f = fixture(t),
    post = f.task().postId;
  const notes = () => advisoryMemory(f.db, f.projectId, post, '주문 정산', ['src/rules.ts']);
  const a = f.call({ ...base, shareAgent: true, shareAI: true }).memories[0];
  const x = f.call({ ...base, revision: 1, text: '주문 정산의 합계는 취소 건을 포함한다.' });
  assert(x.memories.every((n) => n.conflictIds?.length === 1 && !n.shareAI && !n.shareAgent));
  assert.deepEqual(notes(), []);
  const b = x.memories.find((n) => n.id !== a.id)!;
  assert.throws(() => f.call({ ...base, id: a.id, revision: 2, shareAI: true }), /상충/);
  assert.throws(() => f.call({ ...base, id: a.id, revision: 2, mergeId: b.id }), /병합/);
  const y = f.call({
    ...base,
    id: b.id,
    revision: 2,
    text: '주문 정산의 합계는 취소 건을 제외한다!',
  });
  assert(y.memories.every((n) => n.similarIds?.length === 1));
  assert.throws(
    () => f.call({ ...base, id: a.id, revision: 3, mergeId: b.id, domainId: f.domainId }),
    /병합/,
  );
  const z = f.call({ ...base, id: a.id, revision: 3, mergeId: b.id, shareAI: true });
  assert.deepEqual(
    z.memories.map((m) => m.id),
    [a.id],
  );
  assert.equal(notes().length, 1);
  assert.equal(z.changes?.[0].action, 'merged');
});

test('동시 쓰기 실패는 지식, 재시도 키와 업무 승인 버전을 함께 롤백한다', (t) => {
  const f = fixture(t);
  const prior = f.project().version;
  f.db.exec(
    "CREATE TRIGGER force_error BEFORE INSERT ON knowledge_requests BEGIN SELECT RAISE(ABORT,'failure'); END;",
  );
  assert.throws(() => f.call({ ...base, shareAI: true }));
  assert.equal(f.read().revision, 0);
  assert.equal(f.project().version, prior);
  assert.deepEqual(f.read().memories, []);
});
