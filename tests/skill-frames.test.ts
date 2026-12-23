import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import test, { type TestContext } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { schema } from '../apps/server/schema.ts';
import { migrateWorkspace } from '../apps/server/migration.ts';
import { Store } from '../apps/server/store.ts';
import {
  saveSkillFrames,
  claimSkillFrames,
  readSkillFrames,
  pruneSkillFrames,
  clearSkillFrames,
} from '../apps/server/skillFrames.ts';

// An artificial marker pair for JPEG transport tests. No actual image is needed.
const jpeg = 'data:image/jpeg;base64,/9j/2Q==';
const request = { projectId: 'p', version: 1, images: [jpeg] };
const choice = { version: 1, turns: 3 };
const policy = { enabled: true, autoSkills: true, skillAutomation: { media: true }, sources: [] };
function fixture(t: TestContext) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(schema);
  db.exec("INSERT INTO projects VALUES('p','업무'),('q','다른 업무')");
  migrateWorkspace(db);
  const set = (patch: object = {}, id = 'p') =>
    db
      .prepare('INSERT OR REPLACE INTO ai_profiles(projectId,data) VALUES(?,?)')
      .run(id, JSON.stringify({ project: { ...policy, ...patch }, inventory: null, members: {} }));
  set();
  set({}, 'q');
  const count = () => db.prepare('SELECT count(*) AS n FROM skill_frames').get()?.n;
  const table = () => db.prepare("SELECT name FROM sqlite_schema WHERE name='skill_frames'").get();
  return { db, set, count, table };
}

test('첨부가 없는 업무와 잘못된 장면 요청은 임시 테이블을 생성하지 않는다', (t) => {
  const { db, table } = fixture(t);
  clearSkillFrames(db, 'x');
  pruneSkillFrames(db);
  claimSkillFrames(db, 'p', choice, 'x');
  assert.deepEqual(readSkillFrames(db, 'p', choice, 'x'), []);
  const large = Buffer.alloc(2 * 1024 * 1024 + 1);
  large.set([0xff, 0xd8, 0xff]);
  large.set([0xff, 0xd9], large.length - 2);
  for (const images of [
    [],
    Array(7).fill(jpeg),
    ['file:///x.jpg'],
    ['https://example.invalid/image.jpg'],
    ['data:video/mp4;base64,/9j/2Q=='],
    ['data:image/jpeg;base64,/9j/AAAA'],
    [jpeg + ' '],
    ['data:image/jpeg;base64,' + large.toString('base64')],
    [null],
  ])
    assert.throws(() => saveSkillFrames(db, { ...request, images }), { statusCode: 422 });
  assert.throws(() => saveSkillFrames(db, { ...request, original: 'video.mov' }), {
    statusCode: 422,
  });
  assert.equal(table(), undefined);
});

test('프로젝트 실행·자동 선택·미디어 전송 허용이 모두 필요하며 설정 변경과 보관도 확인한다', (t) => {
  const { db, set, table } = fixture(t);
  for (const patch of [
    { enabled: false },
    { autoSkills: false },
    { skillAutomation: {} },
    { skillAutomation: { media: false } },
  ]) {
    set(patch);
    assert.throws(() => saveSkillFrames(db, request), { statusCode: 409 });
  }
  set();
  assert.throws(() => saveSkillFrames(db, { ...request, version: 2 }), { statusCode: 409 });
  assert.equal(table(), undefined);
  const { id } = saveSkillFrames(db, request);
  const live = { ...choice, framesId: id };
  db.exec("UPDATE projects SET version=version+1 WHERE id='p'");
  assert.throws(() => claimSkillFrames(db, 'p', live, 'x'), { statusCode: 409 });
  db.exec("UPDATE projects SET archived=1 WHERE id='p'");
  assert.throws(() => saveSkillFrames(db, request), { statusCode: 409 });
});

test('업무 생성 트랜잭션에서만 장면을 귀속하고 다른 회차나 프로젝트에서는 읽지 않는다', (t) => {
  const { db, set, count } = fixture(t);
  const images = Array(6).fill(jpeg);
  const saved = saveSkillFrames(db, { ...request, images });
  assert.deepEqual(Object.keys(saved), ['id']);
  assert.match(saved.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  const live = { ...choice, framesId: saved.id };
  assert.throws(() => readSkillFrames(db, 'p', live, 'x'), { statusCode: 409 });
  assert.throws(() => claimSkillFrames(db, 'q', live, 'x'), { statusCode: 409 });
  assert.throws(() => claimSkillFrames(db, 'p', { ...live, version: 2 }, 'x'), { statusCode: 409 });
  db.exec('BEGIN IMMEDIATE');
  claimSkillFrames(db, 'p', live, 'aborted');
  db.exec('ROLLBACK');
  claimSkillFrames(db, 'p', live, 'x');
  assert.throws(() => claimSkillFrames(db, 'p', live, 'y'), { statusCode: 409 });
  assert.throws(() => readSkillFrames(db, 'q', live, 'x'), { statusCode: 409 });
  assert.throws(() => readSkillFrames(db, 'p', live, 'y'), { statusCode: 409 });
  assert.deepEqual(readSkillFrames(db, 'p', live, 'x'), images);
  set({ skillAutomation: { media: false } });
  assert.throws(() => readSkillFrames(db, 'p', live, 'x'), { statusCode: 409 });
  clearSkillFrames(db, 'y');
  assert.equal(count(), 1);
  clearSkillFrames(db, 'x');
  assert.equal(count(), 0);
});

test('업로드 유효 시간과 업무별 유효 시간이 다르며 만료된 장면은 다시 읽거나 귀속할 수 없다', (t) => {
  const { db, count } = fixture(t);
  const before = Date.now();
  const pending = { ...choice, framesId: saveSkillFrames(db, request).id };
  const active = { ...choice, framesId: saveSkillFrames(db, request).id };
  claimSkillFrames(db, 'p', active, 'run');
  const expires = db.prepare('SELECT expiresAt FROM skill_frames WHERE id=?');
  const early = Number(expires.get(pending.framesId)?.expiresAt);
  const late = Number(expires.get(active.framesId)?.expiresAt);
  assert.ok(early >= before + 900000 && early <= Date.now() + 900000);
  assert.ok(late >= before + 86400000 && late <= Date.now() + 86400000);
  db.exec('UPDATE skill_frames SET expiresAt=0');
  assert.throws(() => claimSkillFrames(db, 'p', pending, 'other'), { statusCode: 409 });
  assert.throws(() => readSkillFrames(db, 'p', active, 'run'), { statusCode: 409 });
  const fresh = saveSkillFrames(db, request);
  assert.equal(count(), 1);
  db.exec('UPDATE skill_frames SET expiresAt=0');
  pruneSkillFrames(db);
  assert.equal(count(), 0);
  assert.throws(() => claimSkillFrames(db, 'p', { ...choice, framesId: fresh.id }, 'other'), {
    statusCode: 409,
  });
});

test('폴더 없는 업무는 등록한 장면을 담당자와 QA에게만 전달하고 보고가 끝나면 삭제한다', async () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'frame-run-'));
  const database = join(dir.path, 'office.sqlite');
  const store = new Store(database, false);
  const db = new DatabaseSync(database);
  try {
    const projectId = 'p-demo';
    const settings = store.ai(projectId);
    const project = {
      ...settings.project,
      ...policy,
      skillAutomation: { media: true, web: false, documents: false, review: false, extraCalls: 0 },
    };
    const connection = {
      version: 'test',
      ready: true,
      login: 'chatgpt',
      models: [{ id: 'model', efforts: ['medium'], defaultEffort: 'medium', isDefault: true }],
    };
    db.prepare('INSERT OR REPLACE INTO ai_global(id,data) VALUES(1,?)').run(
      JSON.stringify({ ...store.globalAi(), connection }),
    );
    db.prepare('INSERT OR REPLACE INTO ai_profiles(projectId,data) VALUES(?,?)').run(
      projectId,
      JSON.stringify({ project, members: settings.members, inventory: null }),
    );
    const images = [jpeg, 'data:image/jpeg;base64,/9j/AAH/2Q=='];
    const { id: framesId } = store.skillFrames({ projectId, version: settings.version, images });
    const title = '안내 화면 검토';
    const created = store.create(randomUUID(), {
      title,
      projectId,
      boardId: store.projects().find((p) => p.id === projectId)!.boards[0].id,
      mode: 'analysis',
      instruction: '선택한 장면 두 장을 검토해 주세요.',
      live: { version: settings.version, turns: 3, framesId },
    });
    const runId = created.runId!;
    const calls: { prompt: string; images?: string[] }[] = [];
    store.live.poll(
      async (input) => {
        const lead = calls.length === 0;
        calls.push({ prompt: input.prompt, images: input.images });
        input.onEvent({ kind: 'thread', id: 'example-thread' });
        input.onEvent({ kind: 'turn', id: 'example-turn' });
        return {
          text: JSON.stringify({
            status: 'done',
            role: lead ? 'dev' : '',
            summary: lead ? '두 장을 검토하세요.' : '검토 결과를 확인했습니다.',
            citations: lead ? [] : [{ path: '업무지시', line: 1, quote: '업무 제목 · ' + title }],
          }),
        };
      },
      () => {},
      dir.path,
    );
    const deadline = Date.now() + 5000;
    while (!['succeeded', 'failed'].includes(store.run(runId).status)) {
      assert.ok(Date.now() < deadline, '첨부 업무 종료 시간 초과');
      await setImmediate();
    }
    const run = store.run(runId);
    const post = store.detail(created.postId);
    assert.equal(run.status, 'succeeded', post.comments[0]?.body);
    assert.deepEqual(
      run.events.flatMap((event) => (event.attempt ? [event.attempt.node] : [])),
      ['L', 'D', 'Q'],
    );
    assert.deepEqual(
      calls.map((c) => c.images),
      [undefined, images, images],
    );
    for (const { prompt } of calls.slice(1)) assert.match(prompt, /정지 화면/);
    assert.doesNotMatch(JSON.stringify([run, post, calls.map((c) => c.prompt)]), /base64/);
    assert.deepEqual(
      run.events
        .filter((e) => e.activity?.names.some((name) => name.includes('장면 2장')))
        .map((e) => e.activity?.node),
      ['D', 'Q'],
    );
    assert.equal(db.prepare('SELECT 1 FROM skill_frames WHERE id=?').get(framesId), undefined);
  } finally {
    await store.live.stop();
    db.close();
    store.close();
  }
});
