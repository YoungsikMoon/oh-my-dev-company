import type { AiSettingsData, CatalogItem } from '../../../packages/contracts/ai.ts';
import { diagnoseSkill, skillKey } from '../../../packages/contracts/skillAvailability.ts';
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
        ? '업무에서 공개 자료 조사를 요청하면 한도 안에서 웹 검색을 활용할 수 있습니다.'
        : '웹 조사 설정과 호출 여유가 있어야 검색합니다. 현재는 주어진 자료로 검토합니다.';
    case 'document':
      return settings.documents
        ? '문서 작성을 요청하면 직원 QA 통과 후 이 PC에 파일로 저장합니다.'
        : '자동 문서 저장이 꺼져 있습니다. 직원은 본문을 작성할 수 있습니다.';
    case 'media':
      return settings.media
        ? '업무에 첨부한 장면이나 제공한 자막을 분석합니다. 원본 영상과 음성은 전송하지 않습니다.'
        : '장면 분석이 꺼져 있습니다. 자막이나 화면 설명을 지시에 넣으세요.';
    case 'agents':
      return settings.review && extra
        ? '교차 검토를 요청하면 호출 한도 안에서 한 번 더 독립적으로 검토합니다.'
        : '추가 검토에는 교차 검토 설정과 호출 여유가 필요합니다. 기본 QA는 유지합니다.';
    default:
      return '직원은 제공된 자료를 검토하고 지침에 따라 초안을 만듭니다. 외부 프로그램과 서비스를 직접 조작하지 않습니다.';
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
