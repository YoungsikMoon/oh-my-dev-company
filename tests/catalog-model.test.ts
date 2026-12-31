import assert from 'node:assert/strict';
import test from 'node:test';
import {
  inboxId,
  type AiSettingsData,
  type CatalogItem,
  type McpTool,
} from '../packages/contracts/ai.ts';
import type { FlowEvent, Member } from '../packages/contracts/index.ts';
import {
  blockedSkills,
  catalogPreferences,
  catalogState,
  itemIssue,
  matchesTool,
  missingFields,
  origin,
  permissionIssue,
  supportsTool,
} from '../apps/web/src/catalogModel.ts';
import { executionLog } from '../apps/web/src/executionLog.ts';
import { setSkillUse } from '../apps/web/src/skillChoices.ts';

const skill: CatalogItem = {
  id: 'method',
  kind: 'skill',
  name: '테스트 설계',
  source: 'demo/SKILL.md',
  description: '경계값 검토',
  digest: 'sample',
};
const qa: Member = {
  id: 'test-qa',
  name: '검토 담당',
  position: '품질 검증',
  role: 'qa',
  manager: 'lead',
  projectId: 'test',
  active: true,
  instructions: '',
  specialty: '',
  skills: [],
  responsibility: '',
};
const tool: McpTool = {
  name: 'list_docs',
  digest: 'sample',
  description: '자료 검색',
  fields: [
    { name: 'query', type: 'string', required: true },
    { name: 'include', type: 'boolean', required: true },
    { name: 'limit', type: 'integer', required: false },
  ],
};
const server: CatalogItem = {
  id: 'docs',
  kind: 'mcp',
  name: '문서',
  description: '조회',
  source: '직접 추가',
  managed: true,
  endpoint: 'https://example.invalid/mcp',
  verified: { at: '2026-01-01', tools: [tool] },
  tools: [tool.name],
};

function settings(): AiSettingsData {
  const policy = { model: '', effort: '', models: [], instructions: '' };
  return {
    system: { ...policy, allow: [] },
    project: { ...policy, allow: [], sources: [], useGuides: false, enabled: false },
    members: {},
    inventory: { items: [skill], checkedAt: '', warnings: [], guides: [] },
    recent: [],
    version: 1,
    connection: null,
  };
}

test('PC 검색과 앱 추가만으로 권한이 생기지 않고 허용한 스킬만 자동 선택 후보가 된다', () => {
  const data = settings();
  const ctx = { scope: 'member', role: 'qa', data } as const;
  data.project.autoSkills = true;
  assert.equal(origin(skill), 'PC에서 발견');
  assert.equal(origin({ ...skill, managed: true }), '앱에 추가됨');
  assert.equal(catalogState(ctx, skill).chosen, false);
  assert.match(itemIssue(ctx, skill), /모든 프로젝트/);
  data.system.allow = [skill.id];
  assert.match(itemIssue(ctx, skill), /이 프로젝트/);
  data.project.allow = [skill.id];
  assert.equal(catalogState(ctx, skill).status, '자동 선택 후보');
  assert.deepEqual(data.members, {});
  data.project.autoSkills = false;
  assert.equal(catalogState(ctx, skill).chosen, false);
  data.members.qa = {
    model: '',
    effort: '',
    ...setSkillUse({ allow: [], required: [] }, skill.id, 'required', false),
  };
  assert.equal(catalogState(ctx, skill).status, '항상 사용');
  data.project.autoSkills = true;
  Object.assign(data.members.qa, setSkillUse(data.members.qa, skill.id, 'off', true));
  assert.equal(catalogState(ctx, skill).status, '사용 안 함');
  assert.equal(catalogState(ctx, skill).chosen, false);
});

test('제한적 스킬은 직원 지정이 있어야 하며 사용 불가 항목의 기존 지정은 해제할 수 있게 남는다', () => {
  const data = settings();
  const limited: CatalogItem = { ...skill, skillNeed: 'preview' };
  const blocked: CatalogItem = { ...skill, id: 'video', name: '영상 해석', skillNeed: 'video' };
  data.inventory!.items = [limited, blocked];
  data.project.autoSkills = true;
  data.system.allow = data.project.allow = [limited.id, blocked.id];
  const ctx = { scope: 'member', data, role: 'qa' } as const;
  assert.equal(catalogState(ctx, limited).usage, 'off');
  assert.equal(catalogState(ctx, limited).canInherit, false);
  assert.equal(catalogState(ctx, blocked).chosen, false);
  assert.match(catalogState(ctx, blocked).issue, /영상/);
  data.members.qa = {
    model: '',
    effort: '',
    allow: [limited.id, blocked.id],
    required: [blocked.id],
  };
  const explicit = catalogState(ctx, limited);
  assert.equal(explicit.usage, 'optional');
  assert.equal(explicit.automatic, false);
  assert.equal(explicit.issue, '');
  assert.equal(catalogState(ctx, blocked).chosen, true);
  assert.equal(catalogState(ctx, blocked).automatic, false);
  assert.deepEqual(
    blockedSkills(data, [qa]).map((entry) => entry.id),
    [blocked.id],
  );
});

test('같은 이름은 필수, 직원 지정, 프로젝트 전용, 프로젝트 허용 순서로 하나만 적용한다', () => {
  const data = settings();
  const other = { ...skill, id: 'else', source: 'other' };
  const own = { ...skill, id: 'own', projectId: 'test' };
  data.inventory!.items = [skill, other, own];
  data.system.allow = [skill.id, other.id];
  data.project.autoSkills = true;
  data.project.allow = [other.id, skill.id];
  const ctx = { scope: 'member', data, role: 'qa' } as const;
  const automatic = () => {
    const preferences = catalogPreferences(ctx);
    return data
      .inventory!.items.filter((item) => catalogState(ctx, item, preferences).automatic)
      .map((item) => item.id);
  };
  assert.deepEqual(automatic(), [other.id]);
  data.project.allow.push(own.id);
  assert.deepEqual(automatic(), [own.id]);
  data.members.qa = { model: '', effort: '', allow: [skill.id], required: [] };
  assert.deepEqual(automatic(), []);
  assert.equal(catalogState(ctx, skill).shadowed, false);
  assert.equal(catalogState(ctx, own).shadowed, true);
  data.members.qa.allow.push(other.id);
  data.members.qa.required = [skill.id];
  assert.equal(catalogState(ctx, other).requiredConflict, true);
  assert.equal(catalogState(ctx, other).shadowed, true);
  data.members.qa.required.push(other.id);
  assert.deepEqual(
    blockedSkills(data, [qa]).map((entry) => entry.id),
    [skill.id, other.id],
  );
});

test('필수 스킬을 쓸 수 없는 직원과 허용 누락 지점, 출처 변경을 구분한다', () => {
  const data = settings();
  data.members.qa = { model: '', effort: '', allow: [skill.id], required: [skill.id] };
  assert.match(blockedSkills(data, [qa])[0].reason, /모든 프로젝트/);
  data.system.allow = [skill.id];
  assert.match(blockedSkills(data, [qa])[0].reason, /이 프로젝트/);
  data.project.allow = [skill.id];
  assert.deepEqual(blockedSkills(data, [qa]), []);
  data.inventory!.items = [{ ...skill, enabled: false }];
  const [error] = blockedSkills(data, [qa]);
  assert.equal(error.member.name, qa.name);
  assert.equal(error.item?.name, skill.name);
  assert.match(error.reason, /비활성/);
  data.inventory!.items = [];
  assert.match(blockedSkills(data, [qa])[0].reason, /찾을 수 없/);
  assert.deepEqual(blockedSkills(data, [{ ...qa, active: false }]), []);
  data.system.allow = [];
  data.inventory!.items = [{ ...skill, projectId: qa.projectId }];
  assert.deepEqual(blockedSkills(data, [qa]), []);
});

test('플러그인의 출처와 개별 기능 설명을 검색하고 묶음 자체를 사용 중으로 간주하지 않는다', () => {
  const plugin: CatalogItem = {
    kind: 'plugin',
    id: 'set',
    description: '단계별 검토',
    source: 'cache',
    name: 'Code QA',
    managed: true,
  };
  assert.ok(matchesTool(skill, 'QA 경계값', plugin));
  assert.ok(matchesTool(skill, 'skill.md 스킬'));
  assert.ok(matchesTool(server, 'DOCS 자료'));
  assert.ok(!matchesTool(server, '없는 검색어'));
  const data = settings();
  data.project.allow = [skill.id];
  assert.equal(catalogState({ scope: 'project', data, role: 'qa' }, plugin).chosen, false);
});

test('MCP 연결 확인과 권한을 구분하고 등록 전용 서버, 기술이사의 인계함을 실행 대상으로 표시하지 않는다', () => {
  const data = settings();
  const ctx = { scope: 'member', role: 'qa', data } as const;
  assert.ok(supportsTool(server, tool.name));
  assert.ok(!supportsTool(server, 'unknown'));
  assert.equal(catalogState(ctx, { ...server, endpoint: undefined }).status, '지원하지 않음');
  assert.equal(catalogState(ctx, { ...server, verified: undefined }).issue, '연결 확인 필요');
  assert.equal(
    catalogState(ctx, { ...server, verified: { at: 't', tools: [] } }).status,
    '지원하지 않음',
  );
  for (const item of [
    { ...server, managed: false },
    { ...server, endpoint: undefined },
    { ...server, verified: undefined },
  ]) {
    assert.ok(!supportsTool(item, tool.name));
    assert.ok(itemIssue(ctx, item));
  }
  const toolId = server.id + '#' + tool.name;
  data.system.allow = [server.id];
  data.project.allow = [server.id];
  assert.equal(permissionIssue(ctx, server), '');
  assert.match(permissionIssue(ctx, server, toolId), /모든 프로젝트/);
  data.system.allow.push(toolId);
  assert.match(permissionIssue(ctx, server, toolId), /이 프로젝트/);
  data.project.allow.push(toolId);
  assert.equal(permissionIssue(ctx, server, toolId), '');
  assert.deepEqual(missingFields(tool, { query: '  ', include: 'false' }), ['query']);
  assert.deepEqual(missingFields(tool, { query: '요약', include: 'false' }), []);
  const inbox = { ...server, id: inboxId, enabled: true };
  assert.match(itemIssue({ ...ctx, role: 'lead' }, inbox), /기술이사/);
});

test('같은 도구 호출의 중복 완료는 한 번만 표시하고 재시도와 이름이 다른 도구는 구분한다', () => {
  const step = (state: string, callRef: string, seq: number, name = 'lookup'): FlowEvent => ({
    seq,
    createdAt: 't' + seq,
    status: 'running',
    kind: 'tool.observed',
    activity: { node: 'D', names: [name], state, callRef },
  });
  const events = [
    step('호출 중', '1.1', 1),
    step('호출 완료', '1.1', 2),
    step('호출 완료', '1.1', 3),
    step('호출 실패', '1.2', 4),
    step('호출 완료', '1.1', 5, 'search'),
  ];
  assert.deepEqual(
    executionLog(events, 'D').calls.map((c) => [c.at, c.state]),
    [
      ['t2', '호출 완료'],
      ['t4', '호출 실패'],
      ['t5', '호출 완료'],
    ],
  );
  assert.equal(
    executionLog([step('호출 완료', '', 6), step('호출 완료', '', 7)], 'D').calls.length,
    2,
  );
});

test('재생 시점까지 해당 직원의 지침 전달과 도구 조회만 표시하고 재시도를 구분한다', () => {
  const steps = (states: string[], node = 'Q'): FlowEvent[] =>
    states.map((state, index) => ({
      seq: index + 1,
      createdAt: 't' + index,
      status: 'running',
      kind: state === '지침 전달' ? 'context.sent' : 'tool.observed',
      activity: { node, state, names: ['자료 조회'] },
    }));
  const events = steps(['호출 중', '호출 실패', '호출 중', '호출 완료', '지침 전달']);
  const first = executionLog([...steps(['지침 전달'], 'D'), ...events.slice(0, 3)], 'Q');
  assert.equal(first.sentAt, undefined);
  assert.deepEqual(
    first.calls.map((c) => c.state),
    ['호출 실패', '호출 중'],
  );
  const full = executionLog(events, 'Q');
  assert.equal(full.sentAt, 't4');
  assert.deepEqual(
    full.calls.map((c) => c.state),
    ['호출 실패', '호출 완료'],
  );
  assert.equal(first.calls[1].state, '호출 중');
  assert.deepEqual(executionLog(events, 'D').calls, []);
});
