import { t } from './i18n.ts';
import { inboxId, type CatalogItem } from '../../../packages/contracts/ai.ts';
import { matchesTool } from './catalogModel.ts';

export type GlobalCatalogInfo = {
  children: CatalogItem[];
  allowedCount: number;
  total: number;
  active: boolean;
  status: string;
  tone: 'neutral' | 'success' | 'warning';
  canGrant: boolean;
  canVerify: boolean;
};

function serverState(item: CatalogItem, disabled: boolean) {
  const internal = item.id === inboxId;
  const unavailable = { canGrant: false, canVerify: false };
  if (disabled || (internal && item.enabled !== true))
    return { ...unavailable, status: t('tools.disabled') };
  if (internal)
    return { canGrant: true, canVerify: false, status: t('tools.globalCatalogModelBuiltIn') };
  if (!item.managed) return { ...unavailable, status: t('tools.pcSettingsOnly') };
  if (!item.endpoint) return { ...unavailable, status: t('tools.registrationOnly') };
  const canGrant = !!item.verified?.tools.length;
  return {
    canGrant,
    canVerify: true,
    status: !item.verified
      ? t('tools.catalogModelCheckConnection')
      : canGrant
        ? t('tools.globalCatalogModelVerified')
        : t('tools.noTools'),
  };
}

// Counts always refer to the entire inventory, even when a search hides children.
// Previously saved permissions stay discoverable so they can be revoked.
export function globalCatalogInfo(items: CatalogItem[], allow: string[]) {
  const granted = new Set(allow);
  const toolOwners = new Set(
    allow.filter((id) => id.includes('#')).map((id) => id.split('#', 1)[0]),
  );
  const childrenByPlugin = new Map<string, CatalogItem[]>();
  const disabledPlugins = new Set<string>();
  const info = new Map<string, GlobalCatalogInfo>();
  for (const item of items) {
    if (item.projectId) continue;
    if (item.kind === 'plugin' && item.enabled === false) disabledPlugins.add(item.id);
    if (item.kind !== 'plugin' && item.pluginId) {
      const children = childrenByPlugin.get(item.pluginId) ?? [];
      children.push(item);
      childrenByPlugin.set(item.pluginId, children);
    }
  }
  for (const item of items) {
    if (item.projectId || item.kind === 'skill') continue;
    const selected = granted.has(item.id);
    if (item.kind === 'plugin') {
      const children = childrenByPlugin.get(item.id) ?? [];
      const total = children.length;
      const allowedCount = children.filter((child) => granted.has(child.id)).length;
      const active =
        selected ||
        !!allowedCount ||
        children.some((child) => child.kind === 'mcp' && toolOwners.has(child.id));
      const status =
        item.enabled === false
          ? t('tools.disabled')
          : allowedCount
            ? t('tools.globalCatalogModelAllowed', { allowed: allowedCount, total })
            : active
              ? t('tools.previouslyAllowed')
              : total
                ? t('tools.notAllowed')
                : t('tools.noSettings');
      info.set(item.id, {
        children,
        allowedCount,
        total,
        active,
        status,
        tone:
          active && (item.enabled === false || !allowedCount)
            ? 'warning'
            : allowedCount
              ? 'success'
              : 'neutral',
        canGrant: false,
        canVerify: false,
      });
      continue;
    }
    const disabled =
      item.enabled === false || !!(item.pluginId && disabledPlugins.has(item.pluginId));
    const { status, canGrant, canVerify } = serverState(item, disabled);
    const tools = item.tools ?? item.verified?.tools.map((t) => t.name) ?? [];
    const active = selected || toolOwners.has(item.id);
    info.set(item.id, {
      children: [],
      total: tools.length,
      allowedCount: tools.filter((name) => granted.has(item.id + '#' + name)).length,
      active,
      status,
      tone:
        active && (!selected || !canGrant)
          ? 'warning'
          : canGrant
            ? 'success'
            : canVerify
              ? 'warning'
              : 'neutral',
      canGrant,
      canVerify,
    });
  }
  return info;
}

export function matchesGlobalItem(
  item: CatalogItem,
  text: string,
  byId: ReadonlyMap<string, CatalogItem>,
  children: CatalogItem[],
) {
  if (matchesTool(item, text, item.pluginId ? byId.get(item.pluginId) : undefined)) return true;
  return item.kind === 'plugin' && children.some((child) => matchesTool(child, text, item));
}
