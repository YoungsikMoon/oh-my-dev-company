import { skillProblem } from './skillCopy.ts';
import { t } from './i18n.ts';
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
  if (item.projectId && item.projectId !== projectId)
    return t('tools.thisItemBelongsToAnotherProject');
  if (item.kind === 'skill') return skillProblem(item);
  if (item.kind !== 'mcp') return t('tools.selectIndividualSkillsOrToolsFromThe');
  if (item.id === inboxId)
    return item.enabled && item.id + '#' + tool === inboxTool && item.tools?.includes(tool ?? '')
      ? ''
      : t('tools.theTeamHandoffInboxIsUnavailable');
  if (!item.managed || !item.endpoint || !item.verified)
    return t('tools.verifyTheRegisteredHttpServerConnectionFirst');
  if (
    !item.verified.tools.some((entry) => entry.name === tool) ||
    !item.tools?.includes(tool ?? '')
  )
    return t('tools.chooseAVerifiedReadOnlyTool');
  return '';
}

function validateValues(tool: McpTool, values: Values) {
  for (const field of tool.fields) {
    const value = values[field.name];
    if (!value?.trim()) {
      if (field.required) return t('tools.enterTheRequiredQueryValueFor', { field: field.name });
      continue;
    }
    if (value.length > 500 || /[\p{Cc}\p{Cf}]/u.test(value))
      return t('tools.enterUpTo500CharactersOnOne', { field: field.name });
    if (field.type === 'boolean' && !['true', 'false'].includes(value))
      return t('tools.chooseYesOrNoFor', { field: field.name });
    if (field.type === 'number' || field.type === 'integer') {
      const num = Number(value);
      if (
        !/^-?\d+(\.\d+)?$/.test(value) ||
        Math.abs(num) > Number.MAX_SAFE_INTEGER ||
        (field.type === 'integer' && !Number.isSafeInteger(num))
      )
        return (
          field.name +
          (field.type === 'integer' ? t('tools.requiresInteger') : t('tools.requiresNumber'))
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
  if (project.archived || !employee)
    throw new Error(t('tools.recheckTheCurrentProjectAndTeamMember'));
  if (!stop && !employee.active) throw new Error(t('tools.activateThisTeamMemberInTheOrg'));
  const revoke =
    skill &&
    stop &&
    (!item.projectId || item.projectId === project.id) &&
    (member.allow.includes(id) || member.required.includes(id));
  if (problem && !revoke) throw new Error(problem);
  if (!stop && id === inboxId && role === 'lead')
    throw new Error(t('tools.toolApplyTheDirectorDoesNotUseTheHandoff'));
  if (
    system.allow.length + globalIds.length > catalogLimits.allow ||
    local.allow.length + projectIds.length > catalogLimits.allow
  )
    throw new Error(t('tools.permissionLimitExceededRevokeAnExistingPermission'));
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
      throw new Error(t('tools.setOnlyOneSourcePerSkillName'));
    if (!skillUseOptions(member, id, inherits)[use])
      throw new Error(
        use === 'required'
          ? t('tools.eachTeamMemberCanHaveUpTo', { count: catalogLimits.required })
          : t('tools.thisTeamMemberReachedThePermissionOr'),
      );
    if (state.usage !== use || (use === 'required' && memberIds.length))
      next = { ...member, ...setSkillUse(member, id, use, inherits) };
    if (!stop) {
      const updated = { ...projected, members: { ...data.members, [role]: next } };
      const preferred = preferredSkills(updated, role, project.id).get(skillKey(item));
      if (preferred && preferred !== id)
        throw new Error(t('tools.anotherSkillWithTheSameNameTakes'));
    }
  } else if (stop) {
    if (member.allow.includes(toolId))
      next = { ...member, allow: member.allow.filter((key) => key !== toolId) };
  } else {
    if (member.allow.length + memberIds.length > catalogLimits.memberAllow)
      throw new Error(t('tools.reduceThisTeamMemberSPermissionsAnd'));
    if (memberIds.length) next = { ...member, allow: [...member.allow, ...memberIds] };
    if (schema) {
      const external = new Set(
        data.inventory?.items.flatMap(
          (entry) => entry.verified?.tools.map((t) => entry.id + '#' + t.name) ?? [],
        ),
      );
      if (next.allow.filter((key) => external.has(key)).length > 4)
        throw new Error(t('tools.assignUpToFourExternalToolsTo'));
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
      throw Object.assign(new Error(t('tools.settingsChangedWhileSavingReviewTheLatest')), {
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
