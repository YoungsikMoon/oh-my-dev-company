// npm.cmd run qa -- scripts/list-benchmark.mjs [--plans] [--scale [--paired]]
// --scale compares 12,000 posts to v0.14.0 and exercises concurrent Store clients.
// Use "current --scale" on a fresh checkout without the older Git objects.
// Local Git objects only. --paired interleaves old and current reads on a
// shared connection. Other modes use a separate process and DB per variant.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { root } from './native-tools.mjs';

const qa = process.env.OMDC_QA_DIR;
assert(qa && /^qa-[a-zA-Z0-9]{6}$/.test(basename(qa)));
assert.equal(dirname(qa), join(root, '.runtime'));
assert.equal(realpathSync.native(process.cwd()), join(qa, 'project'));

const scale = process.argv.includes('--scale');
const versions = scale
  ? {
      '0.14.0': 'f0460d36d5c31d69a539f38ebf896b045eef6792',
      current: null,
    }
  : {
      '0.9.0': 'ec918e30167b6ea7b174e967807b31a36fd3278c',
      '0.13.0': '166ef3875162c7cf7c680d8cc9773dbee91fbbd1',
      current: null,
    };
const count = scale ? 12000 : 6000,
  projects = scale ? 120 : 60,
  domains = 8,
  channels = 5,
  repeats = 9;
const plans = process.argv.includes('--plans');
const variant = process.argv[2];
const paired = process.argv.includes('--paired');
if (paired) {
  assert(scale && !Object.hasOwn(versions, variant));
  await measure('0.14.0');
} else if (Object.hasOwn(versions, variant)) {
  await measure(variant);
} else {
  console.log(
    JSON.stringify({
      node: process.version,
      sqlite: process.versions.sqlite,
      count,
      projects,
      domains: projects * domains,
      channels: projects * domains * channels,
      repeats,
    }),
  );
  let reference;
  for (const label of Object.keys(versions)) {
    const raw = execFileSync(
      process.execPath,
      [
        '--experimental-strip-types',
        fileURLToPath(import.meta.url),
        label,
        ...(plans ? ['--plans'] : []),
        ...(scale ? ['--scale'] : []),
      ],
      { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'] },
    );
    const report = JSON.parse(raw);
    reference ??= report.digest;
    assert.equal(report.digest, reference, 'List content, order or totals changed: ' + label);
    console.log(JSON.stringify(report));
  }
}

function fixture(db) {
  db.exec('BEGIN IMMEDIATE');
  const insert = (table, fields) => {
    const q = db.prepare(
      'INSERT INTO ' +
        table +
        '(' +
        fields +
        ') VALUES(' +
        fields
          .split(',')
          .map(() => '?')
          .join(',') +
        ')',
    );
    return (...values) => q.run(...values);
  };
  const project = insert('projects', 'id,name,archived');
  const domain = insert('domains', 'id,name,projectId,position,settings,archived');
  const board = insert(
    'boards',
    'id,name,projectId,domainId,position,icon,workflow,collaboration,archived',
  );
  const member = insert('members', 'id,projectId,role,profile');
  const post = insert('posts', 'id,projectId,boardId,title,instruction,mode,createdAt,updatedAt');
  const run = insert(
    'runs',
    'id,postId,round,instruction,mode,status,settings,plan,createdAt,closedAt',
  );
  const comment = insert('comments', 'id,postId,runId,kind,body,createdAt,readAt');
  const event = insert('events', 'postId,runId,seq,kind,createdAt,payload');
  const complete = insert('task_completion', 'runId,completedAt,revision');
  const taskSettings = [];
  for (let i = 0; i < projects; i++) {
    const id = 'p' + i;
    project(id, '가상 프로젝트 ' + i, Number(i % 17 === 16));
    const members = ['lead', 'dev', 'qa', 'design', 'ops'].map((role, n) => {
      const profile = {
        name: '직원 ' + n,
        position: role,
        active: true,
        instructions: '가상 업무 지침 '.repeat(12),
      };
      member(id + '-' + role, id, role, JSON.stringify(profile));
      return { ...profile, id: id + '-' + role, projectId: id, role };
    });
    taskSettings.push(JSON.stringify({ live: {}, members }));
    for (let j = 0; j < domains; j++) {
      const parent = id + 'd' + j;
      domain(parent, '분야 ' + j, id, j, '{}', Number(j === 7 && i % 3 === 0));
      for (let k = 0; k < channels; k++)
        board(
          parent + 'b' + k,
          '업무 ' + k,
          id,
          parent,
          j * channels + k,
          'folder',
          'general',
          '기획',
          Number(j === 4 && k === 3),
        );
    }
  }
  // Non-unique timestamps exercise the id tie-breaker and deep offsets.
  for (let n = 0; n < count; n++) {
    const owner = n % projects,
      p = 'p' + owner,
      id = 't' + n,
      group = Math.floor(n / projects);
    const d = p + 'd' + (group % domains),
      b = d + 'b' + (Math.floor(group / domains) % channels);
    const created = new Date(1700000000000 + Math.floor(n / 4) * 1000).toISOString();
    const updated = new Date(
      1700000000000 + Math.floor(((n * 997) % count) / 4) * 1000,
    ).toISOString();
    const mode = n % 3 ? 'analysis' : 'development';
    const title = '진행 내역 검토 ' + n;
    const instruction = '가상의 검사 결과를 검토해 주세요. '.repeat(4);
    post(id, p, b, title, instruction, mode, created, updated);
    const rounds = n % 4 ? 1 : 2;
    for (let j = 1; j <= rounds; j++) {
      const r = id + '-' + j,
        closed = j < rounds || n % 19 !== 0;
      const status = !closed ? 'running' : n % 13 === 0 ? 'failed' : 'succeeded';
      run(
        r,
        id,
        j,
        instruction,
        mode,
        status,
        taskSettings[owner],
        n % 6 ? '{}' : '{"delivery":{}}',
        created,
        closed ? updated : null,
      );
      const route = p + 'd' + ((group + 1) % domains);
      const role = n % 11 ? 'dev' : 'ops';
      event(
        id,
        r,
        1,
        'task.assigned',
        created,
        JSON.stringify({
          add: [
            { role, ...(n % 7 === 0 && { route: { boardId: route + 'b0', domainId: route } }) },
            { role: 'qa' },
          ],
        }),
      );
      event(id, r, 2, 'attempt.started', created, '{"attempt":{"id":"a","role":"qa"}}');
      comment(r + 'a', id, r, 'note', '간단한 메모입니다.', created, null);
      comment(r + 'b', id, r, 'note', n % 37 ? '중간 점검입니다.' : '희귀검색어', created, null);
      if (closed) {
        event(id, r, 3, 'attempt.finished', updated, '{"finish":"a","changes":{"a":"passed"}}');
        comment(
          r + 'c',
          id,
          r,
          'report',
          '검토 보고 '.repeat(44),
          updated,
          n % 11 ? updated : null,
        );
        if (status === 'succeeded' && n % 2) complete(r, updated, 1);
      }
    }
  }
  if (scale) {
    db.exec('UPDATE runs SET seq=CASE WHEN closedAt IS NULL THEN 2 ELSE 3 END');
    db.exec(
      "UPDATE events SET evidence='{}',payload=json_set(payload,'$.seq',seq,'$.kind',kind,'$.createdAt',createdAt,'$.status',CASE WHEN seq=3 THEN (SELECT status FROM runs WHERE id=events.runId) ELSE 'running' END)",
    );
  }
  db.exec('COMMIT');
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
  assert.equal(db.prepare('SELECT count(*) n FROM posts').get().n, count);
}

function median(values) {
  const copy = values.toSorted((a, b) => a - b);
  const half = Math.floor(copy.length / 2);
  return copy.length % 2 ? copy[half] : (copy[half - 1] + copy[half]) / 2;
}
function rounded(n) {
  return Math.round(n * 100) / 100;
}
function rss() {
  return rounded(process.memoryUsage.rss() / 1048576);
}
function pairedRead(key, before, after) {
  const sample = (fn) => {
    const start = performance.now();
    const value = fn();
    return { ms: performance.now() - start, value };
  };
  assert.deepEqual(before(), after());
  const a = [],
    b = [],
    savings = [];
  for (let i = 0; i < 16; i++) {
    const [left, right] =
      i % 2 ? [sample(after), sample(before)].reverse() : [sample(before), sample(after)];
    assert.deepEqual(left.value, right.value);
    a.push(left.ms);
    b.push(right.ms);
    savings.push(100 * (1 - right.ms / left.ms));
  }
  const result = (values) => {
    const center = median(values);
    return {
      median: rounded(center),
      mad: rounded(median(values.map((v) => Math.abs(v - center)))),
    };
  };
  console.log(
    'Paired',
    JSON.stringify({
      key,
      n: a.length,
      beforeMs: result(a),
      afterMs: result(b),
      savingPercent: result(savings),
      faster: savings.filter((v) => v > 0).length,
    }),
  );
}
async function measure(label) {
  const ref = versions[label];
  const work = ref ? join(qa, label) : root;
  if (ref) {
    mkdirSync(work);
    const archive = execFileSync(
      'git',
      [
        'archive',
        '--format=tar',
        ref,
        'apps/server',
        'packages/contracts',
        'package.json',
        ...(scale ? ['examples/order-flow.json'] : []),
      ],
      { cwd: root, windowsHide: true, maxBuffer: 12 * 1024 * 1024 },
    );
    execFileSync('tar', ['-xf', '-'], { cwd: work, input: archive, windowsHide: true });
  }
  const load = (name) => import(pathToFileURL(join(work, 'apps/server', name + '.ts')).href);
  const { schema } = await load('schema');
  const { migrateWorkspace } = await load('migration');
  const { projects: loadProjects } = await load('projects');
  const { list } = await load('storeQueries');
  const file = join(qa, label + '.sqlite');
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;' + schema);
    migrateWorkspace(db);
    fixture(db);
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    const scenarios = {
      first: () => list(db),
      deep: () => list(db, { offset: 3000 }),
      attention: () => list(db, { status: 'attention' }),
      search: () => list(db, { q: '희귀검색어', sort: 'created' }),
      domain: () => list(db, { projectId: 'p7', domainId: 'p7d1' }),
      assigned: () => list(db, { projectId: 'p7', assignee: 'p7-dev' }),
      sidebar: () => loadProjects(db),
    };
    if (scale) {
      const { ownerPage } = await load('owner');
      scenarios.owner = () => ownerPage(db, {});
      scenarios.projectOwner = () => ownerPage(db, { projectId: 'p7' });
      scenarios.deepCreated = () => list(db, { offset: 9500, sort: 'created' });
    }
    if (paired) {
      // Interleave both implementations on one read-only data set. Unchanged
      // list queries are controls for host load, cache and ordering effects.
      db.exec('PRAGMA query_only=ON');
      const { ownerPage } = await import('../apps/server/owner.ts');
      const current = await import('../apps/server/storeQueries.ts');
      const controls = {
        deepCreated: () => current.list(db, { offset: 9500, sort: 'created' }),
        search: () => current.list(db, { q: '희귀검색어', sort: 'created' }),
        owner: () => ownerPage(db, {}),
        projectOwner: () => ownerPage(db, { projectId: 'p7' }),
      };
      for (const [key, after] of Object.entries(controls)) pairedRead(key, scenarios[key], after);
      return;
    }
    const digest = createHash('sha256');
    const sample = {};
    const rssBefore = rss();
    for (const [name, execute] of Object.entries(scenarios)) {
      const start = performance.now();
      const result = execute();
      const firstMs = rounded(performance.now() - start);
      digest.update(JSON.stringify(result));
      assert((result.items ?? result).length > 0, name);
      const ms = [],
        cpu = [];
      for (let n = 0; n < repeats; n++) {
        const before = process.cpuUsage(),
          t = performance.now();
        execute();
        ms.push(performance.now() - t);
        const cost = process.cpuUsage(before);
        cpu.push((cost.system + cost.user) / 1000);
      }
      const mid = median(ms);
      sample[name] = {
        firstMs,
        median: rounded(mid),
        mad: rounded(median(ms.map((x) => Math.abs(x - mid)))),
        cpuMean: rounded(cpu.reduce((sum, x) => sum + x, 0) / cpu.length),
      };
    }
    const report = {
      label,
      ref,
      digest: digest.digest('hex'),
      sample,
      rssBefore,
      rssAfter: rss(),
      peakMiB: rounded(process.resourceUsage().maxRSS / 1024),
    };
    if (plans) {
      const prepare = db.prepare.bind(db);
      db.prepare = (sql) => {
        if (
          sql.includes('WITH matches') ||
          sql.includes('WITH candidates') ||
          sql.includes('participation AS') ||
          sql.includes('SELECT value FROM json_each(?)')
        ) {
          const params = sql.includes('LIMIT ?')
            ? [30, 0]
            : sql.includes('json_each(?)')
              ? ['[]']
              : [];
          const plan = prepare('EXPLAIN QUERY PLAN ' + sql).all(...params);
          console.error(label, plan.map((row) => row.detail).join('\n'));
        }
        return prepare(sql);
      };
      scenarios.first();
      scenarios.sidebar();
    }
    if (scale) {
      const { exercise } = await import('./scale-work.mjs');
      report.operations = await exercise({ db, work: realpathSync.native(work), file, count });
    }
    console.log(JSON.stringify(report));
  } finally {
    db.close();
  }
}
