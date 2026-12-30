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
        <div className="ai-types" role="group" aria-label="도구 목록">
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
                  ? '허용 포함'
                  : '허용 없음'
                : common && key === 'active'
                  ? '허용'
                  : filters[key]}
            </button>
          ))}
        </div>
        <label className="catalog-search">
          <Search size={15} aria-hidden="true" />
          <input
            type="search"
            aria-label="도구 검색"
            placeholder={
              toolKind === 'plugin'
                ? '플러그인, 포함된 스킬이나 서버 검색'
                : toolKind
                  ? '서버, 도구, 출처 검색'
                  : '이름, 설명, 출처 검색'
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
            필터
          </button>
        )}
        {!common && (
          <select
            aria-label="도구 종류"
            value={kind}
            onChange={(e) => reset(recommended ? 'all' : mode, e.target.value as Kind | 'any')}
          >
            <option value="any">모든 종류</option>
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
          aria-label="목록 필터"
        >
          {options.map((option) => (
            <button
              type="button"
              key={option.label}
              aria-pressed={option.active}
              onClick={() => changeToolFilter(option.active ? '' : option.label)}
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
