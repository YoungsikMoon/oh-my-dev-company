import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempDisposableSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { createOffice } from '../apps/server/server.ts';

const report = { format: 'md', title: '독립 실행 결과', text: '오프라인 보고서' };
const skill = {
  kind: 'skill',
  id: 'a'.repeat(64),
  name: '준비 확인',
  description: '테스트',
  digest: 'b'.repeat(64),
  source: '.agents/skills/qa/SKILL.md',
};
const run = {
  version: 1,
  id: skill.id,
  instruction: '자료를 검토하세요.',
  material: '테스트',
  images: [],
  web: false,
  team: false,
};
const local = { kind: 'js', material: '보고서', code: 'return material;' };

async function fixture(t: TestContext, demo = false) {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'skill-http-'));
  const database = join(temp.path, 'office.sqlite');
  const folder = join(temp.path, 'exports');
  const { app, store } = createOffice({
    demo,
    database,
    interval: 0,
    seed: false,
    inventoryHome: temp.path,
    runner: async () => assert.fail('허용하지 않은 스킬이 실행되었습니다.'),
  });
  t.after(async () => {
    await app.close();
    temp.remove();
  });
  // A discovered item without a grant or a connection. It must fail before any account operation.
  const settings = store.globalAi();
  const db = new DatabaseSync(database);
  try {
    const inventory = { items: [skill], checkedAt: 'now', guides: [], warnings: [] };
    db.prepare('INSERT OR REPLACE INTO ai_global(id,data) VALUES(1,?)').run(
      JSON.stringify({ ...settings, inventory }),
    );
  } finally {
    db.close();
  }
  const origin = await app.listen({ host: '127.0.0.1', port: 0 });
  const base = origin + '/api/v1';
  const headers = { 'X-Office-Client': 'board', origin };
  const session = await fetch(base + '/session', { headers });
  assert.equal(session.status, 200);
  const cookie = session.headers.get('set-cookie')!.split(';')[0];
  async function post(path: string, body: object, status: number, key: string = randomUUID()) {
    const res = await fetch(base + (path.startsWith('/') ? path : '/ai/' + path), {
      method: 'POST',
      headers: { ...headers, cookie, 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    assert.equal(res.status, status, path + ' · ' + (data.message ?? ''));
    return data;
  }
  return { post, database, folder, store };
}

test('스킬 결과를 DB 전용 폴더에 저장하고 같은 요청의 재전송과 경로 지정을 차단한다', async (t) => {
  const { post, database, folder } = await fixture(t);
  const key = randomUUID();
  const body = { ...report, text: '한'.repeat(48000) };
  await post('skill-export', body, 422, 'short');
  await post('skill-export', { ...report, path: 'other.md' }, 422);
  assert.equal(existsSync(folder), false);
  const { path } = await post('skill-export', body, 200, key);
  assert.equal(dirname(path), folder);
  assert.ok(readFileSync(path, 'utf8').includes(body.text));
  assert.match((await post('skill-export', body, 409, key)).message, /중복/);
  await post('skill-export', { ...report, format: 'html' }, 409, key);
  assert.equal(readdirSync(folder).length, 1);
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    const request = db.prepare('SELECT hash,result FROM project_commands WHERE key=?').get(key);
    assert.equal(request?.hash, 'direct-export');
    assert.equal(request?.result, '{}');
  } finally {
    db.close();
  }
});

test('데모에서는 스킬 실행과 로컬 도구, 파일 저장을 모두 거부한다', async (t) => {
  const { post, folder } = await fixture(t, true);
  for (const [op, body] of [
    ['skill-run', run],
    ['skill-local', local],
    ['skill-export', report],
    [
      'skill-frames',
      { projectId: 'p-demo', version: 1, images: ['data:image/jpeg;base64,/9j/2Q=='] },
    ],
  ] as const) {
    const result = await post(op, body, 422);
    assert.match(result.message, /실제 업무/);
  }
  assert.equal(existsSync(folder), false);
});

type Result = { ok: boolean; status: number; message: string; value: { path: string; id: string } };
function worker(
  database: string,
  mode: '--account' | '--command',
  op: string,
  body: object,
  key: string = randomUUID(),
) {
  const dir = dirname(database);
  return new Promise<Result>((resolve, reject) => {
    const child = execFile(
      process.execPath,
      ['--no-warnings', '--experimental-strip-types', 'apps/server/native-worker.ts', mode],
      {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 30000,
        env: {
          SystemRoot: process.env.SystemRoot,
          HOME: dir,
          USERPROFILE: dir,
          TEMP: dir,
          TMP: dir,
          TMPDIR: dir,
          CODEX_HOME: dir,
        },
      },
      (error, stdout) => {
        if (error) return reject(error);
        try {
          resolve(JSON.parse(stdout));
        } catch (error) {
          reject(error);
        }
      },
    );
    const command = JSON.stringify({ database, id: '', op, key, body });
    child.stdin!.on('error', reject);
    // Closing the --account pipe signals cancellation, unlike the single JSON command.
    if (mode === '--account') child.stdin!.write(command + '\n');
    else child.stdin!.end(command);
  });
}

test('허용 없는 스킬은 HTTP와 네이티브 계정 경로 모두에서 연결 전에 거부한다', async (t) => {
  const { database, post, folder } = await fixture(t);
  assert.match((await post('skill-run', run, 409)).message, /허용 범위/);
  const result = await worker(database, '--account', 'skill-run', run);
  assert.equal(result.ok, false);
  assert.equal(result.status, 409);
  assert.match(result.message, /허용 범위/);
  assert.equal(existsSync(folder), false);
});

test('네이티브 작업기에서 저장한 뒤 HTTP로 같은 요청을 보내도 파일은 하나만 생성한다', async (t) => {
  const { database, post, folder } = await fixture(t);
  const key = randomUUID();
  const result = await worker(database, '--command', 'skill-export', report, key);
  assert.equal(result.ok, true, result.message);
  assert.equal(dirname(result.value.path), folder);
  assert.ok(readFileSync(result.value.path, 'utf8').includes(report.text));
  await post('skill-export', report, 409, key);
  assert.equal(readdirSync(folder).length, 1);
});

test('장면을 먼저 저장하고 새 분석 업무는 참조만 등록하며 중단하면 장면을 정리한다', async (t) => {
  const { post, database, store } = await fixture(t);
  const projectId = 'p-demo';
  const image = Buffer.alloc(40000);
  image.set([0xff, 0xd8, 0xff]);
  image.set([0xff, 0xd9], image.length - 2);
  const upload = {
    projectId,
    version: 1,
    images: ['data:image/jpeg;base64,' + image.toString('base64')],
  };
  await post('skill-frames', upload, 409);
  const db = new DatabaseSync(database);
  try {
    const local = store.ai(projectId);
    const project = {
      ...local.project,
      enabled: true,
      autoSkills: true,
      skillAutomation: { media: true, web: false, documents: false, review: false, extraCalls: 0 },
    };
    db.prepare('INSERT OR REPLACE INTO ai_profiles(projectId,data) VALUES(?,?)').run(
      projectId,
      JSON.stringify({ project, members: local.members, inventory: null }),
    );
    const connection = { ready: true, login: 'chatgpt', models: [], version: 'test' };
    db.prepare('UPDATE ai_global SET data=? WHERE id=1').run(
      JSON.stringify({ ...store.globalAi(), connection }),
    );
    const saved = await post('skill-frames', upload, 200);
    assert.deepEqual(Object.keys(saved), ['id']);
    const body = {
      projectId,
      boardId: store.projects().find((p) => p.id === projectId)!.boards[0].id,
      mode: 'analysis',
      title: '장면 검토',
      instruction: '첨부한 내용을 분석하세요.',
      live: { turns: 3, version: 1, framesId: saved.id },
    };
    const { runId } = await post('/posts', body, 201);
    const run = db.prepare('SELECT settings,plan FROM runs WHERE id=?').get(runId)!;
    assert.equal(JSON.parse(String(run.settings)).live.framesId, saved.id);
    assert.doesNotMatch(JSON.stringify(run), /base64/);
    const owner = db.prepare('SELECT runId FROM skill_frames WHERE id=?');
    assert.equal(owner.get(saved.id)?.runId, runId);
    await post('/posts', body, 409);
    await post('/runs/' + runId + '/cancel', {}, 200);
    assert.equal(owner.get(saved.id), undefined);
    const native = await worker(database, '--command', 'skill-frames', upload);
    assert.equal(native.ok, true, native.message);
    assert.deepEqual(Object.keys(native.value), ['id']);
    assert.equal(owner.get(native.value.id)?.runId, null);
  } finally {
    db.close();
  }
});
