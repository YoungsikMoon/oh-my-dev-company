import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { Store } from '../apps/server/store.ts';
import { treeMove, moveDraftNotice } from '../apps/web/src/domainView.ts';

function fixture(t: TestContext) {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'draft-scope-'));
  const file = join(temp.path, 'office.sqlite');
  const store = new Store(file, false),
    db = new DatabaseSync(file);
  t.after(() => {
    db.close();
    store.close();
    temp.remove();
  });
  const id = 'p-demo';
  const project = () => store.projects().find((p) => p.id === id)!;
  const change = (command: object) =>
    store.configure(randomUUID(), 'domains', id, { ...command, version: project().version });
  change({
    op: 'create',
    items: [
      { name: '원래 위치', presets: ['general', 'analysis'] },
      { name: '새 위치', presets: [] },
    ],
  });
  const [, source, target] = project().domains!;
  const channels = project().boards.filter((b) => b.domainId === source.id);
  const draft = (scope: object, text: string, projectId = id) => {
    const read = () => store.drafts(projectId, randomUUID(), { op: 'read', scope });
    const save = (revision: number) =>
      store.drafts(projectId, randomUUID(), { op: 'save', scope, text, revision });
    store.drafts(projectId, randomUUID(), {
      op: 'prepare',
      scope,
      requestKey: randomUUID(),
      revision: 0,
      text,
    });
    return {
      scope,
      read,
      kept: () => {
        assert.equal(read().text, text);
        assert.equal(read().uncertain, true);
      },
      cleared: (expectedRevision = 2) => {
        const current = read();
        assert.equal(current.text, undefined);
        assert.equal(current.uncertain, undefined);
        assert.equal(current.revision, expectedRevision);
        assert.throws(() => save(1), { statusCode: 409 });
      },
    };
  };
  function samples(index: number) {
    const boardId = channels[index].id;
    const { postId } = store.create(randomUUID(), {
      projectId: id,
      boardId,
      mode: 'analysis',
      title: '저장된 업무',
      instruction: '합성 자료만 검토',
    });
    for (let n = 0; store.tick(); n++) assert(n < 200);
    const history = store.detail(postId).comments;
    const parentId = history.at(-1)!.id;
    const task = draft({ kind: 'task', boardId, domainId: source.id }, '지시 ' + index);
    const comment = draft({ kind: 'comment', postId }, '댓글 ' + index);
    const reply = draft({ kind: 'comment', postId, parentId }, '답글 ' + index);
    return {
      boardId,
      task,
      comment,
      reply,
      historyKept: () => assert.deepEqual(store.detail(postId).comments, history),
    };
  }
  const root = draft({ kind: 'task' }, '프로젝트 지시');
  const domain = draft({ kind: 'task', domainId: source.id }, '도메인 지시');
  const unrelated = draft({ kind: 'task' }, '다른 프로젝트 지시', 'p-tools');
  return { id, db, store, temp, project, change, source, target, samples, root, domain, unrelated };
}

test('다른 도메인으로 옮기는 채널만 경고하고 같은 도메인의 순서 변경과 실패한 이동은 초안을 보존한다', (t) => {
  const f = fixture(t),
    first = f.samples(0),
    sibling = f.samples(1);
  const source = { type: 'board' as const, id: first.boardId };
  const order = treeMove(f.project(), source, { type: 'board', id: sibling.boardId })!;
  assert.equal(moveDraftNotice(f.project(), order), undefined);
  f.change(order);
  assert.throws(() =>
    f.change({ op: 'move', boardId: first.boardId, targetId: f.source.id, beforeId: 'unknown' }),
  );
  first.task.kept();
  first.comment.kept();
  first.reply.kept();
  const move = treeMove(f.project(), source, { type: 'domain', id: f.target.id })!;
  assert.match(moveDraftNotice(f.project(), move)!, /미전송.*삭제/);
  f.change(move);
  assert.throws(first.task.read, { statusCode: 404 });
  const moved = { ...first.task.scope, domainId: f.target.id };
  assert.equal(f.store.drafts(f.id, randomUUID(), { op: 'read', scope: moved }).text, undefined);
  first.comment.cleared();
  first.reply.cleared();
  first.historyKept();
  assert.equal(first.comment.read().replyIds, undefined);
  sibling.task.kept();
  sibling.comment.kept();
  sibling.reply.kept();
  f.domain.kept();
  f.root.kept();
  f.unrelated.kept();
  f.change({ op: 'move', boardId: first.boardId, targetId: f.source.id });
  // Both moves increment the tombstone, so returning cannot revive a stale editor.
  first.task.cleared(3);
});

test('도메인 삭제 시 해당 도메인과 하위 채널의 미전송 글만 지우고 이동한 업무·대화는 유지한다', (t) => {
  const f = fixture(t),
    a = f.samples(0),
    b = f.samples(1);
  f.change({
    op: 'delete',
    domainId: f.source.id,
    confirmName: f.source.name,
    targetId: f.target.id,
  });
  assert.throws(f.domain.read, { statusCode: 404 });
  for (const item of [a, b]) {
    assert.throws(item.task.read, { statusCode: 404 });
    item.comment.cleared();
    item.reply.cleared();
    item.historyKept();
  }
  f.root.kept();
  f.unrelated.kept();
});

test('같은 폴더를 다시 저장해도 초안을 유지하며 연결 정보가 달라진 프로젝트만 모든 범위를 비운다', (t) => {
  const f = fixture(t),
    a = f.samples(0);
  // There is no folder-replacement API. Exercise the migration guard against
  // the disposable office database only, without touching any real directory.
  f.db.prepare('UPDATE projects SET folder=folder WHERE id=?').run(f.id);
  const affected = [f.root, f.domain, a.task, a.comment, a.reply];
  for (const item of affected) item.kept();
  f.db
    .prepare('UPDATE projects SET folder=? WHERE id=?')
    .run(JSON.stringify({ path: f.temp.path }), f.id);
  for (const item of affected) item.cleared();
  a.historyKept();
  f.unrelated.kept();
});
