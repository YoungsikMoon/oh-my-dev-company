import { t } from './i18n.ts';
import { Library } from 'lucide-react';
import {
  catalogLimits,
  type AiGlobalSettings,
  type AiMember,
  type AiSettingsData,
  type CatalogItem,
  type McpValues,
} from '../../../packages/contracts/ai.ts';
import type { Project, Role } from '../../../packages/contracts/index.ts';
import { canRunSkill } from '../../../packages/contracts/skillRun.ts';
import { CatalogChanges } from './CatalogChanges';
import { CatalogControls } from './CatalogControls';
import { CatalogEntry } from './CatalogEntry';
import { CatalogGuidance } from './CatalogGuidance';
import { kinds, type Kind } from './catalogModel';
import type { GlobalCatalogInfo } from './globalCatalogModel';
import { GlobalToolRow } from './GlobalToolRow';
import { catalogAllowance, grantableSkills } from './skillChoices';
import { useCatalogBrowser } from './useCatalogBrowser';
import './catalog.css';
import './globalSkills.css';

export type CatalogProps = {
  change: (value: Pick<AiMember, 'allow' | 'required' | 'exclude'>) => void;
} & (
  | {
      scope: 'system';
      data: AiGlobalSettings;
      kind: Kind;
      info: ReadonlyMap<string, GlobalCatalogInfo>;
      revealId?: string;
      openItem: (item: CatalogItem) => void;
      locked: boolean;
      manage: (action: 'remove' | 'verify', item: CatalogItem) => void;
    }
  | {
      scope: 'project' | 'member';
      data: AiSettingsData;
      role: Role;
      project?: Project;
      revealId?: string;
      dirty?: boolean;
      locked?: boolean;
      apply?: (item: CatalogItem, tool?: string) => void;
      openGlobal?: (kind: Kind) => void;
      add?: (kind: Kind, sample?: string) => void;
      editMember?: (role: Role) => void;
      editProject?: () => void;
      onValues: (values: McpValues) => void;
    }
);

export function AiCatalog(props: CatalogProps) {
  const { scope, change } = props;
  const local = props.scope !== 'system' ? props : undefined;
  const { system, inventory } = props.data;
  const {
    controls,
    entries,
    tools,
    condition,
    byId,
    changes,
    reviews,
    exceptions,
    onlyExceptions,
    changeExceptions,
    results,
    search,
    showAll,
    focusId,
    target,
    pagination: { current, pages, setPage, visible },
  } = useCatalogBrowser(props);
  const { kind, mode, filtering, changeToolFilter, reset } = controls;
  const { global: common, member, expanded, recommended } = controls.overview;
  const { items, skills, allow, required, exclude, reveal } = entries;
  const grantable =
    !member && kind === 'skill'
      ? grantableSkills(
          results.filter((item) => !changes.pending.has(item.id)),
          allow,
          scope === 'project' ? system.allow : undefined,
          items,
        )
      : [];
  const { limit, remaining, add } = catalogAllowance(allow, member);
  const bulkAllow = grantable.length ? add(grantable) : null;
  const scopeName =
    local?.scope === 'member'
      ? (local.project?.members.find((m) => m.role === local.role)?.name ??
        t('tools.selectedTeamMember'))
      : local
        ? t('tools.thisProject')
        : t('tools.allProjects');

  function choose(id: string, selected: boolean) {
    if (selected && skills.get(id)?.status === 'blocked' && (member || !canRunSkill(byId.get(id)!)))
      return;
    const removeTools = !selected && byId.get(id)?.kind === 'mcp';
    const next = selected
      ? add([id])
      : allow.filter((key) => key !== id && !(removeTools && key.startsWith(id + '#')));
    if (!next) return;
    change({
      allow: next,
      required: required.filter((key) => key !== id),
      exclude: exclude.filter((key) => key !== id),
    });
  }
  return (
    <section className="catalog-panel">
      {!common && (
        <h2>
          <Library size={17} />
          {kind === 'any' ? t('tools.toolsAndSkills') : kinds[kind].label}
          <span className="tag">{scopeName}</span>
        </h2>
      )}
      <CatalogControls {...controls} />
      {local && (
        <CatalogGuidance
          {...{
            local,
            kind,
            recommended,
            filtering,
            expanded,
            items,
            skills,
            changes,
            choose,
            reveal,
          }}
        />
      )}
      {scope === 'system' && !inventory && allow.length > 0 && (
        <p className="ai-note">{t('tools.previouslyApprovedItemsArePreservedScanFor')}</p>
      )}
      <CatalogChanges
        ctx={props}
        kind={kind}
        rows={changes.rows}
        scopeName={scopeName}
        change={change}
      />
      {!remaining && (
        <p className="ai-warn" role="status">
          {t('tools.youVeAllowedTheMaximumOfSkills', { limit })}
        </p>
      )}
      {exceptions && (
        <label className="ai-check">
          <input
            type="checkbox"
            checked={onlyExceptions}
            onChange={(e) => changeExceptions(e.target.checked)}
          />
          {t('tools.explicitAssignmentsAndExclusionsOnly')}
        </label>
      )}
      {member && exclude.length >= catalogLimits.exclude && (
        <p className="ai-warn">
          {t('tools.youCanExcludeUpToItemsRemove', { limit: catalogLimits.exclude })}
        </p>
      )}
      {!!grantable.length && !common && (
        <div className="ai-bulk">
          <button
            type="button"
            className="outline"
            disabled={!bulkAllow}
            onClick={() => bulkAllow && change({ allow: bulkAllow, required })}
          >
            {t('tools.allowMoreAvailableSkills', { count: grantable.length })}
          </button>
          <small>
            {bulkAllow
              ? t('tools.appliesAcrossAllPagesOnlyOneSource')
              : t('tools.youCanAllowMoreNarrowYourSearch', { count: remaining })}
          </small>
        </div>
      )}
      {common && (
        <div className="skill-list-meta">
          <span role="status">
            {filtering || condition || search || mode !== 'all'
              ? t('tools.searchResults')
              : t('tools.all')}{' '}
            {t('tools.itemCount', { count: results.length })}
          </span>
          {condition && (
            <button type="button" className="link" onClick={() => changeToolFilter('')}>
              {t('tools.clearFilter', { filter: condition.label })}
            </button>
          )}
          {!!grantable.length && (
            <details>
              <summary>{t('tools.additionalSkillsAvailable', { count: grantable.length })}</summary>
              <p>
                {bulkAllow
                  ? t('tools.appliesToAllSearchResultsAcrossPages')
                  : t('tools.youCanAllowMoreNarrowYourSearch', { count: remaining })}
              </p>
              <button
                type="button"
                className="outline"
                disabled={!bulkAllow}
                onClick={() => bulkAllow && change({ allow: bulkAllow, required })}
              >
                {t('tools.allowAll', { count: grantable.length })}
              </button>
            </details>
          )}
        </div>
      )}
      {!results.length ? (
        <div className="ai-note">
          {condition
            ? t('tools.noItemsMatchTheseFilters')
            : filtering
              ? t('tools.noSkillsMatchTheseFilters')
              : search
                ? t('tools.noMatches')
                : mode === 'active'
                  ? t('tools.noItemsAreEnabledForThisScope')
                  : mode === 'inactive'
                    ? tools
                      ? t('tools.allItemsAreAllowed')
                      : t('tools.allSkillsAreAllowed')
                    : t('tools.basicTasksNeedNoAdditionalToolsAdd')}
          {(search ||
            condition ||
            filtering ||
            mode !== 'all' ||
            onlyExceptions ||
            (local && kind !== 'any')) && (
            <button type="button" className="link" onClick={showAll}>
              {t('tools.showAll')}
            </button>
          )}
        </div>
      ) : (
        <>
          {!common && (
            <div className="catalog-result" role="status">
              <strong>{t('tools.items', { count: results.length })}</strong>
              {mode === 'active'
                ? t('tools.theseItemsAreAllowedOrAssignedCheck')
                : recommended
                  ? expanded
                    ? t('tools.recommendedItemsAvailableByDefaultAndCandidates')
                    : t('tools.availableSkillsAddedToTheAppAllowed')
                  : t('tools.searchingTheListLeavesPermissionsUnchanged')}
              {recommended && results.length < items.length && (
                <button type="button" className="link" onClick={() => reset('all', 'any')}>
                  {t('tools.aiCatalogShowAll', { count: items.length })}
                </button>
              )}
            </div>
          )}
          <ul className="ai-catalog">
            {visible.map((item) => (
              <li key={item.id} ref={item.id === focusId ? target : undefined} tabIndex={-1}>
                {tools ? (
                  <GlobalToolRow
                    catalog={tools}
                    item={item}
                    info={tools.info.get(item.id)!}
                    parent={item.pluginId ? byId.get(item.pluginId) : undefined}
                    search={search}
                    choose={choose}
                    remaining={remaining}
                  />
                ) : (
                  <CatalogEntry
                    {...entries}
                    catalog={props}
                    item={item}
                    remaining={remaining}
                    choose={choose}
                    review={reviews.get(item.id)}
                    scopeName={scopeName}
                  />
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {pages > 1 && (
        <div className="ai-pagination">
          <button
            className="outline"
            type="button"
            disabled={!current}
            onClick={() => setPage(current - 1)}
          >
            {t('tools.previous')}
          </button>
          <span role="status">
            {current + 1} / {pages}
          </span>
          <button
            className="outline"
            type="button"
            disabled={current + 1 >= pages}
            onClick={() => setPage(current + 1)}
          >
            {t('tools.next')}
          </button>
        </div>
      )}
    </section>
  );
}
