import assert from 'node:assert/strict';
import test from 'node:test';
import { i18n, language, t } from '../apps/web/src/i18n.ts';
import { bulkRemovable, catalogUpdates } from '../apps/web/src/catalogChangeModel.ts';
import { matchesTool } from '../apps/web/src/catalogModel.ts';
import { inspectSkills } from '../apps/web/src/skillCatalog.ts';
import {
  catalogDescription,
  catalogName,
  catalogSource,
  diagnoseSkill,
  skillLabels,
  skillPlan,
} from '../apps/web/src/skillCopy.ts';
import {
  inboxId,
  managedSource,
  type AiSettingsData,
  type CatalogItem,
} from '../packages/contracts/ai.ts';
import type { SkillNeed } from '../packages/contracts/skillAvailability.ts';

const sample: CatalogItem = {
  kind: 'skill',
  id: 'custom-id',
  source: managedSource,
  managed: true,
  name: '사내 업무 {{count}}',
  description: '이전에 저장한 지침',
  digest: 'example-digest',
};

test('모든 스킬 유형은 언어를 바꾸면 안내와 예시만 바뀌고 실행 조건은 유지된다', async (context) => {
  const initial = language();
  context.after(() => {
    void i18n.changeLanguage(initial);
  });
  const needs: SkillNeed[] = [
    'missing',
    'text',
    'mcp',
    'browser',
    'figma',
    'video',
    'media',
    'pets',
    'documents',
    'web',
    'service',
    'git',
    'agents',
    'setup',
    'shell',
    'tests',
    'preview',
    'lookup',
    'context',
    'validation',
  ];
  const items = needs.map((skillNeed) => ({ ...sample, id: skillNeed, skillNeed }));
  const snapshot = structuredClone(items);
  await i18n.changeLanguage('ko');
  const korean = inspectSkills(items);
  const plans = items.map(skillPlan);
  assert.equal(skillLabels.ready, '사용 가능');
  await i18n.changeLanguage('en');
  const english = inspectSkills(items);
  assert.equal(skillLabels.ready, 'Available');
  for (const [index, item] of items.entries()) {
    const original = korean.get(item.id)!;
    const current = english.get(item.id)!;
    const plan = skillPlan(item);
    assert.equal(current.status, original.status);
    assert.equal(plan.mode, plans[index].mode);
    assert.equal(plan.format, plans[index].format);
    assert.equal(plan.web, plans[index].web);
    for (const field of [
      current.reason,
      current.action,
      plan.title,
      plan.description,
      plan.example,
    ]) {
      assert.doesNotMatch(field, /[가-힣]|\{\{/);
      assert.match(field, /[A-Za-z]/);
    }
  }
  assert.deepEqual(items, snapshot);
  assert.equal(t('tools.upToCodexCalls', { count: 1 }), 'Up to 1 Codex call');
  assert.equal(t('tools.upToCodexCalls', { count: 2 }), 'Up to 2 Codex calls');
});

test('내장 도구와 시스템 메시지만 번역하고 저장한 이름·출처·검색값과 일괄 해제 범위를 유지한다', async (context) => {
  const initial = language();
  context.after(() => {
    void i18n.changeLanguage(initial);
  });
  const policy = { model: '', effort: '', instructions: '', models: [] };
  const data: AiSettingsData = {
    system: { ...policy, allow: [] },
    project: { ...policy, allow: [], enabled: false, useGuides: false, sources: [] },
    members: {
      qa: {
        model: '',
        effort: '',
        allow: ['must', 'maybe'],
        required: ['must'],
        exclude: ['never'],
      },
    },
    inventory: { items: [], guides: [], warnings: [], checkedAt: 'now' },
    connection: null,
    recent: [],
    version: 1,
  };
  const state = structuredClone(data);
  const inbox = { ...sample, id: inboxId, kind: 'mcp' as const, name: '직원 인계함' };
  for (const locale of ['ko', 'en']) {
    await i18n.changeLanguage(locale);
    const { rows } = catalogUpdates({ scope: 'member', data, role: 'qa' });
    assert.deepEqual(
      bulkRemovable(rows).map((row) => row.id),
      ['maybe'],
    );
    assert.equal(catalogDescription(sample), sample.description);
    assert.equal(catalogName(sample), sample.name);
    assert.equal(matchesTool(inbox, '직원 인계함'), true);
    assert.equal(catalogName(inbox), locale === 'en' ? 'Team handoff inbox' : '직원 인계함');
    assert.equal(catalogSource({ ...sample, source: '개인/경로' }), '개인/경로');
    const restricted = diagnoseSkill({ ...sample, dependencies: ['조회 {{name}}'] });
    assert.equal(restricted.status, 'blocked');
    assert.ok(restricted.reason.endsWith('조회 {{name}}'));
    assert.equal(t('tools.delete', { name: sample.name }).includes(sample.name), true);
  }
  assert.deepEqual(data, state);
});
