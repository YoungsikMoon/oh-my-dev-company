import assert from 'node:assert/strict';
import test from 'node:test';
import type { Board, Project, Workflow } from '../packages/contracts/index.ts';
import { startForm, taskTargets } from '../apps/web/src/newTaskForm.ts';

function project(id: string): Project {
  const common = {
    description: '',
    icon: 'list',
    archived: false,
    total: 0,
    running: 0,
    unread: 0,
    unreadReports: 0,
  };
  function board(workflow: Workflow, position: number): Board {
    return {
      ...common,
      projectId: id,
      id: id + '-' + workflow,
      name: workflow,
      workflow,
      position,
      active: true,
      collaboration: '',
    };
  }
  return {
    ...common,
    id,
    name: id,
    version: 1,
    color: '#333333',
    folder: null,
    members: [],
    boards: [board('analysis', 0), board('development', 1)],
  };
}

test('새 업무의 기준이 없으면 여러 프로젝트 중 첫 번째를 임의로 선택하지 않는다', () => {
  const a = project('a');
  const b = project('b');
  for (const choices of [[], [a, b], [b, a]]) {
    const form = startForm(choices, '', '');
    assert.equal(form.projectId, '');
    assert.equal(form.boardId, '');
    assert.equal(form.mode, 'analysis');
  }
  const only = startForm([{ ...a, archived: true }, b]);
  assert.equal(only.projectId, 'b');
  assert.equal(only.boardId, 'b-analysis');
});

test('열린 업무의 프로젝트와 채널을 함께 지정하면 채널의 업무 유형과 실행 방식까지 이어받는다', () => {
  const form = startForm([project('a'), project('b')], 'b', 'b-development');
  assert.equal(form.projectId, 'b');
  assert.equal(form.boardId, 'b-development');
  assert.equal(form.workflow, 'development');
  assert.equal(form.mode, 'development');
  assert.equal(form.instruction, '');
});

test('프로젝트만 지정하면 첫 유효 채널을 고르고 지정한 채널이 사라지면 직접 선택하게 한다', () => {
  const a = project('a');
  const b = project('b');
  b.boards[0].active = false;
  assert.equal(startForm([a, b], 'b').boardId, 'b-development');
  for (const id of ['b-analysis', 'deleted', 'a-analysis']) {
    const form = startForm([a, b], 'b', id);
    assert.equal(form.projectId, 'b');
    assert.equal(form.boardId, '');
  }
  b.boards[0].active = true;
  b.boards[0].archived = true;
  assert.equal(startForm([a, b], 'b', 'b-analysis').boardId, '');
});

test('보관·삭제되거나 등록 가능한 채널이 없는 대상은 유일하게 남은 프로젝트로 바뀌지 않는다', () => {
  const a = project('a');
  const b = project('b');
  const c = project('c');
  b.archived = true;
  c.boards = [a.boards[0], { ...c.boards[0], active: false }];
  const choices = [b, c, a];
  assert.deepEqual(
    taskTargets(choices).map((t) => t.project.id),
    ['a'],
  );
  for (const id of ['b', 'c', 'removed']) {
    const form = startForm(choices, id);
    assert.equal(form.projectId, '');
    assert.equal(form.boardId, '');
  }
  assert.equal(startForm([a], undefined, 'removed').projectId, '');
});
