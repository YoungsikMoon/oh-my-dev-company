import assert from 'node:assert/strict';
import test from 'node:test';
import type { Board, Project } from '../packages/contracts/index.ts';
import type { Domain } from '../packages/contracts/domains.ts';
import {
  activeBoards,
  boardPath,
  channelGroups,
  domainOf,
  savedPlace,
  treeMove,
} from '../apps/web/src/domainView.ts';
import { startForm } from '../apps/web/src/newTaskForm.ts';
import { pendingTaskLabel } from '../apps/web/src/taskDrafts.ts';

const common = { archived: false, icon: 'folder', description: '', color: '#654321' };
const counts = { total: 0, running: 0, unread: 0, unreadReports: 0 };
function domain(id: string, position: number, archived = false): Domain {
  return {
    ...common,
    projectId: 'project',
    id,
    name: id,
    position,
    archived,
    instructions: '',
    roles: [],
    paths: [],
    tables: [],
    relatedIds: [],
    memories: [],
    skills: [],
    share: false,
  };
}
function board(id: string, position: number, domainId?: string, name = '일반 업무'): Board {
  return {
    ...common,
    ...counts,
    projectId: 'project',
    id,
    position,
    domainId,
    name,
    active: true,
    workflow: 'general',
    collaboration: '',
  };
}
const project: Project = {
  ...common,
  ...counts,
  id: 'project',
  version: 7,
  name: '사내 도구',
  members: [],
  folder: null,
  domains: [domain('게시판', 2), domain('설문', 0), domain('보관', 1, true), domain('자재', 3)],
  boards: [
    board('a', 0, '게시판'),
    board('b', 1),
    { ...board('c', 2, '설문'), unreadReports: 3 },
    { ...board('d', 3, '설문', '자동화'), running: 1 },
    board('e', 4, '설문', '결함 관리'),
    board('x', 5, '보관'),
    board('y', 6, '없는 도메인'),
    { ...board('z', 7, '설문'), active: false },
    { ...board('old', 8, '설문'), archived: true, unreadReports: 2 },
  ],
};

test('이전 표시 경로를 읽되 도메인 목록이 있을 때는 소속이 없는 채널을 제안하지 않는다', () => {
  const old = { ...project, domains: undefined, boards: [board('a', 0)] };
  assert.deepEqual(activeBoards(old), old.boards);
  assert.equal(boardPath(old, 'a'), '사내 도구 / 일반 업무');
  assert.deepEqual(
    channelGroups(project).map(({ domain, boards, running, unreadReports }) => [
      domain?.id,
      boards.map((b) => b.id),
      running,
      unreadReports,
    ]),
    [
      ['설문', ['c', 'd', 'e'], 1, 5],
      ['게시판', ['a'], 0, 0],
      ['자재', [], 0, 0],
    ],
  );
  assert.deepEqual(activeBoards({ ...project, archived: true }), []);
});

test('같은 업무가 여러 채널을 거치면 도메인에 집계된 건수를 우선 표시한다', () => {
  const boardCounts = { running: 1, unreadReports: 2 };
  const groups = channelGroups({
    ...project,
    boards: project.boards.map((b) => ({ ...b, domainCounts: boardCounts })),
  });
  assert.equal(groups[0].unreadReports, 2);
  assert.equal(groups[0].running, 1);
  assert.equal(groups[2].unreadReports, 0);
});

test('같은 이름의 채널을 새 업무와 재전송에서 구분하고 잘못된 범위의 대체 채널을 고르지 않는다', () => {
  assert.equal(startForm([project], 'project').boardId, 'c');
  assert.equal(startForm([project], 'project', undefined, '게시판').boardId, 'a');
  assert.equal(startForm([project], 'project', undefined, '설문').boardId, 'c');
  assert.equal(startForm([project], 'project', 'a', '설문').boardId, '');
  for (const id of ['보관', '없는 도메인', '자재']) {
    assert.equal(startForm([project], 'project', undefined, id).boardId, '');
  }
  assert.equal(boardPath(project, 'c'), '사내 도구 / 설문 / 일반 업무');
  assert.equal(
    pendingTaskLabel([project], { projectId: 'project', boardId: 'a', title: '검토' }),
    '사내 도구 / 게시판 / 일반 업무 · 검토',
  );
  assert.equal(domainOf(project, 'a')?.name, '게시판');
});

test('드래그와 메뉴 순서 이동은 같은 기준을 사용하고 보관된 도메인의 자리를 유지한다', () => {
  const order = treeMove(project, { type: 'domain', id: '설문' }, { type: 'domain', id: '게시판' });
  assert.deepEqual(order, { version: 7, op: 'order', ids: ['게시판', '보관', '설문', '자재'] });
  const cmd = { op: 'move', version: 7, targetId: '설문' };
  const move = (id: string, target: string) =>
    treeMove(project, { type: 'board', id }, { type: 'board', id: target });
  assert.deepEqual(move('c', 'd'), { ...cmd, boardId: 'c', beforeId: 'e' });
  assert.deepEqual(move('d', 'e'), { ...cmd, boardId: 'd' });
  assert.deepEqual(move('e', 'd'), { ...cmd, boardId: 'e', beforeId: 'd' });
  assert.deepEqual(move('a', 'd'), { ...cmd, boardId: 'a', beforeId: 'd' });
  assert.equal(move('b', 'd'), undefined);
  assert.equal(move('d', 'b'), undefined);
  assert.equal(move('c', 'c'), undefined);
  assert.equal(move('c', 'x'), undefined);
  assert.equal(project.boards[2].id, 'c');
});

test('도메인 이동은 채널 ID를 보존하며 프로젝트 직속과 외부 이동을 막는다', () => {
  const src = { type: 'board' as const, id: 'e' };
  const cmd = { op: 'move', version: 7, boardId: 'e' };
  assert.equal(treeMove(project, src, { type: 'project', id: 'project' }), undefined);
  assert.deepEqual(treeMove(project, src, { type: 'domain', id: '자재' }), {
    ...cmd,
    targetId: '자재',
  });
  assert.equal(treeMove(project, src, { type: 'project', id: '다른 프로젝트' }), undefined);
  for (const id of ['보관', '없는 도메인', '설문']) {
    assert.equal(treeMove(project, src, { type: 'domain', id }), undefined);
  }
  assert.equal(
    treeMove({ ...project, archived: true }, src, { type: 'domain', id: '자재' }),
    undefined,
  );
});

test('위치 기억은 필터와 대상을 복원하며 검색어, 설정, 변경 전 부모는 남기지 않는다', () => {
  const place = { project: 'p', domain: 'd', post: 'id', page: 2, status: 'approval' as const };
  assert.deepEqual(Object.fromEntries(savedPlace(place)), { ...place, page: '2' });
  assert.deepEqual(Object.fromEntries(savedPlace({ ...place, q: '민감한 검색어', edit: '설정' })), {
    project: 'p',
    domain: 'd',
    status: 'approval',
  });
  assert.equal(savedPlace({ ...place, board: 'b' }).has('domain'), false);
});
