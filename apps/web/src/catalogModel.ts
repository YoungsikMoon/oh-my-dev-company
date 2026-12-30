import {
  catalogSource,
  skillProblem,
  catalogName,
  catalogDescription,
  featureLabel,
} from './skillCopy.ts';
import { t } from './i18n.ts';
import {
  inboxId,
  inboxTool,
  type AiGlobalSettings,
  type AiSettingsData,
  type CatalogItem,
  type McpTool,
} from '../../../packages/contracts/ai.ts';
import {
  autoSkill,
  automationCandidate,
  preferredSkills,
  skillKey,
} from '../../../packages/contracts/skillAvailability.ts';
import type { Member, Role } from '../../../packages/contracts/index.ts';
import { skillUse } from './skillChoices.ts';

export type Kind = CatalogItem['kind'];
export type CatalogScope =
  | { scope: 'system'; data: AiGlobalSettings }
  | { scope: 'project' | 'member'; data: AiSettingsData; role: Role };
export const kinds = {
  skill: {
    get label() {
      return t('tools.skill');
    },
    get action() {
      return t('tools.teachAProcedure');
    },
    get description() {
      return t('tools.instructionsForARecurringTask');
    },
    get example() {
      return t('tools.includeStepsToReproduceErrorsAndProposed');
    },
  },
  plugin: {
    get label() {
      return t('tools.plugin');
    },
    get action() {
      return t('tools.importABundle');
    },
    get description() {
      return t('tools.aPackageOfSkillsAndExternalConnection');
    },
    get example() {
      return t('tools.allowOnlyTheInstructionsAndQueryTools');
    },
  },
  mcp: {
    label: 'MCP',
    get action() {
      return t('tools.queryExternalData');
    },
    get description() {
      return t('tools.aConnectionForReadingDataFromExternal');
    },
    get example() {
      return t('tools.checkDocumentsOrIssuesWithAQuery');
    },
  },
} as const;

export function origin(item: CatalogItem) {
  if (item.id === inboxId) return t('tools.builtIn');
  if (item.managed) return t('tools.addedToApp');
  return item.projectId ? t('tools.foundInProject') : t('tools.foundOnPc');
}

export function matchesTool(item: CatalogItem, text: string, plugin?: CatalogItem) {
  const kind = kinds[item.kind];
  const words = text.trim().toLocaleLowerCase().split(/\s+/);
  const content = [
    catalogName(item),
    item.name,
    catalogDescription(item),
    item.description,
    catalogSource(item),
    plugin?.name,
    item.endpoint,
    origin(item),
    kind.action,
    kind.label,
    ...(item.tools ?? []),
    ...(item.features ?? []),
    ...(item.features?.map(featureLabel) ?? []),
    ...(item.dependencies ?? []),
    ...(item.verified?.tools.map((tool) => tool.description) ?? []),
  ]
    .join(' ')
    .toLocaleLowerCase();
  return words.every((word) => content.includes(word));
}

export function missingFields(tool: McpTool, values?: Record<string, string>) {
  return tool.fields
    .filter(
      (f) => f.required && !(values && Object.hasOwn(values, f.name) && values[f.name].trim()),
    )
    .map((f) => f.name);
}

// Display the same permission boundaries that the worker checks again for every call.
export function permissionIssue(ctx: CatalogScope, item: CatalogItem, id = item.id) {
  if (item.id === inboxId) {
    if (ctx.scope === 'member' && ctx.role === 'lead')
      return t('tools.theDirectorDoesNotUseTheHandoff');
    if (item.enabled !== true) return t('tools.builtInServerUnavailable');
  }
  const part =
    item.kind !== 'mcp'
      ? ''
      : id === item.id
        ? t('tools.serverPermission')
        : t('tools.toolPermission');
  if (ctx.scope !== 'system' && !item.projectId && !ctx.data.system.allow.includes(id))
    return t('tools.catalogModelGlobalPermissionRequired', { item: part });
  if (ctx.scope === 'member' && !ctx.data.project.allow.includes(id))
    return t('tools.projectPermissionRequired', { item: part });
  return '';
}

export function itemIssue(ctx: CatalogScope, item: CatalogItem) {
  if (item.kind === 'plugin')
    return item.managed ? '' : t('tools.onlyInstallationDetailsWereVerifiedAllowComponents');
  if (item.kind === 'skill') return skillProblem(item) || permissionIssue(ctx, item);
  if (item.id !== inboxId) {
    if (!item.managed) return t('tools.serverSettingsFoundOnThisPcCannot');
    if (!item.endpoint) return t('tools.localCommandsAndLegacySseCanOnly');
    if (!item.verified) return t('tools.catalogModelCheckConnection');
    if (!item.verified.tools.length) return t('tools.noSupportedReadOnlyTools');
  }
  return permissionIssue(ctx, item);
}

export function unsupportedMcp(item: CatalogItem) {
  return (
    item.kind === 'mcp' &&
    item.id !== inboxId &&
    (!item.managed || !item.endpoint || item.verified?.tools.length === 0)
  );
}

export function supportsTool(item: CatalogItem, name: string) {
  if (item.kind !== 'mcp') return false;
  if (item.id === inboxId) return item.enabled === true && item.id + '#' + name === inboxTool;
  return !!(item.managed && item.endpoint && item.verified?.tools.some((t) => t.name === name));
}

export interface CatalogPreferences {
  preferred: Map<string, string>;
  required: Map<string, string[]>;
}

function requiredKeys(data: AiSettingsData, role: Role) {
  const names = new Map<string, string[]>();
  const ids = new Set(data.members[role]?.required);
  if (ids.size)
    for (const item of data.inventory?.items ?? []) {
      if (item.kind !== 'skill' || !ids.has(item.id)) continue;
      const key = skillKey(item);
      names.set(key, [...(names.get(key) ?? []), item.id]);
    }
  return names;
}

export function catalogPreferences(ctx: CatalogScope): CatalogPreferences {
  return {
    preferred:
      ctx.scope === 'system'
        ? new Map()
        : preferredSkills(ctx.data, ctx.scope === 'member' ? ctx.role : undefined),
    required: ctx.scope === 'member' ? requiredKeys(ctx.data, ctx.role) : new Map(),
  };
}

export function catalogState(
  ctx: CatalogScope,
  item: CatalogItem,
  preferences = catalogPreferences(ctx),
) {
  const policy =
    ctx.scope === 'system'
      ? ctx.data.system
      : ctx.scope === 'project'
        ? ctx.data.project
        : ctx.data.members[ctx.role];
  const selected = !!policy?.allow.includes(item.id);
  const skill = item.kind === 'skill';
  const expanded = skill && ctx.scope !== 'system' && automationCandidate(ctx.data, item);
  // A project may use a skill as bounded guidance even if a worker cannot
  // explicitly pin it. Preserve the original checks for mandatory assignments.
  const required = ctx.scope === 'member' && ctx.data.members[ctx.role]?.required.includes(item.id);
  const issue = expanded && !required ? permissionIssue(ctx, item) : itemIssue(ctx, item);
  const key = skill ? skillKey(item) : '';
  const preferred = preferences.preferred.get(key);
  const requiredConflict = !!preferences.required.get(key)?.some((id) => id !== item.id);
  const canInherit =
    skill &&
    ctx.scope !== 'system' &&
    !!ctx.data.project.autoSkills &&
    !issue &&
    (expanded || autoSkill(item)) &&
    (ctx.scope === 'member' || selected);
  const shadowed = !!(
    skill &&
    !issue &&
    preferred &&
    preferred !== item.id &&
    (canInherit || (ctx.scope === 'member' && selected))
  );
  const automatic =
    canInherit &&
    !shadowed &&
    preferred === item.id &&
    (ctx.scope !== 'member' || !selected || !!skillProblem(item));
  const activeTool =
    item.kind === 'mcp' && item.tools?.some((name) => policy?.allow.includes(item.id + '#' + name));
  const usage =
    ctx.scope === 'member' && item.kind === 'skill'
      ? skillUse(ctx.data.members[ctx.role] ?? { allow: [], required: [] }, item.id, automatic)
      : undefined;
  // Keep obsolete explicit selections visible so users can revoke them.
  const chosen = !!(selected || activeTool || (usage && usage !== 'off'));
  let status: string;
  if (unsupportedMcp(item)) status = t('tools.unsupported');
  else if (issue) status = chosen ? t('tools.catalogModelCheckSettings') : t('tools.restricted');
  else if (item.kind === 'plugin') status = t('tools.reviewIndividualFeatures');
  else if (usage === 'required' && requiredConflict) status = t('tools.duplicateRequiredSkills');
  else if (
    shadowed &&
    (selected ||
      (ctx.scope === 'member' && !ctx.data.members[ctx.role]?.exclude?.includes(item.id)))
  )
    status = t('tools.anotherSourcePreferred');
  else if (usage === 'required') status = t('tools.catalogEntryAlwaysUse');
  else if (usage === 'optional')
    status = automatic ? t('tools.automaticCandidate') : t('tools.assignedCandidate');
  else if (usage === 'off') status = t('tools.catalogEntryDonTUse');
  else if (!selected) status = t('tools.permissionRequired');
  else if (item.kind === 'mcp')
    status = activeTool ? t('tools.catalogModelToolsSelected') : t('tools.catalogModelChooseTools');
  else if (automatic) status = t('tools.automaticCandidate');
  else status = ctx.scope === 'system' ? t('tools.allowedGlobally') : t('tools.allowInProject');
  return {
    chosen,
    selected,
    usage,
    issue,
    status,
    automatic,
    canInherit,
    shadowed,
    requiredConflict,
  };
}

export function blockedSkills(data: AiSettingsData, members: Member[]) {
  const items = new Map(data.inventory?.items.map((item) => [item.id, item]));
  return members.flatMap((member) => {
    const policy = data.members[member.role];
    if (!policy || !member.active) return [];
    const required = requiredKeys(data, member.role);
    return policy.required.flatMap((id) => {
      const item = items.get(id);
      const reason = !item
        ? t('tools.missingFromTheListRescanOrRemove')
        : skillProblem(item) ||
          (required.get(skillKey(item))?.some((other) => other !== id)
            ? t('tools.setOnlyOneSourcePerSkillName')
            : '') ||
          (item.projectId && item.projectId !== member.projectId
            ? t('tools.thisSkillBelongsToAnotherProject')
            : permissionIssue({ scope: 'member', data, role: member.role }, item)) ||
          (!policy.allow.includes(id) || policy.exclude?.includes(id)
            ? t('tools.checkIndividualUsageSettings')
            : '');
      return reason ? [{ member, id, item, reason }] : [];
    });
  });
}
