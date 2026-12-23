import test from 'node:test';
import assert from 'node:assert/strict';
import {
  catalogAllowance,
  grantableSkills,
  setSkillUse,
  skillUse,
  skillUseOptions,
} from '../apps/web/src/skillChoices.ts';
import type { CatalogItem } from '../packages/contracts/ai.ts';

test('일괄 허용은 검색 범위 내 현재 버전의 스킬에만 적용하고 공통 범위와 프로젝트 범위를 구분한다', () => {
  const g: CatalogItem = {
    id: 'g',
    kind: 'skill',
    name: '검토',
    source: '공통',
    description: '',
    digest: '1',
  };
  const items: CatalogItem[] = [
    g,
    { ...g, id: 'unapproved', name: '기획' },
    { ...g, id: 'local', name: '프로젝트 검토', projectId: 'p' },
    { ...g, id: 'disabled', enabled: false },
    { ...g, id: 'needs-server', dependencies: ['external'] },
    { ...g, id: 'plugin', kind: 'plugin' },
    { ...g, id: 'inbox', kind: 'mcp', enabled: true },
    { ...g, id: 'missing', digest: undefined },
  ];
  assert.deepEqual(grantableSkills(items, []), ['g', 'unapproved']);
  assert.deepEqual(grantableSkills(items, ['g'], ['g']), ['local']);
  assert.deepEqual(grantableSkills([g], [], ['g']), ['g']);
  assert.deepEqual(grantableSkills([{ ...g, id: 'changed', digest: '2' }], ['g'], ['g']), []);
});

test('일괄 허용은 사용 가능 항목만 이름별로 한 번 선택하고 검색 밖 기존 허용도 존중한다', () => {
  const first: CatalogItem = {
    id: 'one',
    kind: 'skill',
    name: 'Code  Review',
    digest: 'a',
    description: '',
    source: 'one',
  };
  const same = { ...first, id: 'two', name: 'ＣＯＤＥ review', source: 'two' };
  const local = { ...same, id: 'three', projectId: 'p' };
  const items: CatalogItem[] = [
    first,
    same,
    local,
    { ...first, id: 'partial', name: '화면 검토', skillNeed: 'preview' },
    { ...first, id: 'no', name: '영상 조회', skillNeed: 'video' },
  ];
  assert.deepEqual(grantableSkills(items, []), ['one']);
  assert.deepEqual(grantableSkills(items, [], ['one', 'two']), ['three']);
  assert.deepEqual(grantableSkills([same], ['one'], undefined, items), []);
  assert.deepEqual(grantableSkills([local], ['one'], ['one'], items), []);
});

test('전역·프로젝트 허용 한도에는 미표시 항목과 MCP 도구도 포함하고 초과 시 일부만 추가하지 않는다', () => {
  const allow = [...Array.from({ length: 1197 }, (_, i) => 'old-' + i), 'server', 'server#read'];
  const grants = catalogAllowance(allow, false);
  assert.equal(grants.remaining, 1);
  assert.equal(grants.add(['a', 'b']), null);
  const full = grants.add(['b']);
  assert.deepEqual(full, [...allow, 'b']);
  assert.equal(catalogAllowance(full, false).add(['a']), null);
  assert.equal(allow.length, 1199);
});

test('직원의 허용 300개가 차면 신규 지정만 막고 자동 사용 복원과 기존 지정 해제를 유지한다', () => {
  const allow = [...Array.from({ length: 299 }, (_, i) => 's-' + i), 'server#read'];
  const current = { allow, required: ['s-0'], exclude: ['a'] };
  assert.equal(catalogAllowance(allow, true).add(['tool']), null);
  assert.deepEqual(skillUseOptions(current, 'a', false), {
    off: true,
    optional: false,
    required: false,
  });
  assert.equal(setSkillUse(current, 'a', 'required', true), current);
  assert.equal(setSkillUse(current, 'a', 'optional', false), current);
  assert.deepEqual(setSkillUse(current, 'a', 'optional', true), { ...current, exclude: [] });
  assert.deepEqual(setSkillUse(current, 's-1', 'required', false).required, ['s-0', 's-1']);
  const removed = setSkillUse(current, 's-0', 'off', false);
  assert.deepEqual(removed.required, []);
  assert.deepEqual(removed.exclude, ['a', 's-0']);
  assert.deepEqual(setSkillUse(removed, 'a', 'optional', false).allow, [...allow.slice(1), 'a']);
});

test('직원의 항상 사용과 사용 안 함은 각각의 한도에서 추가만 제한한다', () => {
  const required = Array.from({ length: 8 }, (_, i) => 's-' + i);
  const exclude = Array.from({ length: 1200 }, (_, i) => 'x-' + i);
  const current = { allow: [...required, 's-8'], required, exclude };
  assert.equal(setSkillUse(current, 's-8', 'required', false), current);
  assert.equal(setSkillUse(current, 's-8', 'off', true), current);
  assert.deepEqual(setSkillUse(current, 's-0', 'optional', false).required, required.slice(1));
  assert.deepEqual(setSkillUse(current, 'x-0', 'optional', true).exclude, exclude.slice(1));
});

test('직원별 사용 안 함과 항상 사용은 자동 선택보다 우선하고 다른 스킬과 도구 설정을 보존한다', () => {
  const current = { allow: ['old', 'office-inbox-v1'], required: ['old'] };
  assert.equal(skillUse(current, 's', false), 'off');
  assert.equal(skillUse(current, 's', true), 'optional');
  const blocked = setSkillUse(current, 's', 'off', true);
  assert.equal(skillUse(blocked, 's', true), 'off');
  const inherit = setSkillUse(blocked, 's', 'optional', true);
  assert.equal(skillUse(inherit, 's', true), 'optional');
  assert.equal(skillUse(inherit, 's', false), 'off');
  const always = setSkillUse(blocked, 's', 'required', true);
  assert.equal(skillUse(always, 's', true), 'required');
  assert.deepEqual(always.allow, [...current.allow, 's']);
  assert.deepEqual(always.required, ['old', 's']);
  assert.deepEqual(always.exclude, []);
  assert.deepEqual(setSkillUse(always, 's', 'off', true), blocked);
  const manual = setSkillUse(blocked, 's', 'optional', false);
  assert.equal(skillUse(manual, 's', false), 'optional');
  assert.deepEqual(manual.exclude, []);
});
