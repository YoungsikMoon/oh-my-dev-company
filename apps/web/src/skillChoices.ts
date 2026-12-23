import type { AiMember, CatalogItem } from '../../../packages/contracts/ai.ts';
import { catalogLimits } from '../../../packages/contracts/ai.ts';
import { autoSkill, skillKey } from '../../../packages/contracts/skillAvailability.ts';

type Selection = Pick<AiMember, 'allow' | 'required' | 'exclude'>;
export type SkillUse = 'off' | 'optional' | 'required';

export function skillUse(selection: Selection, id: string, automatic: boolean): SkillUse {
  if (selection.exclude?.includes(id)) return 'off';
  if (selection.required.includes(id)) return 'required';
  return automatic || selection.allow.includes(id) ? 'optional' : 'off';
}

// The server counts every stored ID, including tools and entries missing from this scan.
export function catalogAllowance(allow: string[], member: boolean) {
  const limit = member ? catalogLimits.memberAllow : catalogLimits.allow;
  const remaining = Math.max(0, limit - allow.length);
  return {
    limit,
    remaining,
    add(ids: string[]) {
      const next = [...new Set([...allow, ...ids])];
      return next.length <= limit ? next : null;
    },
  };
}

export function skillUseOptions(
  { allow, required, exclude = [] }: Selection,
  id: string,
  automatic: boolean,
) {
  const canAllow = allow.length < catalogLimits.memberAllow || allow.includes(id);
  return {
    off: exclude.length < catalogLimits.exclude || exclude.includes(id),
    optional: automatic || canAllow,
    required: canAllow && (required.length < catalogLimits.required || required.includes(id)),
  };
}

export function setSkillUse(
  selection: Selection,
  id: string,
  use: SkillUse,
  automatic: boolean,
): Selection {
  if (!skillUseOptions(selection, id, automatic)[use]) return selection;
  const allow = selection.allow.filter((key) => key !== id);
  const required = selection.required.filter((key) => key !== id);
  const exclude = (selection.exclude ?? []).filter((key) => key !== id);
  if (use === 'required') {
    allow.push(id);
    required.push(id);
  } else if (use === 'off') {
    exclude.push(id);
  } else if (!automatic || selection.allow.includes(id)) {
    allow.push(id);
  }
  return { allow, required, exclude };
}

// Pin only the matching, currently visible versions. Later scans never grant new permissions.
export function grantableSkills(
  items: CatalogItem[],
  allow: string[],
  systemAllow?: string[],
  allItems = items,
) {
  const common = systemAllow && new Set(systemAllow);
  const current = new Set(allow);
  // A selected source outside the search results still occupies its name.
  const pinned = new Set(
    allItems.filter((item) => item.kind === 'skill' && current.has(item.id)).map(skillKey),
  );
  const byName = new Map<string, CatalogItem>();
  for (const item of items) {
    if (item.kind !== 'skill' || !autoSkill(item) || current.has(item.id)) continue;
    if (item.projectId ? !common : common && !common.has(item.id)) continue;
    const key = skillKey(item);
    if (pinned.has(key)) continue;
    const first = byName.get(key);
    if (!first || (item.projectId && !first.projectId)) byName.set(key, item);
  }
  return [...byName.values()].map((item) => item.id);
}
