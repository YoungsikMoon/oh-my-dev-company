import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { OwnerProject } from '../packages/contracts/owner.ts';
import { ownerProjectTarget } from '../apps/web/src/ownerModel.ts';
import { codexSetup, mayRequestConnection } from '../apps/web/src/codexSetup.ts';

const project: OwnerProject = {
  id: 'p-project',
  name: '예시 프로젝트',
  decisions: 0,
  progress: 0,
  completed: 2,
  total: 2,
};
test('현황에서 처리할 업무가 남은 프로젝트는 판단과 진행 화면부터 연다', () => {
  for (const active of [{ decisions: 1 }, { progress: 1 }]) {
    assert.deepEqual(ownerProjectTarget({ ...project, total: 4, ...active }), {
      owner: 'overview',
      project: project.id,
    });
  }
});
test('완료한 업무만 남은 프로젝트를 열면 빈 현황 대신 완료한 업무가 보인다', () => {
  assert.deepEqual(ownerProjectTarget(project), { owner: 'completed', project: project.id });
});
test('기타 상태를 숨기지 않으며 빈 프로젝트는 일반 목록에서 연다', () => {
  for (const [total, completed] of [
    [2, 1],
    [1, 0],
    [0, 0],
  ]) {
    assert.deepEqual(ownerProjectTarget({ ...project, total, completed }), { project: project.id });
  }
});
test('검사 도구가 없으면 ZIP 복구 방법과 소스 빌드 위치를 구분하고 연결을 계속 차단한다', () => {
  const local = {
    state: 'checked',
    windowsX64: true,
    supportedVersions: 'mock',
    installation: 'helper',
    isolation: 'skipped',
  } as const;
  const state = codexSetup(local, null);
  assert.equal(state.step, 'build');
  assert.match(state.summary, /ZIP.*새 폴더.*omdc\.exe.*OMDC 소스 폴더.*npm\.cmd run build/);
  assert.doesNotMatch(state.summary, /프로젝트 폴더에서/);
  assert.equal(mayRequestConnection('login', local, null, 1), false);
});
