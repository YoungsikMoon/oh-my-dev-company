import { catalogSource, skillLabels, catalogDescription } from './skillCopy.ts';
import { t } from './i18n.ts';
import { useId, useState, type ComponentProps } from 'react';
import { ChevronRight, Play, X } from 'lucide-react';

import type { skillPlan } from '../../../packages/contracts/skillRun.ts';
import type { CatalogProps } from './AiCatalog';
import type { SkillFilters, SkillInfo } from './skillCatalog';
import { origin } from './catalogModel';
import { ReviewButton } from './CatalogChanges';
import type { ChangeRow } from './catalogChangeModel';
import { SourceComparison, modeLabels } from './SkillOverview';
import { SkillRunDialog } from './SkillRunDialog';

export function SelectedFilters({
  filters,
  setFilters,
}: {
  filters: SkillFilters;
  setFilters: (next: SkillFilters) => void;
}) {
  const active = [
    ['status', filters.status && skillLabels[filters.status]],
    ['duplicates', filters.duplicates && t('tools.duplicateNames')],
    ['access', filters.access === 'direct' && t('tools.allowDirectRuns')],
    ['mode', filters.mode && modeLabels[filters.mode]],
  ] as const;
  return (
    <div className="skill-conditions">
      {active.map(
        ([key, label]) =>
          label && (
            <button
              type="button"
              key={key}
              aria-label={t('tools.clearFilter', { filter: label })}
              onClick={() => setFilters({ ...filters, [key]: undefined })}
            >
              {label}
              <X size={13} aria-hidden="true" />
            </button>
          ),
      )}
      <button type="button" className="link" onClick={() => setFilters({})}>
        {t('tools.resetFilters')}
      </button>
    </div>
  );
}

type Props = ComponentProps<typeof SourceComparison> & {
  catalog: Extract<CatalogProps, { scope: 'system' }>;
  skill: SkillInfo;
  selected: boolean;
  disabled: boolean;
  review?: ChangeRow;
  scopeName: string;
  plan: ReturnType<typeof skillPlan> | null;
};

export function GlobalSkillRow({
  skill,
  selected,
  disabled,
  review,
  scopeName,
  plan,
  ...comparison
}: Props) {
  const { catalog, item, choose } = comparison;
  const [show, setShow] = useState(false);
  const [running, openRun] = useState(false);
  const detailId = useId();
  const source = catalogSource(item);
  const provider = [skill.pluginName || origin(item), skill.version].filter(Boolean).join(' · ');
  const title = item.name + ' · ' + provider;
  const caption = plan?.title ?? (review ? t('tools.reviewChanges') : '');
  const hasDescription =
    catalogDescription(item) && catalogDescription(item) !== t('tools.localSkill');
  // The PC inventory limits its description preview to 180 characters.
  let description = catalogDescription(item);
  if (!item.managed && description?.length === 180 && !/[.!?。…]$/.test(description)) {
    const sentence = description.replace(/([.!?。])\s+[^.!?。]{1,62}$/u, '$1');
    description =
      sentence !== description ? sentence : description.replace(/\s+\S{1,24}$/u, '') + '…';
  }
  return (
    <>
      <div className="skill-line">
        <button
          className="catalog-toggle"
          type="button"
          aria-expanded={show}
          aria-controls={detailId}
          onClick={() => setShow(!show)}
        >
          <ChevronRight size={15} aria-hidden="true" />
          <span>
            <strong>{item.name}</strong>
            <small>
              {caption && caption + ' · '}
              {provider}
            </small>
          </span>
        </button>
        <span className="skill-assignment" data-status={skill.status} title={skill.reason}>
          {skill.status === 'ready' ? t('tools.assignable') : skillLabels[skill.status]}
        </span>
        {review ? (
          <ReviewButton ctx={catalog} change={catalog.change} row={review} scopeName={scopeName} />
        ) : (
          <>
            {plan && selected ? (
              <button
                type="button"
                className="skill-launch"
                disabled={catalog.locked}
                aria-label={t('tools.runDirectly', { name: title })}
                onClick={() => openRun(true)}
              >
                <Play size={13} aria-hidden="true" />
                {t('tools.catalogEntryRunDirectly')}
              </button>
            ) : (
              <span className="skill-no-run">{!plan ? t('tools.runRestricted') : ''}</span>
            )}
            <label
              className="catalog-grant"
              title={disabled ? t('tools.checkRequirements') : t('tools.allowUse')}
            >
              <input
                type="checkbox"
                aria-label={t('tools.catalogEntryAllow', { name: item.name, source })}
                checked={selected}
                disabled={disabled}
                onChange={(e) => choose(item.id, e.target.checked)}
              />
              {t('tools.allow')}
            </label>
          </>
        )}
      </div>
      <div className="catalog-details" id={detailId} hidden={!show}>
        <dl>
          {hasDescription && (
            <>
              <dt>{t('tools.description')}</dt>
              <dd>{description}</dd>
            </>
          )}
          <dt>{t('tools.teamAssignment')}</dt>
          <dd>
            {skill.reason} {!plan && skill.action}
          </dd>
          {plan && (
            <>
              <dt>{t('tools.catalogEntryRunDirectly')}</dt>
              <dd>{plan.description}</dd>
            </>
          )}
          {!!item.dependencies?.length && (
            <>
              <dt>{t('tools.globalSkillRowRequiredMcp')}</dt>
              <dd>{item.dependencies.join(', ')}</dd>
            </>
          )}
          <dt>{t('tools.globalSkillRowSource')}</dt>
          <dd>{source}</dd>
          {!item.managed && (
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
        <SourceComparison {...comparison} />
        {item.managed && !item.pluginId && (
          <button
            className="link"
            type="button"
            aria-label={t('tools.delete', { name: item.name })}
            disabled={catalog.locked}
            onClick={() => catalog.manage('remove', item)}
          >
            {t('tools.removeFromApp')}
          </button>
        )}
      </div>
      {running && <SkillRunDialog item={item} data={catalog.data} onClose={() => openRun(false)} />}
    </>
  );
}
