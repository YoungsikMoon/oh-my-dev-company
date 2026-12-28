import assert from 'node:assert/strict';
import { mkdirSync, mkdtempDisposableSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { Store } from '../apps/server/store.ts';
import { channelPresets, toggleChannel } from '../apps/web/src/channelPresets.ts';
import {
  presets,
  type Board,
  type PostInput,
  type Project,
  type Role,
} from '../packages/contracts/index.ts';

function fixture(t: TestContext) {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'office-projects-'));
  const root = realpathSync.native(dir.path);
  const store = new Store(':memory:', false);
  t.after(() => {
    store.close();
    dir.remove();
  });
  function registration(name: string) {
    const path = join(root, name);
    mkdirSync(path);
    writeFileSync(join(path, 'AGENTS.md'), '테스트 프로젝트의 지침 예시', 'utf8');
    return {
      name,
      path,
      color: '#334455',
      icon: 'box',
      description: '로컬 모의 실행',
      presets: ['general', 'development'],
    };
  }
  function project(id: string) {
    return store.projects().find((p) => p.id === id)!;
  }
  function register(name = '물류 조회') {
    const result = store.configure('register-' + name, 'create', undefined, registration(name));
    return project(result.projectId);
  }
  function finish() {
    let turns = 0;
    while (store.tick()) assert.ok(++turns < 100, '회차가 종료되지 않았습니다.');
  }
  return { store, registration, register, project, finish };
}

function editBoard(board: Board) {
  const { id: boardId, name, description, icon, workflow, collaboration, active, archived } = board;
  return { boardId, name, description, icon, workflow, collaboration, active, archived };
}
function editProject(project: Project) {
  const { version, name, icon, description, color, archived } = project;
  return { version, name, icon, description, color, archived };
}
function employee(project: Project, role: Role) {
  return project.members.find((m) => m.role === role)!;
}
function post(board: Board, title = '분류 항목 검토'): PostInput {
  return {
    projectId: board.projectId,
    boardId: board.id,
    title,
    instruction: '작업 범위를 정리해 주세요.',
    mode: board.workflow === 'development' ? 'development' : 'analysis',
  };
}

test('채널 프리셋과 개별 선택이 등록 후에도 미리 본 순서와 협업 방식을 유지한다', (t) => {
  const { store, registration, project } = fixture(t);
  const expected = [
    ['general'],
    ['general', 'design', 'idea'],
    ['general', 'development', 'bug', 'analysis', 'design', 'idea'],
    ['general', 'bug', 'analysis'],
  ];
  assert.deepEqual(
    channelPresets.map((p) => p.channels),
    expected,
  );
  for (const { label, channels } of channelPresets) {
    const input = { ...registration(label), presets: channels };
    const result = store.configure(label, 'create', undefined, input);
    const { boards, domains } = project(result.projectId);
    assert.equal(domains?.length, 1);
    assert.equal(domains[0].share, false);
    assert.ok(boards.every((board) => board.domainId === domains[0].id));
    assert.deepEqual(
      boards.map(({ name, workflow, collaboration, icon }) => ({
        name,
        workflow,
        collaboration,
        icon,
      })),
      channels.map((workflow) => ({ ...presets[workflow], workflow })),
    );
  }

  const initial = channelPresets[3].channels;
  const custom = toggleChannel(toggleChannel(initial, 'general'), 'development');
  assert.deepEqual(custom, ['development', 'bug', 'analysis']);
  assert.deepEqual(initial, expected[3]);
  const result = store.configure('custom', 'create', undefined, {
    ...registration('직접 구성'),
    presets: custom,
  });
  assert.deepEqual(
    project(result.projectId).boards.map((b) => b.workflow),
    custom,
  );
  assert.deepEqual(toggleChannel(channelPresets[0].channels, 'general'), []);
});

test('실제 폴더를 한 번만 등록하고 설정 재전송과 오래된 창의 수정을 구분한다', (t) => {
  const { store, registration, project } = fixture(t);
  const payload = registration('매출 조회');
  const created = store.configure('register', 'create', undefined, payload);
  const p = project(created.projectId);
  assert.equal(p.version, 1);
  assert.deepEqual(
    p.boards.map((b) => b.name),
    ['일반 업무', '기능 개발'],
  );
  assert.equal(p.folder?.path, payload.path);
  assert.deepEqual(p.folder?.guides, ['AGENTS.md']);
  assert.deepEqual(
    p.boards.map((b) => b.workflow),
    payload.presets,
  );
  assert.ok(p.members.length > 0 && p.members.every((m) => m.projectId === p.id));
  assert.deepEqual(
    store.configure(
      'register',
      'create',
      undefined,
      Object.fromEntries(Object.entries(payload).reverse()),
    ),
    created,
  );
  const cursor = store.cursor();
  assert.deepEqual(store.configure('register', 'create', undefined, payload), created);
  assert.throws(
    () => store.configure('register', 'create', undefined, { ...payload, color: '#112233' }),
    { statusCode: 409 },
  );
  assert.throws(
    () => store.configure('same-path', 'create', undefined, { ...payload, name: '동일 경로' }),
    { statusCode: 409 },
  );
  assert.throws(
    () =>
      store.configure('same-name', 'create', undefined, {
        ...registration('다른 경로'),
        name: p.name,
      }),
    { statusCode: 409 },
  );
  assert.throws(
    () =>
      store.configure('repeat', 'create', undefined, {
        ...registration('중복 메뉴'),
        presets: ['general', 'general'],
      }),
    { statusCode: 422 },
  );
  assert.equal(store.cursor(), cursor);
  const update = { ...editProject(p), name: '국내 매출', icon: 'star', color: '#245fa5' };
  const saved = store.configure('update', 'settings', p.id, update);
  assert.deepEqual(store.configure('update', 'settings', p.id, update), saved);
  assert.throws(() => store.configure('stale', 'settings', p.id, editProject(p)), {
    statusCode: 409,
  });
  assert.deepEqual(editProject(project(p.id)), { ...update, version: 2 });
  assert.deepEqual(
    store.changes(cursor).map(({ kind, projectId }) => ({ kind, projectId })),
    [{ kind: 'project.changed', projectId: p.id }],
  );
});

test('맞춤 채널을 추가·정렬·보관하고 마지막 활성 메뉴를 보호한다', (t) => {
  const { store, register, project } = fixture(t);
  const {
    id,
    boards: [general, development],
  } = register();
  const extra = {
    name: '사용자 제안',
    description: '현장 의견',
    icon: 'light',
    workflow: 'idea',
    collaboration: '기획 후 제안 검토',
    active: true,
    archived: false,
  };
  assert.throws(() => store.configure('no-parent', 'boards', id, { ...extra, version: 1 }), {
    statusCode: 422,
  });
  const added = store.configure('add', 'boards', id, {
    ...extra,
    domainId: general.domainId,
    version: 1,
  });
  const ids = [added.boardId!, development.id, general.id];
  store.configure('sort', 'order', id, { ids, version: added.version });
  const sorted = project(id);
  assert.deepEqual(
    sorted.boards.map((b) => b.id),
    ids,
  );
  assert.deepEqual(
    sorted.boards.map((b) => b.position),
    [0, 1, 2],
  );
  assert.deepEqual(editBoard(sorted.boards[0]), { ...extra, boardId: added.boardId });
  const archive = { ...editBoard(sorted.boards[0]), name: '제품 제안', archived: true };
  store.configure('archive', 'boards', id, { ...archive, version: sorted.version });
  assert.throws(
    () =>
      store.configure('duplicate', 'boards', id, {
        ...extra,
        domainId: general.domainId,
        name: archive.name,
        version: 4,
      }),
    { statusCode: 409 },
  );
  assert.throws(() => store.create('archived', post(sorted.boards[0])), { statusCode: 409 });
  store.configure('disable', 'boards', id, { ...editBoard(general), version: 4, active: false });
  assert.throws(() => store.create('disabled', post(general)), { statusCode: 409 });
  for (const patch of [{ active: false }, { archived: true }]) {
    assert.throws(
      () =>
        store.configure('last', 'boards', id, { ...editBoard(development), version: 5, ...patch }),
      { statusCode: 409 },
    );
  }
  store.configure('restore', 'boards', id, { ...archive, version: 5, archived: false });
  const restored = project(id).boards[0];
  assert.equal(restored.name, archive.name);
  const work = store.create('restored', post(restored));
  assert.equal(store.run(work.runId!).settings?.workflow, 'idea');
});

test('다른 프로젝트의 채널·직원과 위조한 권한을 설정에 사용할 수 없다', (t) => {
  const { store, register, project } = fixture(t);
  const p = register(),
    other = register('해외 물류');
  const a = p.boards[0],
    b = other.boards[0];
  const local = employee(p, 'dev'),
    foreign = employee(other, 'dev');
  assert.notEqual(local.id, foreign.id);
  const cursor = store.cursor();
  const save = (member: unknown) =>
    store.configure('member', 'members', p.id, { member, version: p.version });
  for (const member of [foreign, { ...local, projectId: other.id }, { ...local, role: 'lead' }]) {
    assert.throws(() => save(member), { statusCode: 404 });
  }
  for (const member of [
    { ...local, permissions: ['admin'] },
    { ...local, manager: 'dev' },
    { ...employee(p, 'pl'), manager: 'dev' },
    { ...employee(p, 'lead'), active: false },
  ]) {
    assert.throws(() => save(member), { statusCode: 422 });
  }
  assert.throws(() => store.configure('board', 'boards', p.id, { ...editBoard(b), version: 1 }), {
    statusCode: 404,
  });
  for (const ids of [[a.id, b.id], [a.id, a.id], [a.id]]) {
    assert.throws(() => store.configure('invalid-order', 'order', p.id, { ids, version: 1 }), {
      statusCode: 422,
    });
  }
  const mismatch = { projectId: p.id, boardId: b.id };
  assert.throws(() => store.list(mismatch), { statusCode: 404 });
  assert.throws(() => store.create('forged', { ...post(a), ...mismatch }), { statusCode: 404 });
  assert.throws(() => store.create('missing', { ...post(a), boardId: undefined }), {
    statusCode: 404,
  });
  assert.equal(store.cursor(), cursor);
  assert.deepEqual(project(p.id), p);
  const updated = {
    ...local,
    name: '유진',
    position: '개발 책임자',
    manager: 'lead',
    instructions: '변경 범위 확인',
    skills: ['검토', '검토', '분석'],
  };
  save(updated);
  assert.deepEqual(employee(project(p.id), 'dev'), { ...updated, skills: ['검토', '분석'] });
  assert.deepEqual(project(other.id), other);
  const work = store.create('local', post(a));
  assert.throws(() => store.detail(work.postId, mismatch), { statusCode: 404 });
  assert.throws(() => store.run(work.runId!, undefined, { projectId: other.id }), {
    statusCode: 404,
  });
  assert.throws(() => store.run(work.runId!, undefined, { postId: 'other' }), { statusCode: 404 });
  assert.throws(() => store.create('member', post(a)), { statusCode: 409 });
  assert.throws(() => store.configure('local', 'settings', p.id, editProject(project(p.id))), {
    statusCode: 409,
  });
});

test('진행 중인 업무는 채널·프로젝트를 닫을 수 없고 보관 후에도 기존 기록은 유지된다', (t) => {
  const { store, register, project, finish } = fixture(t);
  const p = register(),
    board = p.boards[0];
  const work = store.create('work', post(board));
  const closeBoard = { ...editBoard(board), archived: true, version: 1 };
  const closeProject = { ...editProject(p), archived: true };
  assert.throws(() => store.configure('board', 'boards', p.id, closeBoard), { statusCode: 409 });
  assert.throws(
    () => store.configure('off', 'boards', p.id, { ...closeBoard, archived: false, active: false }),
    { statusCode: 409 },
  );
  assert.throws(() => store.configure('project', 'settings', p.id, closeProject), {
    statusCode: 409,
  });
  assert.equal(project(p.id).running, 1);
  finish();
  store.configure('board', 'boards', p.id, closeBoard);
  assert.equal(store.list().total, 0);
  assert.throws(() => store.comment('reply', work.postId, '보관된 채널'), { statusCode: 409 });
  assert.equal(store.run(work.runId!).status, 'succeeded');
  store.configure('open', 'boards', p.id, { ...closeBoard, archived: false, version: 2 });
  assert.equal(store.list().total, 1);
  store.configure('project', 'settings', p.id, { ...closeProject, version: 3 });
  assert.equal(store.list().total, 0);
  assert.throws(() => store.create('closed', post(board)), { statusCode: 409 });
  assert.throws(
    () => store.configure('member', 'members', p.id, { member: p.members[0], version: 4 }),
    { statusCode: 409 },
  );
  store.configure('restore', 'settings', p.id, { ...editProject(p), version: 4 });
  assert.equal(store.list().items[0].id, work.postId);
});

test('공개 활동과 최신 회차 배정만 목록에 표시하고 상태 필터와 정렬을 페이지 전체에 적용한다', (t) => {
  const { store, project } = fixture(t);
  const p = project('p-demo');
  const channel = p.boards.find((b) => b.workflow === 'development')!;
  const scope = { projectId: p.id, boardId: channel.id };
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 0, 1) });
  const first = store.create('first', post(channel));
  const queued = store.list({ ...scope, status: 'queued' }).items[0];
  assert.deepEqual(queued.assignees, []);
  assert.equal(queued.preview, queued.instruction);
  assert.equal(queued.previewAt, queued.createdAt);
  assert.equal(queued.waitingForAnswer, false);
  const assignee = employee(p, 'lead').id;
  assert.equal(store.list({ ...scope, assignee }).total, 0);
  assert.ok(store.tick());
  const assigned = store.list({ ...scope, assignee }).items[0];
  assert.deepEqual(
    assigned.assignees.map((m) => m.id),
    [assignee],
  );
  assert.deepEqual(Object.keys(assigned.assignees[0]).sort(), ['id', 'name', 'position', 'role']);
  const phases: string[] = [];
  while (store.tick()) {
    const {
      items: [item],
      statusCounts,
    } = store.list({ ...scope, assignee });
    assert.equal(statusCounts.review, Number(item.reviewing));
    assert.equal(statusCounts.rework, Number(item.reworking));
    const phase = item.reviewing ? 'review' : item.reworking ? 'rework' : '';
    if (phase && phase !== phases.at(-1)) {
      phases.push(phase);
      assert.equal(store.list({ ...scope, status: phase }).items[0].id, first.postId);
    }
  }
  assert.deepEqual(phases, ['review', 'rework', 'review']);
  const closed = store.list({ ...scope, status: 'pendingReview' }).items[0];
  assert.equal(store.list({ ...scope, status: 'succeeded' }).total, 0);
  assert.equal(closed.approvalPending, false);
  assert.equal(closed.reworking, false);
  assert.equal(closed.reviewing, false);
  assert.equal(closed.preview, store.detail(first.postId).comments[0].body.slice(0, 200));
  t.mock.timers.tick(1000);
  const second = store.create('second', post(channel));
  t.mock.timers.tick(1000);
  store.comment('latest', first.postId, '공개 댓글');
  const page = { ...scope, limit: 1 };
  const latest = store.list(page).items[0];
  assert.equal(latest.id, first.postId);
  assert.equal(latest.preview, '공개 댓글');
  assert.equal(latest.previewAt, latest.updatedAt);
  assert.equal(store.list({ ...page, offset: 1 }).items[0].id, second.postId);
  assert.equal(store.list({ ...page, sort: 'created' }).items[0].id, second.postId);
  assert.equal(store.list({ ...page, sort: 'created', offset: 1 }).items[0].id, first.postId);
  assert.equal(store.list({ ...page, sort: 'created', assignee }).total, 1);
  assert.equal(store.list({ ...page, assignee: employee(project('p-tools'), 'lead').id }).total, 0);
  assert.throws(() => store.list({ status: 'constructor' }), { statusCode: 422 });
  assert.throws(() => store.list({ sort: 'invalid' }), { statusCode: 422 });
});

test('진행 중 조직 변경은 다음 회차부터 반영하고 같은 보고에 대한 동시 추가 지시는 한 건만 남긴다', (t) => {
  const { store, register, finish } = fixture(t);
  const p = register(),
    board = p.boards[1];
  const payload = { ...post(board), criteria: '목록 유지', restrictions: '배포 제외' };
  const first = store.create('first', payload);
  const initial = store.run(first.runId!).settings!;
  assert.equal(initial.workflow, 'development');
  assert.equal(initial.criteria, payload.criteria);
  assert.equal(initial.restrictions, payload.restrictions);
  const lead = employee(p, 'lead');
  store.configure('lead', 'members', p.id, {
    version: 1,
    member: { ...lead, name: '새 이사', position: '총괄' },
  });
  store.configure('dev', 'members', p.id, {
    version: 2,
    member: { ...employee(p, 'dev'), active: false },
  });
  store.configure('board', 'boards', p.id, {
    version: 3,
    ...editBoard(board),
    name: '개선 요청',
    collaboration: '기획과 구현 검토',
  });
  finish();
  const original = store.run(first.runId!);
  assert.deepEqual(original.settings, initial);
  assert.ok(original.events.some((e) => e.attempt?.role === 'dev'));
  const detail = store.detail(first.postId);
  const report = detail.comments.find((c) => c.kind === 'report')!;
  assert.equal(report.leadName, lead.name);
  assert.equal(detail.assignees.find((m) => m.id === lead.id)?.name, lead.name);
  assert.equal(store.list({ assignee: employee(p, 'dev').id }).total, 1);
  const follow = {
    reportId: report.id,
    expectedRound: detail.round,
    expectedVersion: detail.version,
    instruction: '모바일 흐름도 확인해 주세요.',
    mode: 'development' as const,
    criteria: '화면 이동 점검',
    restrictions: '읽기 범위 고정',
  };
  const second = store.followUp('follow', first.postId, follow);
  assert.equal(store.detail(first.postId).preview, follow.instruction);
  assert.equal(store.list({ assignee: employee(p, 'dev').id }).total, 0);
  const after = store.cursor();
  assert.deepEqual(store.followUp('follow', first.postId, follow), second);
  assert.throws(() => store.followUp('duplicate', first.postId, follow), { statusCode: 409 });
  assert.throws(
    () => store.followUp('follow', first.postId, { ...follow, criteria: '다른 요청' }),
    { statusCode: 409 },
  );
  assert.equal(store.cursor(), after);
  finish();
  const latest = store.run(second.runId!);
  assert.equal(latest.round, 2);
  assert.equal(latest.settings?.boardName, '개선 요청');
  assert.equal(latest.settings?.collaboration, '기획과 구현 검토');
  assert.equal(latest.settings?.criteria, follow.criteria);
  assert.equal(latest.settings?.restrictions, follow.restrictions);
  assert.ok(!latest.settings?.members.some((m) => m.role === 'dev'));
  assert.ok(!latest.events.some((e) => e.attempt?.role === 'dev'));
  assert.ok(latest.events.some((e) => e.attempt?.role === 'front'));
  const updated = store.detail(first.postId);
  assert.deepEqual(
    updated.comments.map((c) => c.kind),
    ['report', 'instruction', 'report'],
  );
  assert.equal(updated.comments[2].leadName, '새 이사');
  assert.equal(updated.comments[2].leadPosition, '총괄');
  assert.equal(updated.assignees.find((m) => m.id === lead.id)?.name, '새 이사');
  const totals = store.projects().find((entry) => entry.id === p.id)!;
  assert.equal(totals.total, 1);
  assert.equal(totals.unread, 1);
  assert.equal(totals.unreadReports, 2);
  assert.equal(totals.boards[1].unreadReports, 2);
  assert.equal(updated.criteria, payload.criteria);
  assert.deepEqual(store.run(first.runId!), original);
  assert.equal(store.list({ projectId: p.id }).counts.unread, 1);
  store.read('mark-first', report.id);
  assert.equal(store.projects().find((entry) => entry.id === p.id)?.unreadReports, 1);
  assert.equal(store.list({ projectId: p.id }).counts.unread, 1);
  store.read('mark-second', updated.comments[2].id);
  assert.equal(store.list({ projectId: p.id }).counts.unread, 0);
  store.configure('qa', 'members', p.id, {
    version: 4,
    member: { ...employee(p, 'qa'), active: false },
  });
  const cursor = store.cursor();
  assert.throws(() => store.create('no-qa', payload), { statusCode: 409 });
  assert.equal(store.cursor(), cursor);
  assert.equal(store.list({ projectId: p.id }).total, 1);
});

test('한글·이모지·특수문자 검색은 업무와 댓글을 중복 집계하지 않고 채널 범위 안에서 페이지를 나눈다', (t) => {
  const { store, register, project, finish } = fixture(t);
  const p = register(),
    other = register('고객 지원');
  const [a, b] = p.boards;
  const term = '긴급🧩_100%';
  const scope = { projectId: p.id, boardId: a.id };
  const completed = store.create('a1', post(a, term + ' 처리'));
  store.comment('echo', completed.postId, term);
  finish();
  const stopped = store.create('a2', { ...post(a), instruction: '원인 확인 ' + term });
  const stop = store.cancel('cancel', stopped.runId!);
  store.read('read', stop.commentId!);
  const running = store.create('a3', post(a));
  store.comment('comment', running.postId, term);
  store.create('near', post(a, '긴급🧩-1000'));
  store.create('b1', post(b, term));
  store.create('other', post(other.boards[0], term));
  const filter = { ...scope, q: '  ' + term + '  ' };
  const found = store.list(filter);
  assert.deepEqual(found.counts, { all: 3, running: 1, done: 2, unread: 1, stopped: 1 });
  assert.equal(found.total, 3);
  assert.deepEqual(
    new Set(found.items.map((p) => p.id)),
    new Set([completed.postId, stopped.postId, running.postId]),
  );
  const first = store.list({ ...filter, limit: 2 });
  const next = store.list({ ...filter, offset: 2, limit: 2 });
  assert.equal(first.total, 3);
  assert.equal(next.total, 3);
  assert.deepEqual([...first.items, ...next.items], found.items);
  assert.deepEqual(store.list({ ...filter, offset: 3 }).items, []);
  assert.equal(store.list({ ...filter, status: 'stopped' }).items[0].id, stopped.postId);
  assert.equal(store.list({ ...filter, status: 'unread' }).items[0].id, completed.postId);
  assert.equal(store.list({ ...filter, status: 'running' }).items[0].id, running.postId);
  assert.equal(store.list({ projectId: p.id, q: term }).total, 4);
  assert.equal(store.list({ q: term }).total, 5);
  const summary = project(p.id);
  assert.equal(summary.running, 3);
  assert.equal(summary.unread, 1);
  assert.deepEqual(
    summary.boards.map((b) => [b.running, b.unread]),
    [
      [2, 1],
      [1, 0],
    ],
  );
  assert.equal(project(other.id).running, 1);
});
test('이전 화면의 채널 생략 요청도 변경된 프로젝트의 직원 설정을 따른다', (t) => {
  const { store, project } = fixture(t);
  const p = project('p-demo');
  store.configure('disable', 'members', p.id, {
    version: p.version,
    member: { ...employee(p, 'qa'), active: false },
  });
  const legacy = post(p.boards[0]);
  delete legacy.boardId;
  assert.throws(() => store.create('old-client', legacy), { statusCode: 409 });
});
