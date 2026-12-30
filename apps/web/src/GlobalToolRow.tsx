import { catalogSource, catalogDescription, catalogName, featureLabel } from './skillCopy.ts';
import { t, locale } from './i18n.ts';
import { useId, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { inboxId, type CatalogItem } from '../../../packages/contracts/ai.ts';
import type { CatalogProps } from './AiCatalog';
import { CatalogTools } from './CatalogTools';
import { matchesTool, origin, type Kind } from './catalogModel';
import type { GlobalCatalogInfo } from './globalCatalogModel';

type Common = Extract<CatalogProps, { scope: 'system' }>;
type Condition = {
  id: string;
  label: string;
  matches: (item: CatalogItem, info: GlobalCatalogInfo) => boolean;
};
export function toolFilters(kind: Kind): Condition[] {
  const source: Condition[] = [
    { id: 'managed', label: t('tools.addedManually'), matches: (item) => !!item.managed },
    {
      id: 'pc',
      label: t('tools.foundOnPc'),
      matches: (item) => !item.managed && item.id !== inboxId,
    },
  ];
  if (kind === 'plugin')
    return [
      {
        id: 'skills',
        label: t('tools.includesSkills'),
        matches: (_, info) => info.children.some((child) => child.kind === 'skill'),
      },
      {
        id: 'servers',
        label: t('tools.includesMcpServers'),
        matches: (_, info) => info.children.some((child) => child.kind === 'mcp'),
      },
      { id: 'empty', label: t('tools.noSettings'), matches: (_, info) => !info.total },
      ...source,
    ];
  return [
    { id: 'builtIn', label: t('tools.builtIn'), matches: (item) => item.id === inboxId },
    {
      id: 'verifiable',
      label: t('tools.canVerifyConnection'),
      matches: (_, info) => info.canVerify,
    },
    { id: 'hasTools', label: t('tools.hasTools'), matches: (_, info) => info.total > 0 },
    ...source,
  ];
}

function subtitle(item: CatalogItem, info: GlobalCatalogInfo, parent?: CatalogItem) {
  if (item.kind === 'plugin') {
    const skills = info.children.filter((child) => child.kind === 'skill').length;
    const servers = info.total - skills;
    return [
      item.version,
      skills ? t('tools.skills', { count: skills }) : '',
      servers ? t('tools.mcpServers', { count: servers }) : '',
      !info.total && (item.features?.map(featureLabel).join(' · ') || origin(item)),
    ]
      .filter(Boolean)
      .join(' · ');
  }
  const provider =
    item.id === inboxId
      ? t('tools.readTaskHandoffs')
      : parent
        ? [parent.name, parent.version].filter(Boolean).join(' · ')
        : item.managed
          ? item.endpoint
            ? t('tools.httpServer')
            : t('tools.addedToApp')
          : catalogSource(item).split(/[\\/]/).pop();
  const usage = info.total
    ? info.canGrant
      ? t('tools.toolsAllowed', { allowed: info.allowedCount, total: info.total })
      : t('tools.toolsFound', { count: info.total })
    : '';
  return [provider, usage].filter(Boolean).join(' · ');
}

function PluginContents({
  item,
  catalog,
  info,
  search,
}: {
  item: CatalogItem;
  catalog: Common;
  info: GlobalCatalogInfo;
  search: string;
}) {
  const [query, setQuery] = useState(() =>
    search && !matchesTool(item, search) && info.children.some((c) => matchesTool(c, search, item))
      ? search
      : '',
  );
  const filtered = query.trim()
    ? info.children.filter((child) => matchesTool(child, query, item))
    : info.children;
  if (!info.total) return <p className="mg-text">{t('tools.noSkillsOrMcpServersInThis')}</p>;
  return (
    <div className="plugin-contents">
      <div className="ai-row">
        <strong>{t('tools.globalToolRowIncludedFeatures', { count: filtered.length })}</strong>
        {(info.total > 6 || query) && (
          <input
            type="search"
            aria-label={t('tools.searchFeaturesIn', { name: catalogName(item) })}
            placeholder={t('tools.searchIncludedFeatures')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        )}
      </div>
      {filtered.length ? (
        <div className="plugin-features">
          {filtered.map((child) => {
            const selected = catalog.data.system.allow.includes(child.id);
            const server = child.kind === 'mcp' && catalog.info.get(child.id);
            const label = selected
              ? t('tools.allow')
              : server && !server.canGrant
                ? server.status
                : t('tools.notAllowed');
            return (
              <button
                key={child.id}
                type="button"
                onClick={() => catalog.openItem(child)}
                aria-label={t('tools.globalToolRowViewSettings', {
                  name: child.name,
                  feature: label,
                })}
              >
                <small>{child.kind === 'skill' ? t('tools.skill') : t('tools.mcpServer')}</small>
                <span>{child.name}</span>
                <small>{label}</small>
                <ChevronRight size={14} aria-hidden="true" />
              </button>
            );
          })}
        </div>
      ) : (
        <p>{t('tools.noMatchingFeatures')}</p>
      )}
    </div>
  );
}

type Props = {
  catalog: Common;
  item: CatalogItem;
  info: GlobalCatalogInfo;
  parent?: CatalogItem;
  search: string;
  choose: (id: string, selected: boolean) => void;
  remaining: number;
};

export function GlobalToolRow({ catalog, item, info, parent, search, choose, remaining }: Props) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const plugin = item.kind === 'plugin';
  const allow = catalog.data.system.allow;
  const selected = allow.includes(item.id);
  const label = subtitle(item, info, parent);
  const title = [catalogName(item), label].filter(Boolean).join(' · ');
  const source = catalogSource(item);
  const internal = item.id === inboxId;
  const legacy = selected && !info.canGrant;
  return (
    <>
      <div className="global-tool-line">
        <button
          type="button"
          className="catalog-toggle"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
        >
          <ChevronRight size={15} aria-hidden="true" />
          <span>
            <strong>{catalogName(item)}</strong>
            <small>{label}</small>
          </span>
          <span className="tool-state" data-tone={info.tone}>
            {info.status}
          </span>
        </button>
        {(info.canVerify || info.canGrant || legacy) && (
          <div className="global-tool-actions">
            {info.canVerify && (
              <button
                type="button"
                className="link"
                disabled={catalog.locked}
                aria-label={
                  title +
                  (item.verified ? t('tools.recheckSuffix') : t('tools.checkConnectionSuffix'))
                }
                onClick={() => catalog.manage('verify', item)}
              >
                {item.verified ? t('tools.checkAgain') : t('tools.checkConnection')}
              </button>
            )}
            {(info.canGrant || legacy) && (
              <label className="catalog-grant">
                <input
                  type="checkbox"
                  checked={selected}
                  disabled={!selected && !remaining}
                  aria-label={
                    catalogName(item) +
                    ' · ' +
                    source +
                    (plugin ? t('tools.clearSelectionSuffix') : t('tools.allowServerSuffix'))
                  }
                  onChange={(e) => {
                    choose(item.id, e.target.checked);
                    if (e.target.checked && info.total) setOpen(true);
                  }}
                />
                {legacy ? t('tools.clearSelection') : t('tools.allow')}
              </label>
            )}
          </div>
        )}
      </div>
      <div id={id} hidden={!open} className="catalog-details tool-details">
        {open && (
          <>
            {plugin && (
              <PluginContents
                item={item}
                catalog={catalog}
                info={info}
                search={search}
                key={search}
              />
            )}
            <dl>
              {item.managed && catalogDescription(item) && (
                <>
                  <dt>{t('tools.description')}</dt>
                  <dd>{catalogDescription(item)}</dd>
                </>
              )}
              {item.endpoint && (
                <>
                  <dt>{t('tools.serverAddress')}</dt>
                  <dd>{item.endpoint}</dd>
                </>
              )}
              {item.verified && (
                <>
                  <dt>{t('tools.lastChecked')}</dt>
                  <dd>{new Date(item.verified.at).toLocaleString(locale())}</dd>
                </>
              )}
              {plugin && !!item.features?.length && (
                <>
                  <dt>{t('tools.registrationDetails')}</dt>
                  <dd>{item.features.map(featureLabel).join(' · ')}</dd>
                </>
              )}
              <dt>{t('tools.globalSkillRowSource')}</dt>
              <dd>{source}</dd>
              {!internal && !item.managed && (
                <>
                  <dt>{t('tools.globalSkillRowPcSettings')}</dt>
                  <dd>
                    {item.enabled === undefined
                      ? t('tools.activationUnknown')
                      : item.enabled
                        ? t('tools.enabled')
                        : t('tools.disabled')}
                  </dd>
                </>
              )}
            </dl>
            {!plugin && (
              <>
                {!internal && !item.managed && (
                  <p className="mg-text">{t('tools.foundOnThisPcConnectionAndAuthentication')}</p>
                )}
                {item.verified && !info.total && (
                  <p className="mg-text">{t('tools.noSupportedReadOnlyTools')}</p>
                )}
                {info.total > 0 && (
                  <div className="tool-options">
                    <strong>
                      {info.canGrant
                        ? t('tools.chooseTools')
                        : t('tools.globalToolRowDiscoveredTools')}{' '}
                      {t('tools.toolCount', { count: info.total })}
                    </strong>
                    <CatalogTools
                      item={item}
                      catalog={catalog}
                      allow={allow}
                      remaining={remaining}
                      choose={choose}
                      inline={info}
                    />
                  </div>
                )}
              </>
            )}
            {item.managed && !item.pluginId && (
              <button
                className="link"
                type="button"
                aria-label={t('tools.delete', { name: catalogName(item) })}
                disabled={catalog.locked}
                onClick={() => catalog.manage('remove', item)}
              >
                {t('tools.removeFromApp')}
              </button>
            )}
          </>
        )}
      </div>
    </>
  );
}
