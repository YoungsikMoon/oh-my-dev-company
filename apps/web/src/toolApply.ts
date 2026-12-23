import {
  catalogLimits,
  inboxId,
  inboxTool,
  type AiGlobalSettings,
  type AiMember,
  type AiSettingsData,
  type CatalogItem,
  type McpTool,
} from '../../../packages/contracts/ai.ts';
import { defaultTurnBudget, type Project, type Role } from '../../../packages/contracts/index.ts';
import {
  autoSkill,
  automationCandidate,
  preferredSkills,
  skillKey,
  skillProblem,
} from '../../../packages/contracts/skillAvailability.ts';
import { catalogState } from './catalogModel.ts';
import { setSkillUse, skillUseOptions, type SkillUse } from './skillChoices.ts';

type Values = Record<string, string>;
export type ToolSelection = { role: Role; use: SkillUse; values: Values };

const empty: AiMember = { allow: [], required: [], model: '', effort: '' };
export function currentUse(
  data: AiSettingsData,
  role: Role,
  item: CatalogItem,
  tool?: string,
): SkillUse {
  const member = data.members[role] ?? empty;
  return item.kind === 'skill'
    ? (catalogState({ scope: 'member', data, role }, item).usage ?? 'off')
    : member.allow.includes(item.id + '#' + tool)
      ? 'optional'
      : 'off';
}

export function toolProblem(projectId: string, item: CatalogItem, tool?: string) {
  if (item.projectId && item.projectId !== projectId) return '다른 프로젝트의 전용 항목입니다.';
  if (item.kind === 'skill') return skillProblem(item);
  if (item.kind !== 'mcp') return '플러그인에 포함된 스킬이나 도구를 따로 선택하세요.';
  if (item.id === inboxId)
    return item.enabled && item.id + '#' + tool === inboxTool && item.tools?.includes(tool ?? '')
      ? ''
      : '직원 인계함을 사용할 수 없습니다.';
  if (!item.managed || !item.endpoint || !item.verified)
    return '앱에 등록한 HTTP 서버의 연결을 먼저 확인하세요.';
  if (
    !item.verified.tools.some((entry) => entry.name === tool) ||
    !item.tools?.includes(tool ?? '')
  )
    return '연결을 확인한 읽기 전용 도구를 선택하세요.';
  return '';
}

function validateValues(tool: McpTool, values: Values) {
  for (const field of tool.fields) {
    const value = values[field.name];
    if (!value?.trim()) {
      if (field.required) return field.name + '에 필수 조회값을 입력하세요.';
      continue;
    }
    if (value.length > 500 || /[\p{Cc}\p{Cf}]/u.test(value))
      return field.name + '에 한 줄로 500자 이내의 값을 입력하세요.';
    if (field.type === 'boolean' && !['true', 'false'].includes(value))
      return field.name + '에서 예 또는 아니요를 선택하세요.';
    if (field.type === 'number' || field.type === 'integer') {
      const num = Number(value);
      if (
        !/^-?\d+(\.\d+)?$/.test(value) ||
        Math.abs(num) > Number.MAX_SAFE_INTEGER ||
        (field.type === 'integer' && !Number.isSafeInteger(num))
      )
        return (
          field.name +
          (field.type === 'integer' ? '에 정수를 입력하세요.' : '에 숫자를 입력하세요.')
        );
    }
  }
  return '';
}

const missing = (ids: string[], allow: string[]) => ids.filter((id) => !allow.includes(id));

// Work from a single reviewed settings version. Never change project automation, models,
// other employees or the broader grants when a single employee stops using a tool.
export function planToolUse(
  project: Pick<Project, 'id' | 'members' | 'archived'>,
  data: AiSettingsData,
  item: CatalogItem,
  tool: string | undefined,
  { role, use, values }: ToolSelection,
) {
  const { system, project: local } = data;
  const member = data.members[role] ?? empty;
  const employee = project.members.find((m) => m.role === role);
  const skill = item.kind === 'skill';
  const stop = use === 'off';
  const automatic =
    skill && !!local.autoSkills && (autoSkill(item) || automationCandidate(data, item));
  const id = item.id;
  const toolId = id + '#' + tool;
  const target = skill ? [id] : [id, toolId];
  const needed = stop ? [] : target;
  const globalIds = item.projectId ? [] : missing(needed, system.allow);
  const projectIds = missing(needed, local.allow);
  const schema = item.verified?.tools.find((t) => t.name === tool);
  const memberIds = missing(needed, member.allow);
  const problem = toolProblem(project.id, item, tool);
  if (project.archived || !employee) throw new Error('현재 프로젝트와 직원을 다시 확인하세요.');
  if (!stop && !employee.active) throw new Error('조직도에서 이 직원을 활성화해 주세요.');
  const revoke =
    skill &&
    stop &&
    (!item.projectId || item.projectId === project.id) &&
    (member.allow.includes(id) || member.required.includes(id));
  if (problem && !revoke) throw new Error(problem);
  if (!stop && id === inboxId && role === 'lead')
    throw new Error('기술이사는 직원 인계함을 사용하지 않습니다. 다른 직원을 선택하세요.');
  if (
    system.allow.length + globalIds.length > catalogLimits.allow ||
    local.allow.length + projectIds.length > catalogLimits.allow
  )
    throw new Error('허용 개수를 초과합니다. 기존 항목의 허용을 먼저 해제하세요.');
  let next = member;
  let nextProject = {
    ...local,
    turnBudget: local.turnBudget ?? defaultTurnBudget,
    allow: [...local.allow, ...projectIds],
  };
  let valuesChanged = false;
  // Preview the same candidate list that staff will have after both grant steps.
  const projected = {
    ...data,
    system: { ...system, allow: [...system.allow, ...globalIds] },
    project: nextProject,
  };
  if (skill && problem && revoke) {
    next = {
      ...member,
      allow: member.allow.filter((key) => key !== id),
      required: member.required.filter((key) => key !== id),
    };
  } else if (skill) {
    const state = catalogState({ scope: 'member', data: projected, role }, item);
    // Downgrading an explicit required skill must keep its source ahead of namesakes.
    const inherits = state.canInherit && !state.shadowed && !state.selected;
    if (use === 'required' && state.requiredConflict)
      throw new Error('같은 이름으로 항상 사용할 스킬은 한 출처만 지정하세요.');
    if (!skillUseOptions(member, id, inherits)[use])
      throw new Error(
        use === 'required'
          ? '항상 사용은 직원당 최대 ' +
              catalogLimits.required +
              '개입니다. 기존 허용 범위를 확인하세요.'
          : '직원의 허용 또는 제외 한도에 도달했습니다. 기존 항목을 먼저 해제하세요.',
      );
    if (state.usage !== use || (use === 'required' && memberIds.length))
      next = { ...member, ...setSkillUse(member, id, use, inherits) };
    if (!stop) {
      const updated = { ...projected, members: { ...data.members, [role]: next } };
      const preferred = preferredSkills(updated, role, project.id).get(skillKey(item));
      if (preferred && preferred !== id)
        throw new Error(
          '같은 이름의 다른 스킬이 우선합니다. 직원 설정에서 이전 지정을 먼저 확인하세요.',
        );
    }
  } else if (stop) {
    if (member.allow.includes(toolId))
      next = { ...member, allow: member.allow.filter((key) => key !== toolId) };
  } else {
    if (member.allow.length + memberIds.length > catalogLimits.memberAllow)
      throw new Error('기존 직원의 허용 항목을 줄인 뒤 다시 시도하세요.');
    if (memberIds.length) next = { ...member, allow: [...member.allow, ...memberIds] };
    if (schema) {
      const external = new Set(
        data.inventory?.items.flatMap(
          (entry) => entry.verified?.tools.map((t) => entry.id + '#' + t.name) ?? [],
        ),
      );
      if (next.allow.filter((key) => external.has(key)).length > 4)
        throw new Error('직원 한 명에게 외부 도구는 최대 4개까지 지정할 수 있습니다.');
      const issue = validateValues(schema, values);
      if (issue) throw new Error(issue);
      const inputs = Object.fromEntries(
        schema.fields.filter((f) => values[f.name]?.trim()).map((f) => [f.name, values[f.name]]),
      );
      valuesChanged = schema.fields.some(
        (f) => local.mcpValues?.[toolId]?.[f.name] !== inputs[f.name],
      );
      if (valuesChanged)
        nextProject = { ...nextProject, mcpValues: { ...local.mcpValues, [toolId]: inputs } };
    }
  }

  const affected = project.members.filter((m) => {
    if (m.role === role || stop || !(projectIds.length || globalIds.length || valuesChanged))
      return false;
    if (skill)
      return (
        (automatic || data.members[m.role]?.allow.includes(id)) &&
        preferredSkills(projected, m.role, project.id).get(skillKey(item)) === id
      );
    return target.every((key) => data.members[m.role]?.allow.includes(key));
  });
  const global = globalIds.length
    ? {
        version: data.version,
        system: { ...system, allow: [...system.allow, ...globalIds] },
      }
    : undefined;
  const localSave =
    projectIds.length || next !== member || valuesChanged
      ? {
          version: data.version + Number(!!global),
          project: nextProject,
          members: { ...data.members, ...(next !== member && { [role]: next }) },
        }
      : undefined;
  const inherited = automatic && use === 'optional' && !next.allow.includes(id);
  return {
    global,
    localSave,
    globalIds,
    projectIds,
    memberIds,
    affected,
    valuesChanged,
    employee,
    inherited,
  };
}

export type ToolPlan = ReturnType<typeof planToolUse>;
type Send = <T>(
  path: string,
  request: { key: string; body: Record<string, unknown>; timeoutMs: number },
) => Promise<T>;

// Retries reuse exactly the same body/key for the unacknowledged step. A replay may return
// the latest database state. Do not treat a later version as consent to overwrite it.
export function toolSave(plan: ToolPlan, path: string, send: Send) {
  const request = (body: Record<string, unknown>) => ({
    key: crypto.randomUUID(),
    body,
    timeoutMs: 45000,
  });
  const global = plan.global && request(plan.global);
  const local = plan.localSave && request(plan.localSave);
  let saved: AiGlobalSettings | undefined;
  function check(version: number, expected: number) {
    if (version !== expected + 1)
      throw Object.assign(new Error('저장 중 설정이 변경됐습니다. 최신 설정을 확인하세요.'), {
        status: 409,
      });
  }
  return {
    get globalSaved() {
      return !!saved;
    },
    async run(afterGlobal: (value: AiGlobalSettings) => void) {
      if (global && !saved) {
        const result = await send<AiGlobalSettings>('/ai', global);
        check(result.version, plan.global!.version);
        saved = result;
        afterGlobal(result);
      }
      if (local) {
        const result = await send<AiSettingsData>(path, local);
        check(result.version, plan.localSave!.version);
        return result;
      }
    },
  };
}
