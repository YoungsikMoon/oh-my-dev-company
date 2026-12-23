import {
  skillRestriction,
  type CatalogChange,
  type CatalogItem,
  type Inventory,
} from '../../packages/contracts/ai.ts';

// The scanner names a cache slot by market, plugin and relative path. Only
// its version directory and the derived plugin ID can change between scans.
const cache =
  /^\.codex\/plugins\/cache\/([^/]+)\/([^/]+)\/([^/]+)(\/(?:skills|migrated-command-skills)\/[^/]+\/SKILL\.md)?$/;

function cacheSlot(item: CatalogItem) {
  const path = cache.exec(item.source);
  if (
    path &&
    !item.managed &&
    !item.projectId &&
    (item.kind === 'skill') === !!path[4] &&
    (item.kind === 'plugin') === !item.pluginId &&
    (!item.version || item.version === path[3])
  )
    return [path[1], path[2], path[4]];
}

function nameKey(item: CatalogItem) {
  return JSON.stringify([item.kind, item.projectId, item.name, item.id.split('#')[1]]);
}

function slot(item: CatalogItem) {
  return JSON.stringify([
    nameKey(item),
    !!item.managed,
    cacheSlot(item) ?? [item.source, item.pluginId],
  ]);
}

// Keep display and comparison metadata, never a second copy of the server
// endpoint, verified tools, query values or implementation-specific fields.
function snapshot(item: CatalogItem, parent?: CatalogItem): CatalogItem {
  const { id, kind, name, source, projectId, pluginId } = item;
  const managed = item.managed || parent?.managed;
  const version = item.version ?? parent?.version;
  const enabled = parent?.enabled === false ? false : item.enabled;
  const saved: CatalogItem = {
    id,
    kind,
    name,
    source,
    description: kind === 'skill' ? item.description : '',
    ...(projectId && { projectId }),
    ...(managed && { managed }),
    ...(pluginId && { pluginId }),
    ...(version && { version }),
    ...(enabled !== undefined && { enabled }),
  };
  if (kind === 'skill') {
    // An inconsistent parent cannot attest to a cached skill's source.
    const sameOwner =
      !parent ||
      managed ||
      (parent.projectId === projectId && source.startsWith(parent.source + '/'));
    if (item.digest && sameOwner) saved.digest = item.digest;
    if (item.dependencies?.length) saved.dependencies = [...item.dependencies];
  }
  return saved;
}

function tool(server: CatalogItem, name: string): CatalogItem {
  return { ...server, id: server.id + '#' + name, name: server.name + ' · ' + name };
}

function canRetain(item: CatalogItem) {
  return (
    item.kind === 'skill' &&
    !item.managed &&
    !skillRestriction(item) &&
    (item.pluginId
      ? !!cacheSlot(item)
      : /^\.(?:agents|codex)\/skills\/(?:\.system\/)?[^/]+\/SKILL\.md$/.test(item.source))
  );
}

export function catalogUpdates(
  previous: Inventory | null,
  next: Inventory,
  references: ReadonlySet<string>,
): CatalogChange[] {
  if (!previous || !references.size) return [];
  const tools = new Map<string, string[]>();
  const toolNames = new Set<string>();
  for (const ref of references) {
    const [server, name] = ref.split('#');
    if (!name) continue;
    if (!tools.has(server)) tools.set(server, []);
    tools.get(server)!.push(name);
    toolNames.add(name);
  }

  function* entries(inventory: Inventory, old: boolean) {
    const plugins = new Map(
      inventory.items.filter((item) => item.kind === 'plugin').map((item) => [item.id, item]),
    );
    for (const item of inventory.items) {
      const entry = snapshot(item, item.pluginId ? plugins.get(item.pluginId) : undefined);
      if (!old || references.has(item.id)) yield entry;
      if (item.kind !== 'mcp' || !toolNames.size) continue;
      const names = old
        ? (tools.get(item.id) ?? [])
        : new Set([...(item.tools ?? []), ...(item.verified?.tools.map((t) => t.name) ?? [])]);
      for (const name of names) if (toolNames.has(name)) yield tool(entry, name);
    }
  }

  const selected = new Map<string, CatalogItem>();
  for (const change of previous.changes ?? []) {
    if (change.status !== 'retained' && references.has(change.before.id))
      selected.set(change.before.id, snapshot(change.before));
  }
  for (const before of entries(previous, true)) selected.set(before.id, before);
  if (!selected.size) return [];

  const candidates = new Map<string, CatalogItem | null>();
  const names = new Set<string>();
  for (const item of entries(next, false)) {
    selected.delete(item.id); // Unchanged or the original selection returned.
    const key = slot(item);
    candidates.set(key, candidates.has(key) ? null : item);
    names.add(nameKey(item));
  }

  // Distinct missing selections cannot share a target. A current selection
  // in a different scope does not invalidate an otherwise unique match.
  const changes: CatalogChange[] = [];
  const used = new Set<string>();
  const conflicts = new Set<string>();
  for (const before of selected.values()) {
    const after = candidates.get(slot(before));
    if (!after) {
      changes.push({ before, status: names.has(nameKey(before)) ? 'ambiguous' : 'missing' });
      continue;
    }
    if (used.has(after.id)) conflicts.add(after.id);
    used.add(after.id);
    changes.push({
      before,
      afterId: after.id,
      status:
        canRetain(before) && canRetain(after) && before.digest === after.digest
          ? 'retained'
          : 'review',
    });
  }
  return changes.map((change) =>
    change.afterId && conflicts.has(change.afterId)
      ? { before: change.before, status: 'ambiguous' }
      : change,
  );
}
