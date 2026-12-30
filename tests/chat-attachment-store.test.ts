import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createOffice } from '../apps/server/server.ts';
import { Store } from '../apps/server/store.ts';

const image = 'data:image/jpeg;base64,/9j/2Q==';
const files = [{ name: '업무기준.md', text: '별도보관자료' }];

test('채팅 첨부는 개수와 파일을 서버에서 검증하고 해당 업무의 인증된 요청에만 표시한다', async (t) => {
  const { app, store } = createOffice({ database: ':memory:', demo: true, interval: 0 });
  t.after(() => app.close());
  const origin = await app.listen({ host: '127.0.0.1', port: 0 });
  const api = origin + '/api/v1';
  const path = api + '/posts/b26';
  const client = { 'X-Office-Client': 'board', origin };
  const session = await fetch(api + '/session', { headers: client });
  const headers = { ...client, cookie: session.headers.get('set-cookie')!.split(';')[0] };
  const stage = (body: object) =>
    fetch(path + '/chat-images', {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json', 'idempotency-key': randomUUID() },
      body: JSON.stringify(body),
    });
  for (const invalid of [
    {},
    { files: [] },
    { files: [{ ...files[0], path: 'a' }] },
    { files: [{ ...files[0], name: '../도면.txt' }] },
    { files: [{ ...files[0], text: 'password = "hidden"' }] },
    { files, images: Array(6).fill(image) },
    { files, shareFiles: true },
  ]) {
    const rejected = await stage(invalid);
    assert.equal(rejected.status, 422);
    assert.doesNotMatch(await rejected.text(), /별도보관자료|hidden/);
  }
  const images = Array(5).fill(image);
  const { id } = await (await stage({ files, images })).json();
  assert.ok(id);
  const note = store.comment(randomUUID(), 'b26', '참고 자료', undefined, id);
  const detail = store.detail('b26');
  assert.equal(detail.comments.at(-1)?.imageCount, 5);
  assert.equal(detail.comments.at(-1)?.fileCount, 1);
  assert.doesNotMatch(JSON.stringify(detail), /업무기준|별도보관자료|base64/);
  assert.equal(store.list({ q: '별도보관자료' }).total, 0);
  const comment = '/comments/' + note.commentId;
  const filePath = path + comment + '/files';
  assert.equal((await fetch(filePath, { headers: client })).status, 401);
  assert.equal((await fetch(api + '/posts/other' + comment + '/files', { headers })).status, 404);
  const response = await fetch(filePath, { headers });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { files });
  assert.deepEqual(await (await fetch(path + comment + '/images', { headers })).json(), images);
});

test('파일을 한 번만 연결하고 재시작 시 만료 자료는 삭제하며 후속 업무에는 본문을 넘기지 않는다', (t) => {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'chat-documents-'));
  const database = join(dir.path, 'office.sqlite');
  let store = new Store(database);
  const db = new DatabaseSync(database);
  t.after(() => {
    db.close();
    store.close();
    dir.remove();
  });
  const post = store.detail('b26');
  const reportId = post.comments.find((c) => c.kind === 'report')!.id;
  const original = store.stageChatImages(post.id, { images: [image] });
  const parent = store.comment('parent', post.id, '기존 이미지', reportId, original.id);
  const upload = store.stageChatImages(post.id, { files });
  const submit = () => store.comment('reply', post.id, '파일 첨부', parent.commentId, upload.id);
  const saved = submit();
  const expired = store.stageChatImages(post.id, { files });
  db.prepare('UPDATE chat_images SET expiresAt=0 WHERE id=?').run(expired.id);
  const before = store.detail(post.id);
  assert.equal(before.comments.at(-1)?.imageCount, undefined);
  assert.equal(before.comments.at(-1)?.fileCount, 1);
  store.close();
  store = new Store(database, false);
  assert.deepEqual(submit(), saved);
  for (const id of [expired.id, upload.id])
    assert.throws(() => store.comment(randomUUID(), post.id, '재사용', undefined, id), {
      statusCode: 409,
    });
  assert.equal(db.prepare('SELECT id FROM chat_images WHERE id=?').get(expired.id), undefined);
  assert.deepEqual(store.detail(post.id), before);
  assert.deepEqual(store.commentImages(post.id, parent.commentId!), [image]);
  assert.deepEqual(store.commentFiles(post.id, parent.commentId!), []);
  assert.deepEqual(store.commentImages(post.id, saved.commentId!), []);
  assert.deepEqual(store.commentFiles(post.id, saved.commentId!), files);
  const result = store.followUp('follow', post.id, {
    mode: 'analysis',
    instruction: '검토 요청',
    reportId,
    expectedRound: post.round,
    expectedVersion: post.version,
    chatImagesId: store.stageChatImages(post.id, { files }).id,
  });
  assert.deepEqual(store.commentFiles(post.id, result.commentId!), files);
  assert.doesNotMatch(JSON.stringify(store.run(result.runId!)), /업무기준|별도보관자료/);
});
