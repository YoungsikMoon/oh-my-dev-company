import {
  catalogLimits,
  type AiGlobalSettings,
  type AiSettingsData,
  type SkillAutomation,
} from '../../../packages/contracts/ai.ts';
import { skillKey, skillProblem } from '../../../packages/contracts/skillAvailability.ts';
import { canRunSkill } from '../../../packages/contracts/skillRun.ts';
import { catalogUpdates } from './catalogChangeModel.ts';

type Policy = AiSettingsData['project'];

export function extendedSkills(policy: Policy) {
  return policy.autoSkills === true && !!policy.skillAutomation;
}

export function automationDefaults(): SkillAutomation {
  return { web: true, documents: true, media: true, review: true, git: true, extraCalls: 3 };
}

// Only project/global grants can opt into assisted use. Never add a worker grant.
export function newManualGrants(data: AiGlobalSettings, before: string[], after: string[]) {
  const existing = new Set(before);
  const added = new Set(after.filter((id) => !existing.has(id)));
  return (
    data.inventory?.items
      .filter((item) => added.has(item.id) && canRunSkill(item) && skillProblem(item))
      .map((item) => item.id) ?? []
  );
}

// Work from the full, currently scanned inventory, independent of tabs, search and
// pagination. Only add permissions. The user still saves the project explicitly.
export function projectSkillOffer(data: AiSettingsData, projectId: string) {
  const { project, system, inventory } = data;
  const known = new Map(inventory?.items.map((item) => [item.id, item]));
  const approved = new Set(system.allow);
  const existing = new Set(project.allow);
  const { pending } = catalogUpdates({ scope: 'project', data, role: 'lead' });
  const names = new Set<string>();
  const added: string[] = [];
  let eligible = 0;
  let review = 0;
  for (const item of known.values()) {
    if (item.kind !== 'skill' || !canRunSkill(item)) continue;
    if (item.projectId ? item.projectId !== projectId : !approved.has(item.id)) continue;
    if (item.pluginId && known.get(item.pluginId)?.enabled === false) continue;
    if (!existing.has(item.id)) {
      if (pending.has(item.id)) {
        review++;
        continue;
      }
      added.push(item.id);
    }
    eligible++;
    names.add(skillKey(item));
  }
  const limit = catalogLimits.allow;
  const allow = [...project.allow, ...added];
  const settings = project.skillAutomation;
  const applied = !!(
    project.autoSkills &&
    settings?.web &&
    settings.documents &&
    settings.media &&
    settings.review &&
    settings.git &&
    settings.extraCalls === 3 &&
    !added.length
  );
  return {
    eligible,
    added: added.length,
    unique: names.size,
    review,
    applied,
    overflow: Math.max(0, allow.length - limit),
    patch:
      allow.length > limit
        ? undefined
        : {
            allow,
            autoSkills: true,
            skillAutomation: automationDefaults(),
          },
  };
}
