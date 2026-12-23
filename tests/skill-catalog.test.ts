import assert from 'node:assert/strict';
import test from 'node:test';
import type { CatalogItem } from '../packages/contracts/ai.ts';
import { filterSkills, inspectSkills, recommendedSkills } from '../apps/web/src/skillCatalog.ts';

function method(id: string, overrides: Partial<CatalogItem> = {}): CatalogItem {
  return {
    id,
    kind: 'skill',
    name: '업무 분석 ' + id,
    source: '.agents/skills/' + id + '/SKILL.md',
    description: '전달받은 자료 요약',
    digest: 'example-' + id,
    ...overrides,
  };
}

test('추천은 사용 가능 스킬만 노출하되 현황은 전체 스킬을 기준으로 보여 준다', () => {
  const items = [
    method('common'),
    method('personal', { projectId: 'p' }),
    method('added', { managed: true }),
    method('unreviewed'),
    method('limited', { skillNeed: 'validation' }),
    method('blocked', { enabled: false, managed: true }),
    method('tool', { kind: 'mcp', managed: true }),
  ];
  const allowed = ['common', 'limited', 'blocked'];
  const skills = inspectSkills(items);
  const { results, counts } = filterSkills(items, skills, allowed, {});
  assert.equal(counts.total, 6);
  assert.equal(counts.limited, 1);
  assert.equal(counts.blocked, 1);
  assert.deepEqual(
    recommendedSkills(results, skills, allowed).map((i) => i.id),
    ['common', 'personal', 'added'],
  );
});

test('스킬 현황은 모든 페이지를 합산하고 실제 허용 수와 사용 가능 여부를 분리한다', () => {
  const items = [
    ...Array.from({ length: 16 }, (_, i) => method(String(i))),
    method('review', { skillNeed: 'validation' }),
    method('disabled', { enabled: false }),
    method('requires', { dependencies: ['news'] }),
    method('control', { skillNeed: 'browser' }),
    method('other', { kind: 'mcp' }),
    method('group', { kind: 'plugin' }),
  ];
  const initial = structuredClone(items);
  const skills = inspectSkills(items);
  const allow = ['0', 'review', 'disabled', 'other', 'other#tool', 'missing'];
  const { counts, results } = filterSkills(items, skills, allow, {});
  assert.deepEqual(counts, {
    total: 20,
    allowed: 3,
    ready: 16,
    limited: 1,
    blocked: 3,
    duplicates: 0,
  });
  assert.deepEqual(results, initial);
  assert.deepEqual(
    filterSkills(items, skills, allow, { status: 'blocked' }).results.map((i) => i.id),
    ['disabled', 'requires', 'control'],
  );
  assert.deepEqual(
    filterSkills(items, skills, allow, { status: 'limited' }).results.map((i) => i.id),
    ['review'],
  );
  assert.deepEqual(items, initial);
});

test('이름 중복은 출처별로 세며 검색 밖의 버전도 비교할 수 있다', () => {
  const plugin = method('bundle', { kind: 'plugin', version: '0.1.0' });
  const a = method('a', { name: 'QA  검토', pluginId: plugin.id });
  const b = method('b', { name: 'ｑａ 검토', projectId: 'sample', version: '2.0' });
  const srv = method('srv', { name: a.name, kind: 'mcp' });
  const skills = inspectSkills([a, b, plugin, srv]);
  assert.deepEqual(skills.get(a.id)?.peers, [a, b]);
  assert.equal(skills.get(a.id)?.version, '0.1.0');
  assert.equal(skills.get(a.id)?.pluginName, plugin.name);
  assert.equal(skills.get(b.id)?.version, '2.0');
  assert.equal(skills.has(srv.id), false);
  const { results, counts } = filterSkills([a], skills, [b.id], { duplicates: true });
  assert.deepEqual(results, [a]);
  assert.equal(counts.allowed, 0);
  assert.equal(counts.duplicates, 1);
});

test('사용 범위와 중복 필터를 함께 적용하고 한쪽을 해제해도 나머지 기준을 유지한다', () => {
  const a = method('a');
  const b = method('b', { name: a.name, skillNeed: 'validation' });
  const c = method('c', { skillNeed: 'validation' });
  const items = [a, b, c];
  const skills = inspectSkills(items);
  const both = filterSkills(items, skills, [], { status: 'limited', duplicates: true });
  assert.deepEqual(both.results, [b]);
  assert.deepEqual(both.counts, {
    total: 3,
    allowed: 0,
    ready: 1,
    limited: 1,
    blocked: 0,
    duplicates: 1,
  });
  assert.deepEqual(filterSkills(items, skills, [], { status: 'limited' }).results, [b, c]);
  assert.deepEqual(filterSkills(items, skills, [], { duplicates: true }).results, [a, b]);
  assert.deepEqual(
    filterSkills(items, skills, [], { status: 'blocked', duplicates: true }).results,
    [],
  );
});
