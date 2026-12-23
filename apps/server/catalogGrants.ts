import type { DatabaseSync } from 'node:sqlite';
import type { AiGlobalSettings, AiSettingsData, Inventory } from '../../packages/contracts/ai.ts';
import { catalogUpdates } from './catalogUpdates.ts';

type Profile = Pick<AiSettingsData, 'project' | 'members' | 'inventory'>;

function selections(profile: Profile) {
  return [
    profile.project.allow,
    ...Object.values(profile.members).flatMap((member) => [
      member.allow,
      member.required,
      ...(member.exclude ? [member.exclude] : []),
    ]),
  ];
}

function prune(inventory: Inventory | null, references: Set<string>) {
  if (!inventory?.changes) return;
  inventory.changes = inventory.changes.filter(({ before, afterId, status }) =>
    references.has(status === 'retained' && afterId ? afterId : before.id),
  );
  if (!inventory.changes.length) delete inventory.changes;
}

// An old grant can be removed at one level while another still needs the
// source and version for review. Drop the metadata only after the last use.
export function pruneResolvedChanges(
  db: DatabaseSync,
  shared: AiGlobalSettings,
  projectId: string,
  current?: Profile,
) {
  const local = current ? selections(current).flat() : [];
  if (current) prune(current.inventory, new Set(local));
  if (!shared.inventory?.changes?.length) return;
  const references = new Set([...shared.system.allow, ...local]);
  const rows = db.prepare(
    "SELECT json_extract(data, '$.project.allow') AS grants, json_extract(data, '$.members') AS staff FROM ai_profiles WHERE projectId<>?",
  );
  for (const row of rows.iterate(projectId)) {
    const grants: string[] = JSON.parse(String(row.grants ?? '[]'));
    const members: Profile['members'] = JSON.parse(String(row.staff ?? '{}'));
    for (const id of grants) references.add(id);
    for (const member of Object.values(members))
      for (const id of [...member.allow, ...member.required, ...(member.exclude ?? [])])
        references.add(id);
  }
  prune(shared.inventory, references);
}

// Keep the original policy boundaries. A compatible replacement can take the
// place of a previously selected ID, never grant access at another level.
function reconcile(
  previous: Inventory | null,
  next: Inventory,
  profiles: Profile[],
  common?: string[],
) {
  const lists = profiles.flatMap(selections);
  if (common) lists.push(common);
  const changes = catalogUpdates(previous, next, new Set(lists.flat()));
  if (!changes.length) {
    delete next.changes;
    return;
  }
  next.changes = changes;
  const replacements = new Map<string, string>();
  for (const change of changes) {
    if (change.status === 'retained' && change.afterId) {
      replacements.set(change.before.id, change.afterId);
    }
  }
  if (!replacements.size) return;

  // A returning version may already have its own user-defined exception.
  // Never let an automatic update overwrite an explicit exclusion or requirement.
  const conflicts = new Set<string>();
  for (const profile of profiles) {
    for (const member of Object.values(profile.members)) {
      if (!member.exclude?.length) continue;
      const positive = new Set([...member.allow, ...member.required]);
      const negative = new Set(member.exclude);
      for (const [id, replacement] of replacements) {
        if (
          (positive.has(id) && negative.has(replacement)) ||
          (negative.has(id) && positive.has(replacement))
        )
          conflicts.add(id);
      }
    }
  }
  for (const change of changes) {
    if (conflicts.has(change.before.id)) {
      change.status = 'review';
      replacements.delete(change.before.id);
    }
  }
  for (const list of lists) {
    if (!list.some((id) => replacements.has(id))) continue;
    const updated = new Set(list.map((id) => replacements.get(id) ?? id));
    list.splice(0, list.length, ...updated);
  }
}

// Run inside the same version-checked transaction as the global discovery.
export function reconcileGlobal(
  db: DatabaseSync,
  shared: AiGlobalSettings,
  previous: Inventory | null,
) {
  if (!shared.inventory) return;
  const rows = db
    .prepare('SELECT projectId, data FROM ai_profiles')
    .all()
    .map((row) => {
      const profile: Profile = JSON.parse(String(row.data));
      return { id: String(row.projectId), profile, before: JSON.stringify(selections(profile)) };
    });
  reconcile(
    previous,
    shared.inventory,
    rows.map(({ profile }) => profile),
    shared.system.allow,
  );
  const update = db.prepare('UPDATE ai_profiles SET data=? WHERE projectId=?');
  for (const { id, profile, before } of rows) {
    if (before !== JSON.stringify(selections(profile))) {
      update.run(JSON.stringify(profile), id);
    }
  }
}

export function reconcileProject(profile: Profile, next: Inventory) {
  reconcile(profile.inventory, next, [profile]);
  profile.inventory = next;
}

// A project may accept a changed version before its staff have reviewed it.
// Automatic selection must still respect the employee's existing opt-out.
export function carryExclusions(
  inventory: Inventory | null,
  draft: Pick<Profile, 'project' | 'members'>,
) {
  const allowed = new Set(draft.project.allow);
  const replacements = new Map<string, string>();
  for (const { status, before, afterId } of inventory?.changes ?? []) {
    if (
      status === 'review' &&
      before.kind === 'skill' &&
      afterId &&
      !allowed.has(before.id) &&
      allowed.has(afterId)
    ) {
      replacements.set(before.id, afterId);
    }
  }
  if (!replacements.size) return;
  for (const member of Object.values(draft.members)) {
    if (!member.exclude?.length) continue;
    member.exclude = [...new Set(member.exclude.map((id) => replacements.get(id) ?? id))];
  }
}
