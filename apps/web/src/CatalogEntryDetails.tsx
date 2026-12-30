import {
  catalogSource,
  skillLabels,
  catalogDescription,
  catalogName,
  featureLabel,
} from './skillCopy.ts';
import { t, locale } from './i18n.ts';
import { inboxId, type CatalogItem } from '../../../packages/contracts/ai.ts';

import type { CatalogProps } from './AiCatalog';
import { catalogState, kinds, origin, type CatalogPreferences } from './catalogModel';
import type { SkillInfo } from './skillCatalog';
import { SkillBadge } from './SkillOverview';

export function CatalogSource({
  item,
  plugin,
  members,
  skill,
}: {
  item: CatalogItem;
  plugin?: CatalogItem;
  members: string[];
  skill?: SkillInfo;
}) {
  const kind = kinds[item.kind];
  const description = catalogDescription(item) || kind.description;
  const version = skill?.version ?? item.version;
  return (
    <div className="catalog-summary">
      <div className="catalog-item-title">
        <strong>{catalogName(item)}</strong>
        {skill && <SkillBadge status={skill.status} />}
      </div>
      <p className="ai-description">{description}</p>
      <div className="catalog-origin">
        {kind.label} · {origin(item)}
        {plugin && ' · ' + plugin.name}
        {version && ' · ' + version}
        {item.verified && t('tools.connectionVerified')}
      </div>
      {!!members.length && <small>{t('tools.assignedTo', { members: members.join(', ') })}</small>}
      <details>
        <summary>{t('tools.exampleAndSource')}</summary>
        {skill?.status === 'ready' && (
          <p>
            {skill.reason} {skill.action}
          </p>
        )}
        {!skill && (
          <p>{item.id === inboxId ? t('tools.sendThePreviousTaskHandoffToThe') : kind.example}</p>
        )}
        <small>{t('tools.source', { source: catalogSource(item) })}</small>
        {item.endpoint && <small>{t('tools.externalServer', { endpoint: item.endpoint })}</small>}
        {item.verified && (
          <small>
            {t('tools.toolsChecked', { date: new Date(item.verified.at).toLocaleString(locale()) })}
          </small>
        )}
        {!!item.dependencies?.length && (
          <small>
            {t('tools.catalogEntryDetailsRequiredMcp', {
              dependencies: item.dependencies.join(', '),
            })}
          </small>
        )}
        {!!item.features?.length && (
          <small>
            {t('tools.includedFeatures', { features: item.features.map(featureLabel).join(', ') })}
          </small>
        )}
        {!item.managed && item.id !== inboxId && (
          <small>
            {t('tools.pcSettings')}
            {item.enabled === undefined
              ? t('tools.activationUnknown')
              : item.enabled
                ? t('tools.enabled')
                : t('tools.disabled')}
          </small>
        )}
      </details>
    </div>
  );
}

export function CatalogIssue({
  item,
  local,
  issue,
  needsSetup,
}: {
  item: CatalogItem;
  local?: Exclude<CatalogProps, { scope: 'system' }>;
  issue: string;
  needsSetup: boolean;
}) {
  return (
    <div className="catalog-reason">
      <span>{issue}</span>
      {local && needsSetup && (!item.managed || !item.endpoint) && local.add && (
        <button
          type="button"
          className="link"
          disabled={local.locked}
          onClick={() => local.add?.('mcp')}
        >
          {t('tools.addHttpServer')}
        </button>
      )}
      {local && needsSetup && item.managed && item.endpoint && local.openGlobal && (
        <button
          type="button"
          className="link"
          disabled={local.locked}
          onClick={() => local.openGlobal?.('mcp')}
        >
          {t('tools.checkServerConnection')}
        </button>
      )}
      {local?.openGlobal &&
        !needsSetup &&
        !item.projectId &&
        !local.data.system.allow.includes(item.id) &&
        item.kind !== 'plugin' && (
          <button
            type="button"
            className="link"
            disabled={local.locked}
            onClick={() => local.openGlobal?.(item.kind)}
          >
            {t('tools.checkGlobalSettings')}
          </button>
        )}
      {local?.scope === 'member' &&
        local.editProject &&
        !needsSetup &&
        item.kind !== 'plugin' &&
        !local.data.project.allow.includes(item.id) && (
          <button type="button" className="link" onClick={local.editProject}>
            {t('tools.checkProjectPermissions')}
          </button>
        )}
    </div>
  );
}

export function PluginContents({
  item,
  items,
  catalog,
  skills,
  preferences,
  reveal,
}: {
  item: CatalogItem;
  items: CatalogItem[];
  catalog: CatalogProps;
  skills: ReadonlyMap<string, SkillInfo>;
  preferences: CatalogPreferences;
  reveal: (item: CatalogItem) => void;
}) {
  const children = items.filter((entry) => entry.pluginId === item.id);
  return children.length ? (
    <details className="catalog-plugin">
      <summary>{t('tools.reviewFeatures', { count: children.length })}</summary>
      <p>{t('tools.featuresRunIndividuallyReviewEachSourceAnd')}</p>
      {children.map((child) => (
        <div key={child.id} className="catalog-tool-line">
          <span>
            {kinds[child.kind].label} · {child.name}
            {child.kind === 'skill' && ' · ' + skillLabels[skills.get(child.id)!.status]} ·{' '}
            {catalogState(catalog, child, preferences).status}
          </span>
          {catalog.scope !== 'system' ? (
            <button className="link" type="button" onClick={() => reveal(child)}>
              {t('tools.viewSettings', { name: child.name })}
            </button>
          ) : (
            <small>{t('tools.configureUnder', { menu: kinds[child.kind].label })}</small>
          )}
        </div>
      ))}
    </details>
  ) : (
    <small>{t('tools.noComponentsFoundImportSkillsOrServer')}</small>
  );
}
