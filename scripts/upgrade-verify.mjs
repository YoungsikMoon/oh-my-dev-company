// npm.cmd run qa -- scripts/upgrade-verify.mjs --public [--native]
// Omit --public only in the development repository with the local snapshots.
// Never inspect an installed office. Generate both databases and their contents
// from local, pinned source trees under the QA launcher's empty project.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { backupLegacy } from '../apps/server/backup.ts';
import { Store } from '../apps/server/store.ts';
import { dailyLimit } from '../apps/server/teamUsage.ts';
import { productVersion } from '../packages/contracts/product.ts';
import { root } from './native-tools.mjs';

const qa = process.env.OMDC_QA_DIR;
assert(qa && /^qa-[A-Za-z0-9]{6}$/.test(basename(qa)));
assert.equal(dirname(qa), join(root, '.runtime'));
const project = join(qa, 'project');
assert.equal(realpathSync.native(process.cwd()), project);
assert.deepEqual(readdirSync(project), []);
const previousRelease = { '1.3.0': '3ecbf75ee76e57764485cfcfdb136f9736886013' };
const sharedVersions = {
  '0.4.0-alpha.3': '431cc1c2db632d2a5f096e3f25ce99ef4a18da58',
  '0.5.0-alpha.1': 'a9b019b33ceb59565570dfe2ccf0b5454d0ea47b',
  '0.6.0-alpha.2': 'f1390de7ae56b1533e081203949b1477155db87d',
  '0.6.0-alpha.5': '4ce30448c2d7349e96d12ad29bb93c871cb4e656',
};
// Only pinned public commits are required with --public, no development history.
const publicVersions = {
  ...sharedVersions,
  '0.7.1': 'e9c7b22aed83575d57b2f34ea5760358ac2d5465',
  '0.8.0': '8eca12814d24add97447836ba1b00e6eb2bf7091',
  '0.9.0': '04f137840cfe273657a5d956c855ff896b782077',
  '1.0.0-rc.1': '1e59db549c83eedf03dc44a87afde3cb3807c8ff',
  '1.0.0-rc.2': '8ccfdaf51b4da0678395803871826adf646e16ef',
  '1.0.0-rc.3': 'b85cbaee5378d716da4583e0bd0b694654909ca4',
  '1.0.0': 'dea29329acc6c3158487d6354382bdb8249a4f2a',
  '1.1.0': '2e21affe041a4f18fb77ee74d440902ea3f75664',
};
const developmentVersions = {
  ...sharedVersions,
  '0.7.0': 'd8ae8af2b4686686666f99a307365fbf857b1669',
  '0.7.1': 'd5b005c9dff05de86e0daea53fa93828eae90417',
  '0.8.0': 'c8d0c188e28e73131a591023ffa57ddb3df6153d',
  '0.9.0': 'ec918e30167b6ea7b174e967807b31a36fd3278c',
  '0.10.0': '182c62ea801ec3a858a930b211d0f578ffef3663',
  '0.11.0': 'c18b9c1b971ec34718e7c28b5d31ed841ddade1a',
  '0.12.0': 'a6d758b62ac39db6e10e6e60e081526edb6127ab',
  '0.13.0': '166ef3875162c7cf7c680d8cc9773dbee91fbbd1',
  '0.14.0': 'f0460d36d5c31d69a539f38ebf896b045eef6792',
};
const versions = process.argv.includes('--latest')
  ? previousRelease
  : {
      ...(process.argv.includes('--public') ? publicVersions : developmentVersions),
      ...previousRelease,
    };
const checkNative = process.argv.includes('--native');
const nativeCopies = [];
const projectId = 'p-demo';
const getProject = (store) => store.projects().find((p) => p.id === projectId);

async function historicalStore(version, ref, dir) {
  mkdirSync(dir);
  const archive = execFileSync(
    'git',
    [
      'archive',
      '--format=tar',
      ref,
      'apps/server',
      'packages/contracts',
      'examples',
      'package.json',
    ],
    {
      cwd: root,
      windowsHide: true,
      maxBuffer: 12 * 1024 * 1024,
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        GIT_NO_LAZY_FETCH: '1',
        GIT_NO_REPLACE_OBJECTS: '1',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
        GIT_ALLOW_PROTOCOL: '',
      },
    },
  );
  execFileSync('tar', ['-xf', '-'], { cwd: dir, input: archive, windowsHide: true });
  assert.equal(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version, version);
  return (await import(pathToFileURL(join(dir, 'apps/server/store.ts')).href)).Store;
}

function seed(store) {
  // Persist a legacy profile without Codex credentials or a daily quota.
  store.directorSetting(projectId, randomUUID(), {
    version: store.ai(projectId).version,
    enabled: false,
  });
  const domain = (action) =>
    store.configure(randomUUID(), 'domains', projectId, {
      version: getProject(store).version,
      ...action,
    });
  const { domainId } = domain({
    op: 'create',
    items: [{ name: '검사 내역', presets: ['general'] }],
  });
  const boardId = getProject(store).boards.find((b) => b.domainId === domainId).id;
  const input = {
    projectId,
    boardId,
    title: '회차 보존',
    instruction: '합계 기준을 정리해 주세요.',
    mode: 'analysis',
  };
  const key = randomUUID();
  const { postId, runId } = store.create(key, input);
  // Also leave work in a project without custom domains. Pre-v4 channels
  // should retain their ID when the default domain is introduced.
  const other = store.create(randomUUID(), {
    projectId: 'p-tools',
    title: '별도 업무',
    instruction: '화면을 점검하세요.',
    mode: 'analysis',
  });
  for (let n = 0; store.tick(); n++) assert(n < 200);
  const report = store.detail(postId).comments.find((c) => c.kind === 'report');
  store.read(randomUUID(), report.id);
  const note = store.comment(randomUUID(), postId, '검사 기준 기록');
  const reply = store.comment(randomUUID(), postId, '근거와 대조합니다.', note.commentId);
  domain({ op: 'remember', domainId, postId, runId, text: '처리 결과를 원래 요청과 대조한다.' });
  if (store.goal)
    store.goal(randomUUID(), postId, {
      action: 'start',
      expectedVersion: store.detail(postId).version,
      runId,
      objective: '회차 보존',
      criteria: ['이전 기준과 비교'],
      budget: 1,
    });
  if (store.completion) {
    const post = store.detail(other.postId);
    store.completion(randomUUID(), post.id, {
      runId: post.runId,
      reportId: post.comments.find((c) => c.kind === 'report').id,
      expectedVersion: post.version,
      expectedRevision: post.completionRevision,
      completed: true,
    });
  }
  if (store.knowledge)
    store.knowledge(projectId, randomUUID(), {
      op: 'save',
      revision: 0,
      postId,
      domainId,
      shareAI: false,
      shareAgent: false,
      text: '조건이 변경되면 기존 표본도 다시 검토한다.',
    });
  const scope = { kind: 'comment', postId, parentId: reply.commentId };
  if (store.drafts)
    store.drafts(projectId, randomUUID(), {
      op: 'save',
      revision: 0,
      scope,
      text: '아직 보내지 않은 확인 사항',
    });
  return {
    input,
    key,
    postId,
    runId,
    other: store.detail(other.postId),
    domainId,
    scope,
    reportId: report.id,
    cursor: store.cursor(),
    events: store.run(runId).events.length,
  };
}
const tables = [
  'projects',
  'members',
  'domains',
  'boards',
  'domain_memories',
  'posts',
  'runs',
  'events',
  'commands',
  'comments',
  'task_completion',
  'task_goals',
  'task_routes',
  'project_knowledge',
  'project_memory',
  'knowledge_requests',
  'memory_changes',
  'owner_drafts',
  'ai_profiles',
  'chat_images',
  'github_runs',
  'project_team_usage',
];
function snapshot(file, selected = tables) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec('PRAGMA trusted_schema=OFF; BEGIN');
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    const hasTable = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?");
    const result = {};
    for (const table of selected) {
      if (hasTable.get(table))
        result[table] = db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all();
    }
    return { version: db.prepare('PRAGMA user_version').get().user_version, rows: result };
  } finally {
    db.close();
  }
}

function verify(file, s, source) {
  const store = new Store(file, false);
  try {
    assert.equal(store.tick(), false);
    assert.equal(store.cursor(), s.cursor);
    assert.equal(store.list().total, 2);
    const joined = store.detail(s.postId, {
      projectId,
      domainId: s.domainId,
      boardId: s.input.boardId,
    });
    assert.equal(joined.comments.find((c) => c.id === s.reportId).read, true);
    assert.equal(store.run(s.runId).events.length, s.events);
    assert.equal(store.create(s.key, s.input).postId, s.postId);
    assert.throws(() => store.create(s.key, { ...s.input, title: '변경' }), { statusCode: 409 });
    assert.throws(() => store.detail(s.postId, { projectId: 'p-tools' }), { statusCode: 404 });
    const memory = getProject(store).domains.find((d) => d.id === s.domainId).memories[0];
    assert.equal(memory.runId, s.runId);
    assert.equal(memory.postId, s.postId);
    const other = store.detail(s.other.id);
    assert.equal(other.boardId, s.other.boardId);
    assert(
      store
        .projects()
        .find((p) => p.id === 'p-tools')
        .boards.find((b) => b.id === other.boardId).domainId,
    );
    assert.equal(other.completedAt ?? null, s.other.completedAt ?? null);
    if (source.task_goals?.length) assert.equal(joined.goal.id, source.task_goals[0].id);
    if (source.project_memory?.length) {
      const records = store.knowledge(projectId, randomUUID(), { op: 'read' });
      const reference = records.memories.find((m) => m.postId === s.postId);
      assert(reference && !reference.shareAI && !reference.shareAgent);
    }
    if (source.owner_drafts?.length) {
      const draft = store.drafts(projectId, randomUUID(), { op: 'read', scope: s.scope });
      assert.equal(draft.text, '아직 보내지 않은 확인 사항');
      assert(!draft.uncertain);
    }
    const { project, teamUsage } = store.ai(projectId);
    assert.equal(project.directorEnabled, false);
    assert.equal(!!project.enabled, false);
    const history = source.project_team_usage ?? [];
    assert.equal(dailyLimit(project.dailyTeamCalls), history.length ? 10 : 0);
    const today = history.find((row) => row.day === teamUsage.day);
    for (const field of ['calls', 'replies', 'known', 'tokens', 'held'])
      assert.equal(teamUsage[field], today?.[field] ?? 0);
    assert.equal(store.cursor(), s.cursor);
  } finally {
    store.close();
  }
  const upgraded = snapshot(file);
  assert.equal(upgraded.version, 4);
  for (const [table, rows] of Object.entries(source)) {
    if (table === 'domains') {
      for (const row of rows)
        assert.deepEqual(
          upgraded.rows.domains.find((d) => d.id === row.id),
          row,
        );
    } else if (table === 'boards') {
      // The v3 to v4 migration assigns previously unclassified boards to a
      // private default domain. Every preexisting board and field must survive.
      assert.equal(upgraded.rows.boards.length, rows.length);
      for (const board of rows) {
        const current = upgraded.rows.boards.find((b) => b.id === board.id);
        assert(current?.domainId);
        assert.deepEqual(
          { ...current },
          { ...board, domainId: board.domainId ?? current.domainId },
        );
      }
    } else assert.deepEqual(upgraded.rows[table], rows, table);
  }
  return upgraded;
}

for (const [version, ref] of Object.entries(versions)) {
  const dir = join(project, version),
    file = join(dir, 'office.sqlite');
  const Legacy = await historicalStore(version, ref, dir);
  const old = new Legacy(file, false);
  let s, copy, before;
  try {
    s = seed(old);
    // The 0.14.0 schema introduced the daily quota. Exercise a non-empty
    // partially reported day as well as earlier versions without this table.
    if (version === '0.14.0' || version === '1.3.0') {
      const db = new DatabaseSync(file);
      try {
        if (version === '1.3.0') {
          // Stored local evidence only. No remote or real account participates.
          db.prepare('INSERT INTO chat_images VALUES (?,?,?,1,?,NULL)').run(
            randomUUID(),
            s.postId,
            s.reportId,
            JSON.stringify({ images: [], files: [{ name: 'check.txt', text: '합성 검증 자료' }] }),
          );
          db.prepare("INSERT INTO github_runs VALUES (?,?,'succeeded',2,?)").run(
            s.runId,
            projectId,
            JSON.stringify({
              approval: 'synthetic',
              commit: '1'.repeat(40),
              results: [{ runId: 42, attempt: 1, status: 'succeeded' }],
            }),
          );
        }
        db.prepare(
          "INSERT INTO project_team_usage(projectId,day,calls,replies,known,tokens) VALUES(?,date('now','+9 hours'),8,7,6,2048)",
        ).run(projectId);
        db.prepare(
          "UPDATE ai_profiles SET data=json_set(data,'$.project.dailyTeamCalls',10) WHERE projectId=?",
        ).run(projectId);
      } finally {
        db.close();
      }
    }
    before = snapshot(file);
    copy = await backupLegacy(file);
    if (before.version === 4) {
      assert.equal(copy, null);
      // v4 upgrades are additive. Exercise an operator's independent backup
      // without claiming that backupLegacy took a second, automatic snapshot.
      copy = join(dir, 'manual.sqlite');
      const db = new DatabaseSync(file, { readOnly: true });
      try {
        await backup(db, copy);
      } finally {
        db.close();
      }
    } else assert(copy);
  } finally {
    old.close();
  }
  assert.deepEqual(snapshot(copy), before);
  if (checkNative) {
    const path = join(dir, 'native.sqlite');
    copyFileSync(copy, path);
    nativeCopies.push({ version, path, s, before });
  }
  const restore = join(dir, 'restored.sqlite');
  copyFileSync(copy, restore);
  for (const path of [file, restore]) {
    const first = verify(path, s, before.rows);
    assert.deepEqual(verify(path, s, before.rows), first);
    assert.equal(await backupLegacy(path), null);
  }
  assert.deepEqual(snapshot(copy), before);
  console.log(
    version,
    '->',
    productVersion,
    'schema',
    before.version,
    '-> 4',
    before.version === 4 ? 'manual' : 'automatic',
    'backup and restart OK',
    JSON.stringify(
      Object.fromEntries(
        Object.entries(before.rows)
          .filter(([, rows]) => rows.length)
          .map(([k, r]) => [k, r.length]),
      ),
    ),
  );
}

// Run the unchanged Rust open/migration functions first on yet another
// independent copy. Confirm old records prior to any TS workspace writes.
if (checkNative) {
  const { verifyNativeUpgrades } = await import('./native-upgrade.mjs');
  verifyNativeUpgrades(
    project,
    nativeCopies.map((row) => row.version),
  );
  for (const { path, s, before } of nativeCopies) {
    const native = snapshot(path);
    assert.equal(native.version, 4);
    for (const table of [
      'runs',
      'comments',
      'posts',
      'events',
      'commands',
      'task_completion',
      'task_goals',
      'project_memory',
      'owner_drafts',
      'chat_images',
      'github_runs',
      'project_team_usage',
    ]) {
      if (before.rows[table]) assert.deepEqual(native.rows[table], before.rows[table], table);
    }
    verify(path, s, before.rows);
  }
  console.log('Rust upgrades followed by Store verification passed', nativeCopies.length);
}
