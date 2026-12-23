import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { saveImages } from '../apps/server/chatImages.ts';
import { Store } from '../apps/server/store.ts';

const id = 'p-tools';

test('표시 순서만 바꿀 때는 동시 수정 버전만 증가하고 실행 권한 버전은 유지된다', (t) => {
  const { store, project, db, change } = fixture(t);
  const version = () =>
    db.prepare('SELECT version-orderChanges AS n FROM projects WHERE id=?').get(id)!.n;
  const domainId = change({
    op: 'create',
    items: [{ name: '설문', presets: [] }, { name: '회원' }],
  }).domainId!;
  const boardId = project().boards[0].id;
  const revision = version();
  change({ op: 'move', boardId, targetId: project().boards[0].domainId });
  change({
    op: 'order',
    ids: project()
      .domains!.map((d) => d.id)
      .reverse(),
  });
  store.configure('board-order', 'order', id, {
    version: project().version,
    ids: project()
      .boards.map((b) => b.id)
      .reverse(),
  });
  assert.equal(version(), revision);
  assert.equal(project().version, Number(revision) + 3);
  change({ op: 'move', boardId, targetId: domainId });
  assert.equal(version(), Number(revision) + 1);
  change({ op: 'move', boardId, targetId: domainId });
  assert.equal(version(), Number(revision) + 1);
  change({ op: 'remember', domainId, text: '변경 사항' });
  assert.equal(version(), Number(revision) + 2);
});
function fixture(t: TestContext) {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'domain-'));
  const file = join(dir.path, 'office.sqlite');
  const store = new Store(file, false);
  const db = new DatabaseSync(file);
  t.after(() => {
    db.close();
    store.close();
    dir.remove();
  });
  const project = () => store.projects().find((p) => p.id === id)!;
  const change = (command: object, key: string = randomUUID()) =>
    store.configure(key, 'domains', id, { version: project().version, ...command });
  const create = (boardId: string) =>
    store.create(randomUUID(), {
      boardId,
      projectId: id,
      title: '업무 예시',
      instruction: '분석해 주세요.',
      mode: 'analysis',
    });
  const finish = () => {
    let steps = 0;
    while (store.tick()) assert.ok(++steps < 200);
  };
  return { store, db, project, change, create, finish, file };
}

test('개별 업무 삭제는 모든 차수와 첨부·연결 지식만 정리하고 이전 요청의 재생성을 차단한다', (t) => {
  const { store, db, project, change, create, finish } = fixture(t);
  const domainId = change({ op: 'create', items: [{ name: '설문' }] }).domainId!;
  const boardId = project().boards.find((b) => b.domainId === domainId)!.id;
  const other = create(boardId);
  const input = {
    boardId,
    projectId: id,
    title: '삭제 대상',
    instruction: '점검',
    mode: 'analysis' as const,
  };
  const { postId } = store.create('initial', input);
  const confirm = () => {
    const task = store.detail(postId);
    return {
      expectedVersion: task.version,
      expectedRound: task.round,
      confirmNumber: task.number,
      expectedLastCommentId: task.comments.at(-1)?.id ?? null,
    };
  };
  const erase = (body: object, key = 'delete') => store.deletePost(key, postId, body);
  assert.throws(() => erase(confirm()), /진행 중/);
  finish();
  const first = confirm();
  const reportId = store.detail(postId).comments.find((c) => c.kind === 'report')!.id;
  store.read('read', reportId);
  const { runId } = store.followUp('follow', postId, {
    reportId,
    expectedVersion: first.expectedVersion,
    expectedRound: first.expectedRound,
    mode: 'analysis',
    instruction: '추가 검토',
  });
  assert.throws(() => erase(first), /진행 중/);
  finish();
  assert.throws(() => erase(first), /바뀌었/);
  change({ op: 'remember', domainId, postId, runId, text: '업무 연결 지식' });
  change({ op: 'remember', domainId, text: '직접 작성' });
  const second = confirm();
  const note = store.comment('note', postId, '첨부 내용');
  store.comment('reply', postId, '답글', note.commentId);
  saveImages(db, postId, ['attached'], note.commentId);
  saveImages(db, postId, ['staged']);
  assert.throws(() => erase(second), /바뀌었/);
  const latest = confirm();
  assert.throws(() => erase({ ...latest, expectedLastCommentId: null }), /바뀌었/);
  assert.throws(() => erase(latest, 'initial'), { statusCode: 409 });
  assert.equal(db.prepare('SELECT count(*) n FROM runs WHERE postId=?').get(postId)!.n, 2);
  assert.equal(db.prepare('SELECT count(*) n FROM chat_images WHERE postId=?').get(postId)!.n, 2);
  const keep = store.detail(other.postId);
  const result = erase(latest);
  assert.deepEqual(result, { deleted: true, postId, projectId: id, removedWorkspaces: 0 });
  assert.deepEqual(erase(latest), result);
  assert.throws(() => erase(latest, 'another-delete'), { statusCode: 404 });
  assert.throws(() => store.create('initial', input), { statusCode: 409 });
  assert.throws(() => store.detail(postId), { statusCode: 404 });
  assert.deepEqual(store.detail(other.postId), keep);
  for (const name of ['commands', 'events', 'comments', 'runs', 'chat_images', 'domain_memories'])
    assert.equal(
      db.prepare('SELECT 1 FROM ' + name + ' WHERE postId=?').get(postId),
      undefined,
      name,
    );
  assert.deepEqual(
    project()
      .domains!.find((d) => d.id === domainId)!
      .memories.map((m) => m.text),
    ['직접 작성'],
  );
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM project_commands').all()).includes(postId));
  assert.equal(db.prepare('PRAGMA foreign_key_check').get(), undefined);
});

test('일괄 생성·관련 도메인·프리셋을 한 번만 저장하고 누락된 링크와 다른 창의 변경은 거절한다', (t) => {
  const { store, project, change, file } = fixture(t);
  const input = {
    version: 1,
    op: 'create',
    items: [
      { name: '설문', relatedNames: ['회원'], paths: ['src/survey/'] },
      { name: '회원', presets: [] },
    ],
  };
  assert.equal(project().domains?.length, 1);
  assert.throws(() => change({ op: 'create', items: [input.items[0]] }), { statusCode: 404 });
  assert.throws(() => change({ op: 'create', items: [{ name: 'API' }, { name: 'api' }] }), {
    statusCode: 409,
  });
  assert.throws(() => change({ op: 'create', items: [{ name: '설문', paths: ['../개인'] }] }), {
    statusCode: 422,
  });
  assert.throws(() => change({ op: 'create', items: [{ name: '설문', parentId: '임의' }] }), {
    statusCode: 422,
  });
  const cursor = store.cursor();
  const saved = change(input, 'create-domains');
  assert.deepEqual(change(input, 'create-domains'), saved);
  assert.throws(() => change(input), { statusCode: 409 });
  assert.deepEqual(
    store.changes(cursor).map((c) => c.kind),
    ['project.changed'],
  );
  const [base, survey, member] = project().domains!;
  assert.equal(survey.id, saved.domainId);
  assert.equal(survey.share, false);
  assert.deepEqual(survey.paths, ['src/survey']);
  assert.deepEqual(survey.relatedIds, [member.id]);
  assert.deepEqual(
    project()
      .boards.filter((b) => b.domainId !== base.id)
      .map((b) => b.workflow),
    ['general'],
  );
  change({ op: 'order', ids: [member.id, survey.id, base.id] });
  assert.throws(() => change({ op: 'order', ids: [member.id] }), { statusCode: 422 });
  assert.throws(
    () =>
      change({
        op: 'update',
        domainId: survey.id,
        fields: { name: '새 이름', relatedIds: [survey.id] },
      }),
    { statusCode: 422 },
  );
  change({
    op: 'update',
    domainId: member.id,
    fields: { name: '사용자', instructions: '규칙', roles: ['qa'], skills: ['test'], share: true },
  });
  const again = new Store(file, false);
  try {
    const restored = again.projects().find((p) => p.id === id)!;
    assert.deepEqual(restored, project());
    assert.equal(restored.domains![0].name, '사용자');
    assert.deepEqual(restored.domains![0].roles, ['qa']);
  } finally {
    again.close();
  }
});

test('같은 부모의 이름만 중복을 막고 이동·삭제 시 기존 채널과 기록을 보존한다', (t) => {
  const { store, change, project, create, finish, db } = fixture(t);
  change({
    op: 'create',
    items: [
      { name: '설문', presets: ['general', 'analysis'] },
      { name: '게시판', relatedNames: ['설문'] },
      { name: '자재', presets: [] },
    ],
  });
  const [base, survey, board, material] = project().domains!;
  const [general, analysis] = project().boards.filter((b) => b.domainId === survey.id);
  const root = project().boards.find((b) => b.domainId === base.id)!;
  const work = create(general.id);
  const move = { op: 'move', boardId: general.id, targetId: material.id };
  assert.throws(() => change(move), { statusCode: 409 });
  assert.throws(() => change({ op: 'archive', domainId: survey.id, archived: true }), {
    statusCode: 409,
  });
  assert.equal(store.list({ projectId: id, domainId: survey.id, status: 'running' }).total, 1);
  finish();
  const detail = store.detail(work.postId);
  const run = store.run(work.runId!);
  const scope = { projectId: id, domainId: survey.id };
  assert.equal(store.list({ ...scope, status: 'unread' }).total, 1);
  assert.equal(store.list({ q: '설문' }).total, 1);
  assert.equal(store.list({ ...scope, boardId: analysis.id }).total, 0);
  assert.throws(() => store.list({ ...scope, boardId: root.id }), { statusCode: 404 });
  assert.throws(() => store.list({ domainId: survey.id }), { statusCode: 422 });
  assert.throws(() => change({ ...move, targetId: board.id }), { statusCode: 409 });
  assert.throws(() => change({ ...move, targetId: base.id }), { statusCode: 409 });
  assert.throws(() => change({ ...move, targetId: null }), { statusCode: 422 });
  assert.throws(() => change({ ...move, beforeId: root.id }), { statusCode: 404 });
  change({ op: 'move', boardId: analysis.id, targetId: survey.id, beforeId: general.id });
  assert.deepEqual(
    project()
      .boards.filter((b) => b.domainId === survey.id)
      .map((b) => b.id),
    [analysis.id, general.id],
  );
  change(move);
  assert.throws(() => store.detail(work.postId, scope), { statusCode: 404 });
  assert.throws(() => store.run(work.runId!, undefined, scope), { statusCode: 404 });
  assert.equal(store.list(scope).total, 0);
  assert.equal(store.list({ q: '자재' }).total, 1);
  assert.equal(store.list({ projectId: id }).total, 1);
  assert.deepEqual(store.detail(work.postId), detail);
  assert.deepEqual(store.run(work.runId!), run);
  const restore = { op: 'archive', domainId: material.id, archived: true };
  change(restore);
  assert.equal(store.list().total, 0);
  assert.equal(store.list({ projectId: id, domainId: material.id }).total, 1);
  assert.throws(() => create(general.id), { statusCode: 409 });
  change({ ...restore, archived: false });
  change({ ...move, targetId: survey.id });
  const remove = { op: 'delete', domainId: survey.id, targetId: material.id, confirmName: '설문' };
  assert.throws(() => change({ ...remove, confirmName: '실수' }), { statusCode: 422 });
  assert.throws(() => change({ ...remove, targetId: board.id }), { statusCode: 409 });
  assert.equal(project().boards.find((b) => b.id === analysis.id)!.domainId, survey.id);
  assert.throws(() => change({ ...remove, targetId: null }), { statusCode: 422 });
  change(remove);
  assert.equal(project().domains!.length, 3);
  assert.deepEqual(project().domains!.find((d) => d.id === board.id)!.relatedIds, []);
  assert.deepEqual(
    project()
      .boards.filter((b) => b.domainId === material.id)
      .map((b) => b.id),
    [analysis.id, general.id],
  );
  assert.deepEqual(store.detail(work.postId), detail);
  assert.equal(db.prepare('PRAGMA foreign_key_check').get(), undefined);
});

test('다른 프로젝트의 채널·도메인·지식 연결과 보관된 도메인의 우회 편집을 차단한다', (t) => {
  const { store, change, project, db } = fixture(t);
  const own = change({ op: 'create', items: [{ name: '설문' }] }).domainId!;
  const other = store.configure('other-group', 'domains', 'p-demo', {
    version: 1,
    op: 'create',
    items: [{ name: '설문' }],
  }).domainId!;
  const data = {
    name: '새 채널',
    active: true,
    archived: false,
    icon: 'folder',
    workflow: 'general',
    collaboration: '협업',
  };
  const add = (domainId: string | null, boardId?: string) =>
    store.configure(randomUUID(), 'boards', id, {
      version: project().version,
      ...data,
      domainId,
      ...(boardId ? { boardId } : {}),
    });
  const boardId = add(own).boardId!;
  assert.throws(() => add(null), { statusCode: 422 });
  add(project().domains![0].id);
  assert.throws(() => add(own), { statusCode: 409 });
  assert.throws(() => add(null, boardId), { statusCode: 409 });
  assert.throws(() => add(other), { statusCode: 404 });
  assert.throws(() => change({ op: 'move', boardId, targetId: other }), { statusCode: 404 });
  assert.throws(
    () => change({ op: 'update', domainId: own, fields: { name: '설문', relatedIds: [other] } }),
    { statusCode: 404 },
  );
  assert.throws(() => change({ op: 'remember', domainId: other, text: '연결 금지' }), {
    statusCode: 404,
  });
  assert.throws(
    () => db.prepare('UPDATE boards SET domainId=? WHERE id=?').run(other, boardId),
    /FOREIGN KEY/,
  );
  change({ op: 'archive', domainId: own, archived: true });
  assert.throws(() => add(own), { statusCode: 409 });
  assert.throws(() => change({ op: 'move', boardId, targetId: null }), { statusCode: 409 });
  change({ op: 'archive', domainId: own, archived: false });
  const root = project().boards.find((b) => b.workflow === 'bug')!;
  change({ op: 'move', boardId: root.id, targetId: own });
  change({ op: 'move', boardId: root.id, targetId: root.domainId });
  assert.equal(project().boards.find((b) => b.id === root.id)!.domainId, root.domainId);
});

test('근거 보고와 모의 실행 표시를 유지하고 오래된 지식은 재검토 대상으로 구분한다', (t) => {
  const { store, project, change, create, finish, db } = fixture(t);
  change({ op: 'create', items: [{ name: '설문' }, { name: '사용자', presets: [] }] });
  const [, a, b] = project().domains!;
  const boardId = project().boards.find((b) => b.domainId === a.id)!.id;
  const work = create(boardId);
  const save = {
    op: 'remember',
    domainId: a.id,
    postId: work.postId,
    runId: work.runId,
    text: '사용자 검토 결과',
  };
  assert.throws(() => change(save), { statusCode: 409 });
  finish();
  assert.throws(() => change({ ...save, domainId: b.id }), { statusCode: 409 });
  change(save);
  assert.throws(() => change(save), { statusCode: 409 });
  const memory = () => project().domains!.find((d) => d.id === a.id)!.memories[0];
  assert.equal(memory().title, '업무 예시');
  assert.equal(memory().synthetic, true);
  assert.equal(memory().stale, false);
  const memoryId = memory().id;
  db.prepare("INSERT INTO events(postId,kind,createdAt) VALUES(?,'delivery.applied',?)").run(
    work.postId,
    new Date().toISOString(),
  );
  assert.equal(memory().stale, true);
  change({ op: 'remember', domainId: a.id, memoryId, text: '반영 결과 재검토' });
  assert.equal(memory().stale, false);
  db.prepare("UPDATE domain_memories SET updatedAt='2001-01-01' WHERE id=?").run(memoryId);
  assert.equal(memory().stale, true);
  change({ op: 'remember', domainId: a.id, memoryId, text: '다시 확인' });
  assert.equal(memory().runId, work.runId);
  assert.equal(memory().stale, false);
  change({ op: 'move', boardId, targetId: b.id });
  assert.equal(memory().stale, true);
  assert.throws(() => change({ ...save, memoryId }), { statusCode: 409 });
  change({ op: 'forget', domainId: a.id, memoryId });
  assert.equal(memory(), undefined);
  change({ op: 'remember', domainId: a.id, text: '직접 작성' });
  const p = project();
  const archived = store.configure('archive-domain-project', 'settings', id, {
    version: p.version,
    name: p.name,
    color: p.color,
    icon: p.icon,
    archived: true,
  });
  store.configure('delete-domain-project', 'delete', id, {
    version: archived.version,
    confirmName: p.name,
  });
  assert.equal(db.prepare('SELECT 1 FROM domain_memories').get(), undefined);
  assert.equal(db.prepare('PRAGMA foreign_key_check').get(), undefined);
});

test('원본 반영 전에는 승인 대기 채널 이동·삭제와 보고서 지식 등록을 차단한다', (t) => {
  const { project, change, db, store } = fixture(t);
  const domainId = change({ op: 'create', items: [{ name: '게시판' }] }).domainId!;
  const boardId = project().boards.find((b) => b.domainId === domainId)!.id;
  const targetId = change({ op: 'create', items: [{ name: '설문', presets: [] }] }).domainId!;
  db.prepare(
    `INSERT INTO posts(id,projectId,boardId,title,instruction,mode,createdAt,updatedAt)
      VALUES ('p',?,?,'분석','분석','analysis','1','2')`,
  ).run(id, boardId);
  db.exec(`INSERT INTO runs(id,postId,round,instruction,mode,status,plan,createdAt,closedAt,settings)
      VALUES('first','p',1,'분석','analysis','succeeded',NULL,'0','1','{"live":{},"members":[]}'),
            ('r','p',2,'개발','development','succeeded','{"delivery":{}}','1','2','{"live":{},"members":[]}');
    INSERT INTO comments(id,postId,runId,kind,body,createdAt) VALUES('c','p','r','report','보고','2');`);
  const move = { op: 'move', boardId, targetId };
  const save = { op: 'remember', domainId, postId: 'p', runId: 'r', text: '반영 결과' };
  assert.equal(store.list({ projectId: id, domainId, status: 'approval' }).total, 1);
  assert.throws(() => change(move), { statusCode: 409 });
  assert.throws(() => change({ op: 'delete', domainId, targetId, confirmName: '게시판' }), {
    statusCode: 409,
  });
  assert.throws(() => change(save), { statusCode: 409 });
  db.exec(`UPDATE runs SET plan='{"delivery":{"appliedAt":"2026-01-01"}}' WHERE id='r'`);
  change(save);
  change(move);
  assert.equal(store.list({ projectId: id, domainId: targetId, status: 'approval' }).total, 0);
});
