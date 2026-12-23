import assert from 'node:assert/strict';
import test from 'node:test';
import {
  inboxId,
  inboxTool,
  type AiSettingsData,
  type CatalogItem,
} from '../packages/contracts/ai.ts';
import type { Member, Role } from '../packages/contracts/index.ts';
import { currentUse, planToolUse, toolProblem, toolSave } from '../apps/web/src/toolApply.ts';

const person = (role: Role): Member => ({
  role,
  projectId: 'p',
  id: role,
  name: role,
  position: role,
  active: true,
  manager: null,
  instructions: '',
  skills: [],
  responsibility: '',
  specialty: '',
});
const project = {
  id: 'p',
  members: [person('qa'), person('lead'), person('dev')],
  archived: false,
};
const skill: CatalogItem = {
  id: 'test',
  kind: 'skill',
  name: '테스트 설계',
  digest: 'd',
  description: '',
  source: 'fixture',
};
const mcp: CatalogItem = {
  id: 'docs',
  kind: 'mcp',
  name: '문서',
  source: 'fixture',
  description: '',
  managed: true,
  endpoint: 'https://example.org/mcp',
  tools: ['read'],
  verified: {
    at: '2026-01-01',
    tools: [
      {
        name: 'read',
        description: '',
        digest: 'd',
        fields: [{ name: 'page', type: 'integer', required: true }],
      },
    ],
  },
};
function settings(): AiSettingsData {
  const common = { instructions: '공통', model: 'a', effort: '', models: ['a'], allow: ['keep'] };
  return {
    version: 11,
    system: common,
    project: { ...common, enabled: false, sources: [], useGuides: false, turnBudget: 5 },
    members: {
      qa: { allow: ['before'], required: [], model: 'qa-model', effort: 'low' },
      lead: { allow: [], required: [], exclude: [skill.id], model: '', effort: '' },
    },
    recent: [],
    inventory: { items: [skill, mcp], guides: [], warnings: [], checkedAt: '' },
    connection: null,
  };
}
const qa = { role: 'qa', use: 'optional', values: {} } as const;

test('테스트 설계를 QA에게만 적용하고 해제하면 기존 권한·모델·호출 한도는 유지된다', () => {
  const data = settings();
  const { global, localSave: local, affected } = planToolUse(project, data, skill, undefined, qa);
  assert.ok(global && local);
  assert.equal(global.version, 11);
  assert.equal(local.version, 12);
  assert.deepEqual(global.system.allow, ['keep', 'test']);
  assert.deepEqual(local.project.allow, ['keep', 'test']);
  assert.equal(local.project.turnBudget, 5);
  assert.equal(local.project.autoSkills, undefined);
  assert.deepEqual(local.members.qa, {
    ...data.members.qa,
    allow: ['before', 'test'],
    exclude: [],
  });
  assert.deepEqual(affected, []);
  const applied = { ...data, ...local, system: global.system, version: 13 };
  const stop = planToolUse(project, applied, skill, undefined, { ...qa, use: 'off' });
  assert.equal(stop.global, undefined);
  assert.deepEqual(stop.localSave?.project, applied.project);
  assert.deepEqual(stop.localSave?.members.qa, { ...data.members.qa, exclude: ['test'] });
  assert.deepEqual(stop.localSave?.members.lead, data.members.lead);
  assert.deepEqual(data, settings());
});

test('프로젝트 전용 자동 선택은 전역을 건드리지 않고 적용될 다른 직원을 식별한다', () => {
  const data = settings();
  data.project.autoSkills = true;
  const local = { ...skill, projectId: project.id };
  data.inventory!.items = [local, mcp];
  const proposal = planToolUse(project, data, local, undefined, { ...qa, use: 'required' });
  assert.equal(proposal.global, undefined);
  assert.deepEqual(
    proposal.affected.map((p) => p.role),
    ['dev'],
  );
  assert.deepEqual(proposal.localSave?.members.qa?.required, ['test']);
  assert.equal(currentUse(data, 'lead', skill), 'off');
  assert.throws(
    () => planToolUse(project, data, { ...local, projectId: 'other' }, undefined, qa),
    /다른 프로젝트/,
  );
  assert.throws(
    () => planToolUse(project, data, { ...local, dependencies: ['x'] }, undefined, qa),
    /사용 불가/,
  );
});

test('제한적 사용은 자동 선택이 켜져 있어도 지정한 직원에게만 기록한다', () => {
  const data = settings();
  data.project.autoSkills = true;
  const limited: CatalogItem = { ...skill, skillNeed: 'validation' };
  data.inventory!.items = [limited];
  for (const use of ['optional', 'required'] as const) {
    const plan = planToolUse(project, data, limited, undefined, { ...qa, use });
    assert.equal(plan.inherited, false);
    assert.deepEqual(plan.localSave?.members.qa?.allow, ['before', skill.id]);
    assert.deepEqual(plan.localSave?.members.qa?.required, use === 'required' ? [skill.id] : []);
    assert.deepEqual(plan.affected, []);
    const saved = { ...data, ...plan.localSave, system: plan.global!.system };
    assert.equal(currentUse(saved, 'dev', limited), 'off');
    assert.equal(currentUse(saved, 'qa', limited), use);
  }
});

test('사용 불가 스킬은 직원 적용 경로에서도 새로 허용할 수 없고 기존 지정만 해제한다', () => {
  const data = settings();
  const blocked: CatalogItem = { ...skill, skillNeed: 'figma' };
  data.inventory!.items = [blocked];
  assert.throws(() => planToolUse(project, data, blocked, undefined, qa), /Figma/);
  data.members.qa!.allow.push(skill.id);
  data.members.qa!.required = [skill.id];
  const plan = planToolUse(project, data, blocked, undefined, { ...qa, use: 'off' });
  assert.equal(plan.global, undefined);
  assert.deepEqual(plan.localSave?.members.qa, settings().members.qa);
  assert.deepEqual(plan.localSave?.project, data.project);
});

test('한 직원이 자동 후보와 이름이 같은 다른 출처를 선택하면 그 직원의 지정만 우선한다', () => {
  const data = settings();
  data.project.autoSkills = true;
  const local = { ...skill, id: 'local', projectId: project.id };
  data.inventory!.items.push(local);
  data.project.allow = [local.id];
  const plan = planToolUse(project, data, skill, undefined, qa);
  assert.equal(plan.inherited, false);
  assert.deepEqual(plan.affected, []);
  assert.deepEqual(plan.localSave?.members.qa?.allow, ['before', skill.id]);
  const saved = { ...data, ...plan.localSave, system: plan.global!.system };
  assert.equal(currentUse(saved, 'qa', skill), 'optional');
  assert.equal(currentUse(saved, 'qa', local), 'off');
  assert.equal(currentUse(saved, 'dev', skill), 'off');
  assert.equal(currentUse(saved, 'dev', local), 'optional');
  saved.members.qa!.required = [skill.id];
  const optional = planToolUse(project, saved, skill, undefined, qa);
  assert.equal(optional.inherited, false);
  assert.deepEqual(optional.localSave?.members.qa?.allow, ['before', skill.id]);
  assert.deepEqual(optional.localSave?.members.qa?.required, []);
});

test('중복되는 항상 사용 지정은 직원 적용 창에서 거부한다', () => {
  const data = settings();
  const other = { ...skill, id: 'another', source: 'another' };
  data.inventory!.items.push(other);
  data.system.allow = data.project.allow = [skill.id, other.id];
  data.members.qa!.allow = [other.id];
  data.members.qa!.required = [other.id];
  assert.throws(
    () => planToolUse(project, data, skill, undefined, { ...qa, use: 'required' }),
    /한 출처/,
  );
});

test('MCP의 서버와 도구를 구분하고 필수 조회값과 공유 영향을 확인한다', () => {
  const data = settings();
  data.system = { ...data.system, allow: ['docs'] };
  data.project.allow = ['docs', 'docs#read'];
  data.project.mcpValues = { 'docs#read': { page: '1' } };
  data.members.dev = { allow: ['docs', 'docs#read'], required: [], model: '', effort: '' };
  const apply = (page: string) =>
    planToolUse(project, data, mcp, 'read', { ...qa, values: { page } });
  assert.throws(() => apply(''), /필수/);
  assert.throws(() => apply('2.5'), /정수/);
  const plan = apply('3');
  assert.deepEqual(plan.globalIds, ['docs#read']);
  assert.deepEqual(plan.projectIds, []);
  assert.deepEqual(plan.memberIds, ['docs', 'docs#read']);
  assert.deepEqual(
    plan.affected.map((m) => m.role),
    ['dev'],
  );
  assert.deepEqual(plan.localSave?.project.mcpValues, { 'docs#read': { page: '3' } });
  assert.ok(toolProblem(project.id, { ...mcp, managed: false }, 'read'));
  assert.ok(toolProblem(project.id, { ...mcp, verified: undefined }, 'read'));
  assert.ok(toolProblem(project.id, { ...mcp, endpoint: undefined }, 'read'));
  assert.ok(toolProblem(project.id, mcp, 'write'));
});

test('내장 인계함은 외부 조회 없이 지정되며 기술이사에게 부여하지 않는다', () => {
  const data = settings();
  const inbox: CatalogItem = {
    id: inboxId,
    name: '인계함',
    kind: 'mcp',
    source: '',
    description: '',
    enabled: true,
    tools: ['office_inbox'],
  };
  const plan = planToolUse(project, data, inbox, 'office_inbox', qa);
  assert.deepEqual(plan.memberIds, [inboxId, inboxTool]);
  assert.equal(plan.valuesChanged, false);
  assert.throws(
    () => planToolUse(project, data, inbox, 'office_inbox', { ...qa, role: 'lead' }),
    /기술이사/,
  );
});

test('전역 성공 후 프로젝트 응답 유실 시 동일 요청으로 프로젝트만 재시도한다', async () => {
  const data = settings();
  const plan = planToolUse(project, data, skill, undefined, qa);
  const calls: { path: string; key: string; body: unknown }[] = [];
  let notices = 0;
  const save = toolSave(
    plan,
    '/projects/p/ai',
    async <T>(path: string, opts: { key: string; body: Record<string, unknown> }) => {
      calls.push({ path, key: opts.key, body: opts.body });
      if (calls.length === 2) throw new Error('timeout');
      return { version: Number(opts.body.version) + 1 } as T;
    },
  );
  await assert.rejects(
    save.run(() => notices++),
    /timeout/,
  );
  assert.equal(save.globalSaved, true);
  assert.equal((await save.run(() => notices++))?.version, 13);
  assert.equal(notices, 1);
  assert.equal(calls.length, 3);
  assert.notEqual(calls[0].key, calls[1].key);
  assert.deepEqual(calls[1], calls[2]);
});

test('다른 창의 저장으로 전역 응답 버전이 달라졌다면 프로젝트 저장을 보내지 않는다', async () => {
  const plan = planToolUse(project, settings(), skill, undefined, qa);
  const calls: string[] = [];
  const save = toolSave(plan, '/projects/p/ai', async <T>(path: string) => {
    calls.push(path);
    return { version: 15 } as T;
  });
  await assert.rejects(
    save.run(() => assert.fail('충돌한 상태를 승인으로 처리함')),
    { status: 409 },
  );
  assert.deepEqual(calls, ['/ai']);
  assert.equal(save.globalSaved, false);
});
