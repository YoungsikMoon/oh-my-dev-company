import assert from 'node:assert/strict';
import test from 'node:test';
import type { AiSettingsData, CatalogItem } from '../packages/contracts/ai.ts';
import { catalogLimits } from '../packages/contracts/ai.ts';
import type { Project } from '../packages/contracts/index.ts';
import {
  analysisExample,
  hasFiles,
  hasSources,
  staffSummary,
} from '../apps/web/src/aiWorkspace.ts';
import { catalogPreferences, catalogState } from '../apps/web/src/catalogModel.ts';
import {
  inspectSkills,
  filterSkills,
  skillAccess,
  employeeGuidance,
} from '../apps/web/src/skillCatalog.ts';
import { setSkillUse } from '../apps/web/src/skillChoices.ts';
import {
  projectSkillOffer,
  newManualGrants,
  extendedSkills,
  automationDefaults,
} from '../apps/web/src/skillOffer.ts';

function skill(id: string, patch: Partial<CatalogItem> = {}): CatalogItem {
  return {
    id,
    name: id,
    source: 'fixture',
    description: '',
    kind: 'skill',
    digest: 'valid',
    skillNeed: 'text',
    ...patch,
  };
}

test('추가 호출 여유가 없어도 기본 호출의 장면 전달과 직원 QA 후 문서 저장은 구분한다', () => {
  const web = skill('lookup', { skillNeed: 'web' });
  const video = skill('video', { skillNeed: 'video' });
  const doc = skill('report', { skillNeed: 'documents' });
  const { project } = fixture([web, video, doc]);
  assert.equal(employeeGuidance(project, web), undefined);
  project.autoSkills = true;
  project.skillAutomation = automationDefaults();
  assert.match(employeeGuidance(project, web)!, /웹 검색/);
  project.skillAutomation.extraCalls = 0;
  assert.match(employeeGuidance(project, web)!, /호출 여유/);
  assert.match(employeeGuidance(project, video)!, /첨부한 장면/);
  assert.match(employeeGuidance(project, doc)!, /직원 QA 통과 후/);
  project.skillAutomation.documents = false;
  assert.match(employeeGuidance(project, doc)!, /꺼져/);
});
function fixture(items: CatalogItem[]): AiSettingsData {
  const policy = { instructions: '보존', model: '', models: [], effort: '' };
  const tool = ['mcp', 'mcp#read'];
  return {
    version: 1,
    system: { ...policy, allow: [...tool, ...items.filter((i) => !i.projectId).map((i) => i.id)] },
    project: {
      ...policy,
      enabled: false,
      sources: [],
      useGuides: false,
      turnBudget: 6,
      allow: [...tool],
      mcpValues: { 'mcp#read': { query: '기존 조회' } },
    },
    members: { qa: { allow: [], required: [], exclude: ['web'], model: '', effort: '' } },
    inventory: { items, warnings: [], guides: [], checkedAt: 'test' },
    connection: null,
    recent: [],
  };
}
test('추천은 389개 스킬 전체를 프로젝트에서만 허용하고 전송 동의와 직원별 설정은 유지한다', () => {
  const items = [
    skill('web', { skillNeed: 'web' }),
    skill('review', { skillNeed: 'preview' }),
    skill('same'),
    skill('local', { name: 'SAME', projectId: 'p' }),
    ...Array.from({ length: 385 }, (_, i) => skill('item' + i)),
  ];
  const data = fixture(items);
  const before = structuredClone(data);
  const offer = projectSkillOffer(data, 'p');
  assert.equal(offer.eligible, 389);
  assert.equal(offer.unique, 388);
  assert.equal(offer.added, 389);
  assert.deepEqual(data, before);
  assert.deepEqual(Object.keys(offer.patch!).sort(), ['allow', 'autoSkills', 'skillAutomation']);
  const applied = { ...data, project: { ...data.project, ...offer.patch } };
  assert.deepEqual(applied.project.skillAutomation, {
    web: true,
    documents: true,
    media: true,
    review: true,
    git: true,
    extraCalls: 3,
  });
  assert.equal(applied.project.turnBudget, 6);
  assert.equal(applied.project.enabled, false);
  assert.deepEqual(applied.project.mcpValues, before.project.mcpValues);
  assert.deepEqual(applied.project.allow, [...before.project.allow, ...items.map((i) => i.id)]);
  assert.deepEqual(applied.members, before.members);
  assert.deepEqual(applied.system, before.system);
  assert.deepEqual(newManualGrants(applied, before.project.allow, applied.project.allow), ['web']);
  assert.deepEqual(newManualGrants(applied, applied.project.allow, applied.project.allow), []);
  assert.equal(projectSkillOffer(applied, 'p').applied, true);
  assert.equal(staffSummary(applied, 'qa').skills.length, 387);
  assert.equal(staffSummary(applied, 'dev').skills.length, 388);
  assert.ok(staffSummary(applied, 'qa').skills.includes('SAME'));
  assert.ok(!staffSummary(applied, 'qa').skills.includes('web'));
});
test('추천은 승인받지 않은 스킬, 변경 검토, 원본 문제, 다른 프로젝트와 도구를 건너뛴다', () => {
  const data = fixture([
    skill('ok'),
    skill('not-approved'),
    skill('disabled', { enabled: false }),
    skill('manual', { skillNeed: 'missing' }),
    skill('missing', { digest: undefined }),
    skill('dependency', { dependencies: ['service'] }),
    skill('pending'),
    skill('private', { projectId: 'elsewhere' }),
    skill('tool', { kind: 'mcp' }),
    skill('plugin', { kind: 'plugin', enabled: false }),
    skill('child', { pluginId: 'plugin' }),
  ]);
  data.system.allow = data.system.allow.filter((i) => i !== 'not-approved');
  data.inventory!.changes = [{ status: 'review', before: skill('old'), afterId: 'pending' }];
  const offer = projectSkillOffer(data, 'p');
  assert.equal(offer.review, 1);
  assert.deepEqual(offer.patch?.allow, [...data.project.allow, 'ok']);
  data.project.allow = Array.from({ length: catalogLimits.allow }, (_, i) => String(i));
  assert.equal(projectSkillOffer(data, 'p').overflow, 1);
  assert.equal(projectSkillOffer(data, 'p').patch, undefined);
});
test('파일 없는 첫 분석은 확장 기능과 별도 전송 동의가 모두 필요하고 예시가 파일을 참조하지 않는다', () => {
  const { project } = fixture([]);
  project.skillAutomation = automationDefaults();
  assert.equal(hasFiles(project), false);
  assert.equal(extendedSkills(project), false);
  project.autoSkills = true;
  assert.equal(hasSources(project), false);
  project.enabled = true;
  assert.equal(hasSources(project), true);
  project.autoSkills = false;
  assert.equal(hasSources(project), false);
  const sample = analysisExample(
    {
      id: 'p',
      boards: [{ projectId: 'p', id: 'dev', active: true, workflow: 'development' }],
    } as Project,
    true,
  );
  assert.equal(sample?.mode, 'analysis');
  assert.doesNotMatch(sample!.instruction, /선택한 문서/);
});
test('허용과 직접 실행, 자동 선택, 직원별 제외는 별도 조건이며 기본 자동에서는 지정 제한을 지킨다', () => {
  const items = [
    skill('web', { skillNeed: 'web' }),
    skill('partial', { skillNeed: 'preview' }),
    skill('duplicate', { name: 'partial', skillNeed: 'preview' }),
    skill('ordinary'),
    skill('disabled', { enabled: false }),
  ];
  const data = fixture(items);
  data.project.autoSkills = true;
  data.project.allow = items.map((i) => i.id);
  const ctx = { scope: 'project', role: 'qa', data } as const;
  const qa = { scope: 'member', role: 'qa', data } as const;
  const initial = skillAccess(ctx, items, catalogPreferences(ctx), new Set());
  assert.deepEqual([...initial.automatic], ['ordinary']);
  assert.equal(initial.direct.size, 4);
  data.project.skillAutomation = automationDefaults();
  const projectAccess = skillAccess(ctx, items, catalogPreferences(ctx), new Set());
  assert.deepEqual([...projectAccess.automatic], ['web', 'partial', 'ordinary']);
  const memberAccess = skillAccess(qa, items, catalogPreferences(qa), new Set());
  assert.equal(memberAccess.direct.size, 0);
  assert.deepEqual([...memberAccess.automatic], ['partial', 'ordinary']);
  const skills = inspectSkills(items);
  assert.deepEqual(filterSkills(items, skills, [], { access: 'excluded' }, memberAccess).results, [
    items[0],
  ]);
  assert.deepEqual(
    filterSkills(items, skills, [], { access: 'automatic', status: 'limited' }, memberAccess)
      .results,
    [items[1]],
  );
  assert.deepEqual(
    filterSkills(items, skills, [], { access: 'direct', mode: 'research' }, projectAccess).results,
    [items[0]],
  );
  const member = data.members.qa!;
  Object.assign(member, setSkillUse(member, 'web', 'optional', true));
  assert.deepEqual(member.allow, []);
  assert.equal(catalogState(qa, items[0]).automatic, true);
  Object.assign(member, setSkillUse(member, 'web', 'off', true));
  assert.equal(catalogState(qa, items[0]).automatic, false);
  assert.deepEqual(member.exclude, ['web']);
  data.project.autoSkills = false;
  assert.equal(skillAccess(ctx, items, catalogPreferences(ctx), new Set()).automatic.size, 0);
});
