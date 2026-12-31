import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { Store } from '../apps/server/store.ts';
import { channelGroups } from '../apps/web/src/domainView.ts';
import { stateLabel } from '../apps/web/src/inboxModel.ts';

test('이관은 같은 업무의 조회 범위만 넓히고 도메인과 프로젝트 합계를 중복시키지 않는다', (t) => {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'routes-'));
  const file = join(dir.path, 'routes.sqlite');
  let store = new Store(file, false);
  const db = new DatabaseSync(file);
  t.after(() => {
    db.close();
    store.close();
    dir.remove();
  });
  const projectId = 'p-tools';
  const project = () => store.projects().find((p) => p.id === projectId)!;
  const change = (command: object) =>
    store.configure(randomUUID(), 'domains', projectId, { version: project().version, ...command });
  const [origin, one, two, ops] = project().boards;
  const domainId = change({ op: 'create', items: [{ name: '공동 검토', presets: [] }] }).domainId!;
  for (const board of [one, two]) change({ op: 'move', boardId: board.id, targetId: domainId });
  const { postId, runId } = store.create(randomUUID(), {
    boardId: origin.id,
    projectId,
    title: '이관',
    instruction: '업무 나누기',
    mode: 'analysis',
  });
  assert.ok(runId);
  let steps = 0;
  while (store.tick()) assert.ok(++steps < 200);
  const scope = { projectId, domainId, boardId: one.id };
  const foreign = store.projects().find((p) => p.id !== projectId)!.boards[0];
  const send = (seq: number, payload: object) =>
    db
      .prepare(
        "INSERT INTO events(postId,runId,kind,createdAt,seq,payload) VALUES(?,?,'attempt.finished','1',?,?)",
      )
      .run(postId, runId, seq, JSON.stringify(payload));
  const route = (boardId: string, area: string | null | undefined = domainId) => ({
    route: { boardId, domainId: area },
  });
  send(90, {
    deliveryRoute: route(ops.id, ops.domainId).route,
    add: [route(one.id, 'wrong'), route(foreign.id, foreign.domainId)],
  });
  assert.equal(store.list(scope).total, 0);
  assert.equal(db.prepare('SELECT count(*) n FROM task_routes').get()!.n, 0);
  assert.throws(() => store.detail(postId, scope));
  send(91, { add: [route(one.id), route(two.id), route(one.id)] });
  assert.equal(store.list(scope).items[0].boardId, origin.id);
  assert.equal(store.list({ projectId, domainId }).total, 1);
  assert.equal(store.list({ projectId, q: '공동 검토' }).total, 1);
  assert.equal(store.list({ projectId, boardId: ops.id }).total, 0);
  assert.equal(
    store.detail(postId, scope).comments.at(-1)?.id,
    store.detail(postId).comments.at(-1)?.id,
  );
  assert.equal(store.run(runId!, undefined, { ...scope, postId }).id, runId);
  assert.throws(() => store.run(runId!, undefined, { ...scope, boardId: origin.id }));
  assert.throws(() => store.detail(postId, { ...scope, boardId: origin.id }));
  assert.equal(project().unreadReports, 1);
  assert.equal(project().total, 1);
  assert.equal(channelGroups(project()).find((g) => g.domain?.id === domainId)?.unreadReports, 1);
  const stage = [route(ops.id, ops.domainId)];
  db.prepare("INSERT INTO github_runs VALUES(?,?,'checking',1,?)").run(
    runId,
    projectId,
    JSON.stringify({ stages: stage }),
  );
  assert.equal(store.list({ projectId, boardId: ops.id, status: 'running' }).total, 1);
  assert.equal(store.list({ ...scope, status: 'succeeded' }).total, 0);
  assert.equal(project().running, 1);
  assert.throws(
    () => change({ op: 'move', boardId: one.id, targetId: origin.domainId }),
    /진행 중/,
  );
  assert.equal(channelGroups(project()).find((g) => g.domain?.id === domainId)?.running, 1);
  assert.equal(stateLabel(store.detail(postId)), 'CI 확인 중');
  db.exec("UPDATE github_runs SET state='failed',data=json(data)");
  assert.equal(store.list({ ...scope, status: 'failed' }).total, 1);
  assert.equal(store.list({ ...scope, status: 'stopped' }).total, 1);
  assert.equal(project().running, 0);
  assert.equal(stateLabel(store.detail(postId)), 'GitHub·CI 실패');
  store.close();
  store = new Store(file, false);
  assert.deepEqual(store.detail(postId, scope).participantBoards, [one.id, two.id, ops.id].sort());
  change({ op: 'move', boardId: one.id, targetId: origin.domainId });
  assert.throws(() => store.detail(postId, scope));
  assert.equal(store.list({ projectId, boardId: one.id }).total, 1);
  assert.equal(store.list({ projectId, domainId }).total, 1);
  const task = store.detail(postId);
  store.deletePost(randomUUID(), postId, {
    expectedVersion: task.version,
    expectedRound: task.round,
    confirmNumber: task.number,
    expectedLastCommentId: task.comments.at(-1)?.id ?? null,
  });
  assert.equal(db.prepare('SELECT count(*) n FROM task_routes').get()!.n, 0);
});

test('이전 회차 채널은 기록만 유지하고 이번 회차에 다시 참여할 때 부하와 잠금을 갱신한다', (t) => {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'round-routes-'));
  const file = join(dir.path, 'routes.sqlite');
  let store = new Store(file, false);
  const db = new DatabaseSync(file);
  t.after(() => {
    db.close();
    store.close();
    dir.remove();
  });
  const projectId = 'p-tools';
  const project = () => store.projects().find((p) => p.id === projectId)!;
  const change = (command: object) =>
    store.configure(randomUUID(), 'domains', projectId, { version: project().version, ...command });
  const [origin, old, current] = project().boards;
  const domainId = change({ op: 'create', items: [{ name: '검토팀', presets: [] }] }).domainId!;
  for (const board of [old, current]) change({ op: 'move', boardId: board.id, targetId: domainId });
  const { postId, runId } = store.create(randomUUID(), {
    projectId,
    boardId: origin.id,
    title: '회차별 참여',
    instruction: '검토팀에 전달',
    mode: 'analysis',
  });
  const assign = (run: string, ...boards: string[]) =>
    db
      .prepare(
        "INSERT INTO events(postId,runId,kind,createdAt,seq,payload) VALUES(?,?,'task.assigned','1',90,?)",
      )
      .run(
        postId,
        run,
        JSON.stringify({ add: boards.map((boardId) => ({ route: { boardId, domainId } })) }),
      );
  let steps = 0;
  while (store.tick()) assert.ok(++steps < 200);
  assign(runId!, old.id, current.id);
  const task = store.detail(postId);
  const next = store.followUp(randomUUID(), postId, {
    reportId: task.comments.find((c) => c.kind === 'report')!.id,
    expectedRound: task.round,
    expectedVersion: task.version,
    instruction: '최초 채널에서만 재검토',
    mode: 'analysis',
  });
  store.close();
  store = new Store(file, false);
  const scope = { projectId, domainId };
  const running = (id: string) => project().boards.find((b) => b.id === id)!.running;
  const group = () => channelGroups(project()).find((g) => g.domain?.id === domainId)!;
  assert.equal(running(origin.id), 1);
  assert.equal(running(old.id), 0);
  assert.equal(group().running, 0);
  assert.equal(store.list(scope).total, 1);
  assert.equal(store.list(scope).counts.running, 0);
  assert.equal(store.list({ ...scope, boardId: old.id, status: 'running' }).total, 0);
  assert.equal(store.run(runId!, undefined, { ...scope, postId, boardId: old.id }).id, runId);
  assign(next.runId!, current.id, current.id);
  assert.equal(group().running, 1);
  assert.equal(group().unreadReports, 1);
  assert.equal(store.list({ ...scope, status: 'running' }).total, 1);
  assert.equal(running(current.id), 1);
  assert.equal(running(old.id), 0);
  assert.equal(project().running, 1);
  const archive = ({
    id: boardId,
    name,
    icon,
    description,
    workflow,
    collaboration,
    active,
  }: typeof old) =>
    store.configure(randomUUID(), 'boards', projectId, {
      boardId,
      name,
      icon,
      description,
      workflow,
      collaboration,
      active,
      archived: true,
      version: project().version,
    });
  assert.throws(() => archive(current), /진행 중/);
  assert.throws(
    () => change({ op: 'move', boardId: current.id, targetId: origin.domainId }),
    /진행 중/,
  );
  archive(old);
  change({ op: 'move', boardId: old.id, targetId: origin.domainId });
  assert.equal(store.list({ projectId, boardId: old.id }).total, 1);
});
