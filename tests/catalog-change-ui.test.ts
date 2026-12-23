import assert from 'node:assert/strict';
import test from 'node:test';
import type { AiSettingsData, CatalogChange, CatalogItem } from '../packages/contracts/ai.ts';
import {
  bulkRemovable,
  catalogUpdates,
  removeRecords,
  reviewSkill,
  visibleChanges,
} from '../apps/web/src/catalogChangeModel.ts';
import { grantableSkills } from '../apps/web/src/skillChoices.ts';

const old: CatalogItem = {
  kind: 'skill',
  name: '테스트 설계',
  id: 'old',
  source: 'old/SKILL.md',
  description: '이전 지침',
  version: '1',
  digest: 'original',
};
const next: CatalogItem = {
  ...old,
  id: 'new',
  source: 'new/SKILL.md',
  description: '새 지침',
  version: undefined,
  digest: 'changed',
  pluginId: 'plugin',
};
const plugin: CatalogItem = {
  id: 'plugin',
  name: '검토 지원',
  kind: 'plugin',
  description: '',
  source: 'plugin',
  version: '2',
};
const review: CatalogChange = { before: old, status: 'review', afterId: next.id };
const mcp: CatalogItem = {
  id: 'server',
  name: '서버',
  kind: 'mcp',
  description: '',
  source: 'mcp',
  tools: ['read'],
};
const other: CatalogItem = { ...next, id: 'other', name: '문서 정리' };
function settings(changes: CatalogChange[] = [review]) {
  const policy = { model: '', effort: '', instructions: '', models: [] };
  const data: AiSettingsData = {
    system: { ...policy, allow: ['old'] },
    project: { ...policy, allow: ['old'], enabled: false, useGuides: false, sources: [] },
    members: {
      qa: { model: '', effort: '', allow: ['old'], required: ['old'] },
      lead: { model: '', effort: '', allow: [], required: [] },
    },
    inventory: {
      changes,
      items: [next, other, plugin, mcp],
      guides: [],
      warnings: [],
      checkedAt: 'now',
    },
    connection: null,
    recent: [],
    version: 3,
  };
  return data;
}

test('각 범위에 실제로 지정된 기록만 해당 종류에 표시하고 이름이 없는 기록을 분리한다', () => {
  const data = settings([
    review,
    { before: { ...mcp, id: 'old-server#lookup' }, status: 'missing' },
    { before: { ...plugin, id: 'former' }, status: 'missing' },
  ]);
  data.system.allow.push('old-server#lookup', 'unknown', 'server#read');
  data.project.allow.push('former');
  const system = catalogUpdates({ scope: 'system', data });
  assert.deepEqual(
    visibleChanges(system.rows, 'skill').map((row) => row.id),
    ['old'],
  );
  assert.deepEqual(visibleChanges(system.rows, 'plugin'), []);
  assert.deepEqual(
    visibleChanges(system.rows, 'mcp').map((row) => row.id),
    ['old-server#lookup'],
  );
  assert.deepEqual(
    visibleChanges(system.rows, 'unknown').map((row) => row.id),
    ['unknown'],
  );
  const local = catalogUpdates({ scope: 'project', role: 'lead', data });
  assert.deepEqual(
    visibleChanges(local.rows, 'plugin').map((row) => row.id),
    ['former'],
  );
  assert.deepEqual(visibleChanges(local.rows, 'mcp'), []);
  assert.deepEqual(catalogUpdates({ scope: 'member', role: 'lead', data }).rows, []);
  const qa = catalogUpdates({ scope: 'member', role: 'qa', data });
  assert.equal(qa.rows.length, 1);
  assert.equal(qa.rows[0].assignment, '항상 사용');
  assert.equal(qa.rows[0].after?.version, '2');
  assert.equal(qa.rows[0].before?.version, '1');
  data.inventory!.checkedAt = '';
  assert.deepEqual(catalogUpdates({ scope: 'system', data }).rows, []);
});

test('자동 유지된 내역은 새 ID에 실제 지정이 남은 경우에만 표시한다', () => {
  const data = settings([{ ...review, status: 'retained' }]);
  data.system.allow = ['new'];
  data.project.allow = [];
  data.members.qa = { model: '', effort: '', allow: [], required: [], exclude: ['new'] };
  const updates = catalogUpdates({ scope: 'system', data });
  assert.equal(updates.rows[0].status, 'retained');
  assert.deepEqual(bulkRemovable(updates.rows), []);
  assert.deepEqual(removeRecords(updates.selection, updates.rows).allow, ['new']);
  assert.deepEqual(catalogUpdates({ scope: 'project', role: 'lead', data }).rows, []);
  const [row] = catalogUpdates({ scope: 'member', role: 'qa', data }).rows;
  assert.equal(row.status, 'retained');
  assert.equal(row.assignment, '사용 안 함');
  data.system.allow = [];
  assert.deepEqual(catalogUpdates({ scope: 'system', data }).rows, []);
});

test('변경과 모호한 동일 이름 후보를 일괄 허용에서 제외하고 명시적인 검토만 수락한다', () => {
  const data = settings([review, { status: 'ambiguous', before: { ...other, id: 'old-other' } }]);
  data.system.allow.push('old-other');
  const ctx = { scope: 'system' as const, data };
  const update = catalogUpdates(ctx);
  assert.equal(update.rows[1].status, 'ambiguous');
  assert.deepEqual(bulkRemovable(update.rows), []);
  const candidates = data.inventory!.items.filter((item) => !update.pending.has(item.id));
  assert.deepEqual(grantableSkills(candidates, data.system.allow), []);
  assert.equal(reviewSkill(ctx, update.rows[1]).replacement, undefined);
  assert.deepEqual(reviewSkill(ctx, update.rows[0]).replacement?.allow, ['new', 'old-other']);
  assert.deepEqual(data.system.allow, ['old', 'old-other']);
});

test('변경 검토에서도 사용 불가 항목과 중복된 필수 지정은 허용하지 않는다', () => {
  const data = settings();
  const ctx = { scope: 'system' as const, data };
  data.inventory!.items[0] = { ...next, skillNeed: 'video' };
  const [row] = catalogUpdates(ctx).rows;
  assert.match(reviewSkill(ctx, row).issue, /영상/);
  data.inventory!.items[0] = { ...next, skillNeed: 'preview' };
  assert.deepEqual(reviewSkill(ctx, row).replacement?.allow, ['new']);

  const member = { scope: 'member' as const, role: 'qa' as const, data };
  data.inventory!.items.push({ ...next, id: 'another', source: 'another' });
  data.system.allow = data.project.allow = ['new', 'another'];
  data.members.qa!.allow.push('another');
  data.members.qa!.required.push('another');
  assert.match(reviewSkill(member, catalogUpdates(member).rows[0]).issue, /한 출처/);
});

test('스킬 교체는 상위 허용을 확인하며 항상 사용과 제외를 보존하고 충돌 시 차단한다', () => {
  const data = settings();
  const ctx = { scope: 'member' as const, role: 'qa' as const, data };
  const [row] = catalogUpdates(ctx).rows;
  assert.match(reviewSkill(ctx, row).issue, /모든 프로젝트/);
  data.system.allow = ['new'];
  assert.match(reviewSkill(ctx, row).issue, /이 프로젝트/);
  data.project.allow = ['new'];
  const replacement = reviewSkill(ctx, row).replacement;
  assert.deepEqual(replacement?.allow, ['new']);
  assert.deepEqual(replacement?.required, ['new']);
  data.members.qa = { model: '', effort: '', allow: [], required: [], exclude: ['old'] };
  assert.deepEqual(reviewSkill(ctx, row).replacement?.exclude, ['new']);
  data.members.qa.allow.push('new');
  assert.equal(reviewSkill(ctx, row).replacement, undefined);
  data.members.qa.allow = [];
  data.inventory!.items[0] = { ...next, enabled: false };
  assert.match(reviewSkill(ctx, row).issue, /비활성/);
  data.inventory!.items[0] = { ...next, dependencies: ['external'] };
  assert.match(reviewSkill(ctx, row).issue, /MCP/);
  data.inventory!.items[0] = { ...next, projectId: 'elsewhere' };
  assert.equal(reviewSkill(ctx, row).replacement, undefined);
  data.inventory!.items[0] = { ...next, kind: 'plugin' };
  assert.equal(reviewSkill(ctx, row).replacement, undefined);
});

test('미발견 일괄 정리는 필수·제외·검토 중인 지정에 영향을 주지 않는다', () => {
  const data = settings();
  data.members.qa = {
    model: '',
    effort: '',
    allow: ['old', 'required', 'missing', 'server#read'],
    required: ['required'],
    exclude: ['excluded'],
  };
  const { selection, rows } = catalogUpdates({ scope: 'member', role: 'qa', data });
  const removal = bulkRemovable(rows);
  assert.deepEqual(
    removal.map((row) => row.id),
    ['missing'],
  );
  assert.deepEqual(removeRecords(selection, removal), {
    allow: ['old', 'required', 'server#read'],
    required: ['required'],
    exclude: ['excluded'],
  });
  const required = rows.filter((row) => row.assignment === '항상 사용');
  assert.equal(required[0].kind, 'skill');
  assert.deepEqual(removeRecords(selection, required).required, []);
  assert.deepEqual(selection.required, ['required']);
});
