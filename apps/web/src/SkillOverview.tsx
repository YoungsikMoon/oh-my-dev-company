import { catalogSource, skillLabels } from './skillCopy.ts';
import { t } from './i18n.ts';
import { CircleCheck, CircleMinus, CircleSlash, Copy } from 'lucide-react';
import { type CatalogItem } from '../../../packages/contracts/ai.ts';

import { catalogState, origin, permissionIssue, type CatalogPreferences } from './catalogModel';
import { canRunSkill } from '../../../packages/contracts/skillRun.ts';
import type { CatalogProps } from './AiCatalog';
import type { Availability, SkillInfo, SkillFilters, filterSkills } from './skillCatalog';

const marks = { ready: CircleCheck, limited: CircleMinus, blocked: CircleSlash };
const statuses = Object.keys(marks) as Availability[];
export const modeLabels = {
  get research() {
    return t('tools.skillOverviewWebResearch');
  },
  get document() {
    return t('tools.createDocuments');
  },
  get media() {
    return t('tools.analyzeVideoFrames');
  },
  get agents() {
    return t('tools.reviewMultiplePerspectives');
  },
  get assist() {
    return t('tools.assistWithMaterials');
  },
  get general() {
    return t('tools.followInstructions');
  },
};

export function SkillOverview({
  counts,
  modes,
  permissions,
  global,
  expanded,
  filters,
  member,
  recommended,
  setFilters,
}: {
  counts: ReturnType<typeof filterSkills>['counts'];
  modes: ReturnType<typeof filterSkills>['modes'];
  permissions: ReturnType<typeof filterSkills>['permissions'];
  global: boolean;
  expanded: boolean;
  filters: SkillFilters;
  member: boolean;
  recommended: boolean;
  setFilters: (next: SkillFilters) => void;
}) {
  return (
    <div className="skill-overview">
      {!global && (
        <div className="skill-totals">
          <strong>
            {recommended ? t('tools.allSkills') : t('tools.skillsInList')}{' '}
            {t('tools.itemCount', { count: counts.total })}
          </strong>
          <small>
            {t('tools.ofThese')}{' '}
            {member ? t('tools.directlyAssigned') : t('tools.allowedInThisScope')}{' '}
            {t('tools.itemCount', { count: counts.allowed })}
            {!filters.access && !filters.status && !filters.duplicates && (
              <>
                {t('tools.automaticCandidates', { count: permissions.automatic })}
                {!member && t('tools.directRunsAllowed', { count: permissions.direct })}
              </>
            )}
          </small>
          {(filters.status || filters.duplicates || filters.mode || filters.access) && (
            <button type="button" className="link" onClick={() => setFilters({})}>
              {t('tools.resetSkillFilters')}
            </button>
          )}
        </div>
      )}
      <div
        className="skill-filters"
        role="group"
        aria-label={t('tools.skillAvailabilityAndDuplicates')}
      >
        {statuses.map((status) => {
          const Icon = marks[status];
          const selected = filters.status === status;
          return (
            <button
              key={status}
              type="button"
              data-status={status}
              aria-pressed={selected}
              onClick={() => setFilters({ ...filters, status: selected ? undefined : status })}
            >
              <Icon aria-hidden="true" size={15} />
              {skillLabels[status]}
              <b>{counts[status]}</b>
            </button>
          );
        })}
        <button
          type="button"
          aria-pressed={!!filters.duplicates}
          onClick={() => setFilters({ ...filters, duplicates: !filters.duplicates })}
        >
          <Copy size={15} aria-hidden="true" />
          {t('tools.duplicateNames')}
          <b>{counts.duplicates}</b>
        </button>
      </div>
      <div className="skill-access">
        <label className="manual-filter">
          {t('tools.accessAndUsage')}
          <select
            value={filters.access ?? ''}
            onChange={(e) =>
              setFilters({
                ...filters,
                access: (e.target.value || undefined) as SkillFilters['access'],
              })
            }
          >
            <option value="">{t('tools.all')}</option>
            {!global && (
              <option value="allowed">
                {member ? t('tools.assignedDirectly') : t('tools.allow')}{' '}
                {t('tools.toolCount', { count: permissions.allowed })}
              </option>
            )}
            {!global && (
              <option value="automatic">
                {t('tools.skillOverviewAutomaticCandidates', { count: permissions.automatic })}
              </option>
            )}
            {member ? (
              <option value="excluded">
                {t('tools.individualExclusions', { count: permissions.excluded })}
              </option>
            ) : (
              <option value="direct">
                {t('tools.skillOverviewDirectRunsAllowed', { count: permissions.direct })}
              </option>
            )}
          </select>
        </label>
        {!member && (
          <label className="manual-filter">
            {t('tools.directRunMode')}
            <select
              value={filters.mode ?? ''}
              onChange={(e) =>
                setFilters({
                  ...filters,
                  mode: (e.target.value || undefined) as SkillFilters['mode'],
                })
              }
            >
              <option value="">{t('tools.all')}</option>
              {(Object.keys(modeLabels) as (keyof typeof modeLabels)[]).map((key) => (
                <option key={key} value={key}>
                  {t('tools.countByMode', { mode: modeLabels[key], total: modes[key] })}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <small>
        {global
          ? t('tools.assignmentEligibilityIsEstimatedFromTheInstructions')
          : t('tools.instructionsDetermineWhichSkillsCanBeAssigned')}
        {expanded
          ? t('tools.extendedSelectionCanAlsoUseGuidanceAnd')
          : !member && !global && t('tools.runAllowedSkillsIndividuallyUsingRunDirectly')}
        {filters.duplicates && t('tools.skillsWithTheSameNameAreCounted')}
      </small>
    </div>
  );
}

export function SkillBadge({ status }: { status: Availability }) {
  const Icon = marks[status];
  return (
    <span className="skill-badge" data-status={status}>
      <Icon aria-hidden="true" size={14} />
      {skillLabels[status]}
    </span>
  );
}

export function SourceComparison({
  item,
  catalog,
  skills,
  preferences,
  pending,
  remaining,
  choose,
  reveal,
}: {
  item: CatalogItem;
  catalog: CatalogProps;
  skills: ReadonlyMap<string, SkillInfo>;
  preferences: CatalogPreferences;
  pending: ReadonlySet<string>;
  remaining: number;
  choose: (id: string, selected: boolean) => void;
  reveal: (item: CatalogItem) => void;
}) {
  const peers = skills.get(item.id)?.peers;
  if (!peers || peers.length < 2) return null;
  return (
    <details className="skill-compare">
      <summary>
        {t('tools.matchingNamesCompareSourcesAndVersions', { count: peers.length })}
      </summary>
      <div>
        <p>{t('tools.eachTeamMemberUsesOneSourcePer')}</p>
        {peers.map((other) => {
          const info = skills.get(other.id)!;
          const state = catalogState(catalog, other, preferences);
          const current = item.id === other.id;
          const needsReview = pending.has(other.id) && !state.selected;
          const source = catalogSource(other);
          return (
            <div className="skill-variant" key={other.id}>
              <div>
                <strong>{other.name}</strong>
                {info.pluginName && ' · ' + info.pluginName}
                {info.version && ' · ' + info.version}
                {current && <span className="tag">{t('tools.currentItem')}</span>}
                <small>
                  {origin(other)} · {source}
                </small>
                <small>
                  {skillLabels[info.status]} ·{' '}
                  {needsReview ? t('tools.reviewChanges') : state.status}
                </small>
              </div>
              {catalog.scope === 'project' && (
                <label className="ai-check">
                  <input
                    type="checkbox"
                    checked={state.selected}
                    aria-label={t('tools.skillOverviewAllowInProject', {
                      name: other.name,
                      source,
                    })}
                    disabled={
                      !state.selected &&
                      (!canRunSkill(other) ||
                        !!permissionIssue(catalog, other) ||
                        needsReview ||
                        !remaining)
                    }
                    onChange={(e) => choose(other.id, e.target.checked)}
                  />
                  {t('tools.allowInProject')}
                </label>
              )}
              {!current && (
                <button
                  type="button"
                  className="link"
                  aria-label={t('tools.view', { source })}
                  onClick={() => reveal(other)}
                >
                  {t('tools.viewItem')}
                </button>
              )}
            </div>
          );
        })}
        {catalog.scope === 'member' && catalog.editProject && (
          <button
            type="button"
            className="link"
            onClick={() => {
              catalog.editProject?.();
              reveal(item);
            }}
          >
            {t('tools.selectInProject')}
          </button>
        )}
      </div>
    </details>
  );
}
