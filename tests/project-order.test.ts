import assert from 'node:assert/strict';
import test from 'node:test';
import {
  projectSections,
  moveProject,
  orderedProjects,
  parseOrder,
} from '../apps/web/src/projectOrder.ts';

const projects = [
  { id: 'a', archived: false },
  { id: 'b', archived: true },
  { id: 'c', archived: false },
  { id: 'd', archived: false },
];

test('프로젝트 표시 순서를 저장하고 다시 읽어도 원본 배열과 보관 위치가 유지된다', () => {
  const moved = moveProject(projects, 'd', 'a');
  assert.deepEqual(moved, ['d', 'b', 'a', 'c']);
  const restored = orderedProjects(projects, parseOrder(JSON.stringify(moved)));
  assert.deepEqual(
    restored.filter((p) => !p.archived).map((p) => p.id),
    ['d', 'a', 'c'],
  );
  assert.deepEqual(moveProject(restored, 'd', 'c'), ['a', 'b', 'c', 'd']);
  assert.deepEqual(moveProject(restored, 'a', 'c'), ['d', 'b', 'c', 'a']);
  assert.deepEqual(
    projects.map((p) => p.id),
    ['a', 'b', 'c', 'd'],
  );
  assert.equal(restored[0], projects[3]);
});

test('즐겨찾기는 현재 순서를 따르고 보관·삭제 항목을 숨기며 복원 시 최신 이름으로 돌아온다', () => {
  const saved = parseOrder('["b","a","d","deleted","a",null]');
  const ordered = orderedProjects(projects, ['d', 'b', 'c', 'a']);
  assert.deepEqual(
    projectSections(ordered, saved).pinned.map((p) => p.id),
    ['d', 'a'],
  );
  const restored = ordered.map((p) =>
    p.id === 'b' ? { ...p, name: '복원한 프로젝트', archived: false } : p,
  );
  assert.deepEqual(projectSections(restored, saved).pinned, [
    restored[0],
    restored[1],
    restored[3],
  ]);
  assert.deepEqual(projectSections(ordered, parseOrder('broken')).pinned, []);
});

test('즐겨찾기에 고정한 프로젝트와 채널은 일반 목록에서 빠지고 해제하면 원래 자리로 돌아온다', () => {
  const list = projects.map((p) => ({ ...p, boards: [{ id: p.id + '-board' }] }));
  const { pinned, regular } = projectSections(list, ['d', 'c', 'b', 'd']);
  assert.deepEqual(pinned, [list[2], list[3]]);
  assert.deepEqual(regular, [list[0]]);
  assert.equal(pinned[0].boards, list[2].boards);
  assert.deepEqual(projectSections(list, ['d']).regular, [list[0], list[2]]);
});

test('같은 섹션 안에서 이동하고 다른 섹션과 보관 항목의 자리는 유지한다', () => {
  const list = [...projects, { id: 'e', archived: false }, { id: 'f', archived: false }];
  const saved = ['a', 'b', 'd', 'f'];
  const moved = moveProject(list, 'f', 'a', saved);
  assert.deepEqual(moved, ['f', 'b', 'c', 'a', 'e', 'd']);
  const restored = orderedProjects(list, parseOrder(JSON.stringify(moved)));
  assert.deepEqual(
    projectSections(restored, saved).pinned.map((p) => p.id),
    ['f', 'a', 'd'],
  );
  assert.deepEqual(moveProject(restored, 'c', 'e', saved), ['f', 'b', 'e', 'a', 'c', 'd']);
  assert.equal(moveProject(restored, 'a', 'e', saved), null);
  assert.equal(moveProject(restored, 'e', 'a', saved), null);
  assert.equal(moveProject(restored, 'b', 'd', saved), null);
});

test('숨긴 프로젝트와 사라진 드래그 대상 및 제자리 이동은 순서를 저장하지 않는다', () => {
  for (const [a, b] of [
    ['b', 'a'],
    ['c', 'b'],
    ['a', 'a'],
    ['missing', 'c'],
    ['d', 'missing'],
  ]) {
    assert.equal(moveProject(projects, a, b), null);
  }
});

test('오래되거나 깨진 순서에서도 채널 소유 프로젝트는 한 번씩 표시되고 새 프로젝트는 끝에 붙는다', () => {
  const saved = parseOrder('["c","deleted","c",false,null,"a"]');
  const fresh = [...projects, { id: 'e', archived: false }];
  assert.deepEqual(
    orderedProjects(fresh, saved).map((p) => p.id),
    ['c', 'a', 'b', 'd', 'e'],
  );
  for (const raw of [null, 'not-json', '{}', '42']) {
    assert.deepEqual(orderedProjects(projects, parseOrder(raw)), projects);
  }
});
