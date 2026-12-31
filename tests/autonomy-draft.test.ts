import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autonomyDraft, editAutonomy, recommendAutonomy } from '../apps/web/src/autonomyDraft.ts';
import { inheritedAutonomy, isAutonomyPolicy } from '../packages/contracts/ai.ts';

test('동의 전에는 수동 방식이며 권장 항목은 상속과 원본 자동 반영을 허용하지 않는다', () => {
  const initial = autonomyDraft();
  const recommended = recommendAutonomy(initial);
  assert.ok(isAutonomyPolicy(recommended));
  assert.equal(Object.values(initial).some(Boolean), false);
  assert.equal(inheritedAutonomy(recommended), undefined);
  assert.equal(recommended.apply, false);
  assert.ok(recommended.enabled && recommended.share && recommended.discover);
  assert.ok(recommended.parallel && recommended.repair && recommended.review && recommended.commit);
  const inherited = editAutonomy(recommended, 'inherit', true, false);
  assert.deepEqual(inheritedAutonomy(inherited), inherited);
  assert.equal(inherited.apply, false);
});

test('프로젝트 권장 선택은 전역 제한을 지키고 해제된 프로젝트의 원본 반영을 복원하지 않는다', () => {
  const global = {
    ...recommendAutonomy(autonomyDraft()),
    parallel: false,
    repair: false,
    apply: true,
    inherit: true,
  };
  const disabled = { ...global, enabled: false, inherit: false };
  const local = recommendAutonomy(autonomyDraft(disabled), global);
  assert.equal(local.parallel, false);
  assert.equal(local.repair, false);
  assert.equal(local.apply, false);
  assert.equal(local.inherit, false);
  assert.ok(local.enabled && local.share && local.review && local.commit);
  assert.equal(disabled.apply, true);
});

test('필수 권한 해제는 자동 반영을 해제하고 상속 프로젝트의 철회 표시는 유지한다', () => {
  const granted = { ...recommendAutonomy(autonomyDraft()), inherit: true, apply: true };
  for (const key of ['enabled', 'share', 'review', 'commit'] as const) {
    const revoked = editAutonomy(granted, key, false, true);
    assert.equal(revoked.apply, false);
    assert.equal(revoked.inherit, true);
    assert.equal(editAutonomy(revoked, key, true, true).apply, false);
  }
  for (const key of ['enabled', 'share', 'discover'] as const) {
    const revoked = editAutonomy(granted, key, false, false);
    assert.equal(revoked.inherit, false);
  }
});
