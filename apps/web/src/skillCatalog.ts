import { diagnoseSkill } from './skillCopy.ts';
import { t } from './i18n.ts';
import type { AiSettingsData, CatalogItem } from '../../../packages/contracts/ai.ts';
import { skillKey } from '../../../packages/contracts/skillAvailability.ts';
import { canRunSkill, skillPlan } from '../../../packages/contracts/skillRun.ts';
import {
  catalogState,
  permissionIssue,
  type CatalogPreferences,
  type CatalogScope,
} from './catalogModel.ts';

export type Availability = ReturnType<typeof diagnoseSkill>['status'];
export type SkillFilters = {
  status?: Availability;
  duplicates?: boolean;
  mode?: ReturnType<typeof skillPlan>['mode'];
  access?: 'direct' | 'automatic' | 'allowed' | 'excluded';
};

export function employeeGuidance(policy: AiSettingsData['project'], item: CatalogItem) {
  const settings = policy.skillAutomation;
  if (!settings || !policy.autoSkills || !canRunSkill(item)) return;
  const extra =
    settings.extraCalls > 0 && (policy.turnBudget === undefined || policy.turnBudget > 3);
  switch (skillPlan(item).mode) {
    case 'research':
      return settings.web && extra
        ? t('tools.publicResearchRequestsCanUseWebSearch')
        : t('tools.searchRequiresWebResearchAndRemainingCalls');
    case 'document':
      return settings.documents
        ? t('tools.documentRequestsAreSavedToThisPc')
        : t('tools.automaticSavingIsOffTeamMembersCan');
    case 'media':
      return settings.media
        ? t('tools.analyzeAttachedFramesOrSuppliedCaptionsOriginal')
        : t('tools.frameAnalysisIsOffIncludeCaptionsOr');
    case 'agents':
      return settings.review && extra
        ? t('tools.crossReviewRequestsAddOneIndependentReview')
        : t('tools.extraReviewsRequireCrossReviewAndRemaining');
    default:
      return t('tools.teamMembersReviewTheMaterialsAndDraft');
  }
}

export function skillAccess(
  ctx: CatalogScope,
  items: CatalogItem[],
  preferences: CatalogPreferences,
  pending: ReadonlySet<string>,
) {
  const access = {
    direct: new Set<string>(),
    automatic: new Set<string>(),
    allowed: new Set<string>(),
    excluded: new Set<string>(),
  };
  const excluded =
    ctx.scope === 'member' ? new Set(ctx.data.members[ctx.role]?.exclude) : undefined;
  for (const item of items) {
    if (item.kind !== 'skill') continue;
    const state = catalogState(ctx, item, preferences);
    if (state.selected) access.allowed.add(item.id);
    if (excluded?.has(item.id)) access.excluded.add(item.id);
    if (pending.has(item.id)) continue;
    if (state.automatic) access.automatic.add(item.id);
    if (
      ctx.scope !== 'member' &&
      state.selected &&
      canRunSkill(item) &&
      !permissionIssue(ctx, item)
    )
      access.direct.add(item.id);
  }
  return access;
}
export type SkillInfo = ReturnType<typeof diagnoseSkill> & {
  peers: CatalogItem[];
  version?: string;
  pluginName?: string;
};

// A filtered page may hide a different version or source. Build the comparison
// groups once from the full inventory available in this scope.
export function inspectSkills(items: CatalogItem[]) {
  const groups = new Map<string, CatalogItem[]>();
  const byId = new Map(items.map((item) => [item.id, item]));
  const skills = new Map<string, SkillInfo>();
  for (const item of items) {
    if (item.kind !== 'skill') continue;
    const key = skillKey(item);
    const peers = groups.get(key) ?? [];
    peers.push(item);
    groups.set(key, peers);
    const plugin = item.pluginId ? byId.get(item.pluginId) : undefined;
    skills.set(item.id, {
      ...diagnoseSkill(item),
      peers,
      version: item.version ?? plugin?.version,
      pluginName: plugin?.name,
    });
  }
  return skills;
}

export function recommendedSkills(
  items: CatalogItem[],
  skills: ReadonlyMap<string, SkillInfo>,
  common: string[],
  automatic?: ReadonlySet<string>,
) {
  const allowed = new Set(common);
  return items.filter(
    (item) =>
      (skills.get(item.id)?.status === 'ready' || automatic?.has(item.id)) &&
      (item.managed || item.projectId || allowed.has(item.id)),
  );
}

// Counts use the current search, list and scope, before pagination. The
// duplicate toggle and status choices can be combined in either order.
export function filterSkills(
  items: CatalogItem[],
  skills: ReadonlyMap<string, SkillInfo>,
  allow: string[],
  filters: SkillFilters,
  access?: ReturnType<typeof skillAccess>,
) {
  const counts = { ready: 0, limited: 0, blocked: 0, duplicates: 0, total: 0, allowed: 0 };
  const modes = { research: 0, document: 0, media: 0, agents: 0, assist: 0, general: 0 };
  const permissions = { direct: 0, automatic: 0, allowed: 0, excluded: 0 };
  const granted = new Set(allow);
  const results = items.filter((item) => {
    const { id } = item;
    const skill = skills.get(id);
    if (!skill) return !filters.mode && !filters.status && !filters.duplicates && !filters.access;
    const matching = !filters.status || filters.status === skill.status;
    const duplicate = skill.peers.length > 1;
    const mode = canRunSkill(item) ? skillPlan(item).mode : undefined;
    if (
      access &&
      (!filters.mode || filters.mode === mode) &&
      matching &&
      (!filters.duplicates || duplicate)
    ) {
      for (const key of Object.keys(permissions) as (keyof typeof permissions)[])
        if (access[key].has(id)) permissions[key]++;
    }
    if (filters.access && !access?.[filters.access].has(id)) return false;
    if (mode && matching && (!filters.duplicates || duplicate)) modes[mode]++;
    if (filters.mode && mode !== filters.mode) return false;
    counts.total++;
    if (granted.has(id)) counts.allowed++;
    if (matching && duplicate) counts.duplicates++;
    if (filters.duplicates && !duplicate) return false;
    counts[skill.status]++;
    return matching;
  });
  return { results, counts, modes, permissions };
}
