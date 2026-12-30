import { t } from './i18n.ts';
import { useId, useState } from 'react';
import { Search, SlidersHorizontal } from 'lucide-react';
import { kinds, type Kind } from './catalogModel';
import { SkillOverview } from './SkillOverview';
import { SelectedFilters } from './GlobalSkillRow';
import { filters, type Filter, type useCatalogBrowser } from './useCatalogBrowser';

const kindsList = Object.keys(kinds) as Kind[];

export function CatalogControls({
  kind,
  mode,
  query,
  filtering,
  toolKind,
  options,
  overview,
  changeMode,
  changeQuery,
  changeToolFilter,
  reset,
}: ReturnType<typeof useCatalogBrowser>['controls']) {
  const { global: common, recommended } = overview;
  const [showFilters, setShowFilters] = useState(false);
  const filterId = useId();
  return (
    <>
      <div className="catalog-controls">
        <div className="ai-types" role="group" aria-label={t('tools.toolList')}>
          {(
            (common ? ['all', 'active', 'inactive'] : ['recommended', 'active', 'all']) as Filter[]
          ).map((key) => (
            <button
              type="button"
              key={key}
              aria-pressed={mode === key}
              onClick={() => changeMode(key)}
            >
              {toolKind === 'plugin' && key !== 'all'
                ? key === 'active'
                  ? t('tools.withPermissions')
                  : t('tools.noPermissions')
                : common && key === 'active'
                  ? t('tools.allow')
                  : filters[key]}
            </button>
          ))}
        </div>
        <label className="catalog-search">
          <Search size={15} aria-hidden="true" />
          <input
            type="search"
            aria-label={t('tools.searchTools')}
            placeholder={
              toolKind === 'plugin'
                ? t('tools.searchPluginsSkillsOrServers')
                : toolKind
                  ? t('tools.searchServersToolsOrSources')
                  : t('tools.searchNamesDescriptionsOrSources')
            }
            value={query}
            onChange={(e) => changeQuery(e.target.value)}
          />
        </label>
        {common && (
          <button
            type="button"
            className="outline skill-filter-button"
            aria-expanded={showFilters}
            aria-controls={filterId}
            onClick={() => setShowFilters(!showFilters)}
          >
            <SlidersHorizontal size={15} aria-hidden="true" />
            {t('tools.filters')}
          </button>
        )}
        {!common && (
          <select
            aria-label={t('tools.toolType')}
            value={kind}
            onChange={(e) => reset(recommended ? 'all' : mode, e.target.value as Kind | 'any')}
          >
            <option value="any">{t('tools.allTypes')}</option>
            {kindsList.map((key) => (
              <option key={key} value={key}>
                {kinds[key].label} · {kinds[key].action}
              </option>
            ))}
          </select>
        )}
      </div>
      {toolKind && (
        <div
          className="catalog-refine"
          id={filterId}
          hidden={!showFilters}
          role="group"
          aria-label={t('tools.listFilters')}
        >
          {options.map((option) => (
            <button
              type="button"
              key={option.id}
              aria-pressed={option.active}
              onClick={() => changeToolFilter(option.active ? '' : option.id)}
            >
              {option.label}
              <span>{option.count}</span>
            </button>
          ))}
        </div>
      )}
      {(kind === 'skill' || kind === 'any') &&
        (common || overview.counts.total > 0 || filtering) && (
          <div id={filterId} hidden={common && !showFilters}>
            <SkillOverview {...overview} />
          </div>
        )}
      {common && filtering && (
        <SelectedFilters filters={overview.filters} setFilters={overview.setFilters} />
      )}
    </>
  );
}
