import {
  diagnoseSkill,
  skillLabels,
  catalogSource,
  catalogDescription,
  catalogName,
} from './skillCopy.ts';
import { t } from './i18n.ts';
import { useState } from 'react';
import { automationCandidate } from '../../../packages/contracts/skillAvailability.ts';
import { type AiGlobalSettings, type CatalogItem } from '../../../packages/contracts/ai.ts';
import { Editor } from './ManagementForms';
import { kinds, type CatalogScope, type Kind } from './catalogModel';
import {
  bulkRemovable,
  catalogUpdates,
  removeRecords,
  reviewSkill,
  visibleChanges,
  type ChangeRow,
  type Selection,
} from './catalogChangeModel';
import './catalogChanges.css';

const sections = {
  get review() {
    return t('tools.reviewChanges');
  },
  get ambiguous() {
    return t('tools.matchingNamesCheckSource');
  },
  get missing() {
    return t('tools.missingFromScan');
  },
  get retained() {
    return t('tools.assignmentsRetainedAfterUpdate');
  },
};
const explanations = {
  get review() {
    return t('tools.previousAssignmentsWereNotTransferredReviewThe');
  },
  get ambiguous() {
    return t('tools.multipleSourcesOrCandidatesHaveTheSame');
  },
  get missing() {
    return t('tools.checkTheSearchScopeAndScanWarnings');
  },
  get retained() {
    return t('tools.existingAssignmentsWereRetainedNoNeedTo');
  },
};
const label = (item: CatalogItem) => catalogName(item) + (item.version ? ' · ' + item.version : '');
function difference(row: ChangeRow) {
  const { before, after } = row;
  if (before?.kind !== 'skill' || !after) return '';
  if (before.digest && after.digest && before.digest !== after.digest)
    return t('tools.skillInstructionsChanged');
  if (before.digest && before.digest === after.digest) return t('tools.skillInstructionsUnchanged');
  return t('tools.noComparisonData');
}
function Metadata({ title, item }: { title: string; item: CatalogItem }) {
  return (
    <div className="catalog-history-side">
      <small>{title}</small>
      <strong>{label(item)}</strong>
      <p>{catalogDescription(item) || t('tools.noDescription')}</p>
      <p>{t('tools.source', { source: catalogSource(item) })}</p>
      <p>
        {t('tools.status')}{' '}
        {item.enabled === undefined
          ? t('tools.unknown')
          : item.enabled
            ? t('tools.enabled')
            : t('tools.disabled')}
      </p>
      <p>
        {t('tools.requiredMcp')} {item.dependencies?.join(', ') || t('tools.none')}
      </p>
    </div>
  );
}

type Controls = {
  ctx: CatalogScope;
  change: (next: Selection) => void;
  scopeName: string;
};

function saveHint(ctx: CatalogScope) {
  const save =
    ctx.scope === 'system' ? t('tools.saveGlobalSettings') : t('tools.saveProjectAiSettings');
  return t('tools.closeThisWindowAndSelectInSettings', { action: save });
}

export function ReviewButton({ ctx, change, row, scopeName }: Controls & { row: ChangeRow }) {
  const [version, open] = useState<number>();
  const { before, after } = row;
  if (!before || !after) return null;
  const excludes = row.assignmentCode === 'off';
  const diagnosis = after.kind === 'skill' ? diagnoseSkill(after) : undefined;
  const review = version === undefined ? undefined : reviewSkill(ctx, row);
  return (
    <>
      <button
        type="button"
        className="outline"
        aria-label={t('tools.reviewChangesTo', { name: before.name })}
        onClick={() => open(ctx.data.version)}
      >
        {t('tools.catalogChangesReviewChanges')}
      </button>
      {review && (
        <Editor
          title={t('tools.reviewSkillChanges')}
          label={excludes ? t('tools.keepDisabled') : t('tools.allowAgain')}
          width="md"
          close={() => open(undefined)}
          busy={false}
          stale={version !== ctx.data.version}
          disabled={!review.replacement}
          submit={async () => {
            if (!review.replacement || ctx.data.version !== version) return false;
            change(review.replacement);
            return true;
          }}
        >
          <p>
            <strong>
              {scopeName} · {row.assignment}
            </strong>{' '}
            · {difference(row)}
          </p>
          <div className="catalog-history-compare">
            <Metadata title={t('tools.previousAssignment')} item={before} />
            <Metadata title={t('tools.currentScan')} item={after} />
          </div>
          <p>{t('tools.descriptionsAndSettingsWereComparedCheckThe')}</p>
          {diagnosis?.status === 'limited' && !excludes && (
            <p className="ai-warn">
              <strong>{skillLabels[diagnosis.status]}</strong> · {diagnosis.reason}{' '}
              {diagnosis.action}{' '}
              {ctx.scope !== 'system' && automationCandidate(ctx.data, after)
                ? t('tools.thisProjectCanAlsoUseTheSkill')
                : t('tools.assignThisSkillDirectlyOrEnableExtended')}
            </p>
          )}
          {review.issue ? (
            <p className="ai-warn" role="alert">
              {review.issue}
            </p>
          ) : (
            <>
              <p>
                {excludes
                  ? t('tools.keepTheNewSkillExcludedFromAutomatic')
                  : t('tools.replaceThePreviousSkillForThisScope')}
              </p>
              {ctx.scope === 'project' && <p>{t('tools.individualExclusionsRemain')}</p>}
              <p className="ai-note">{saveHint(ctx)}</p>
            </>
          )}
        </Editor>
      )}
    </>
  );
}

function RecordName({ row, index }: { row: ChangeRow; index: number }) {
  const { before, after, kind, status } = row;
  let title = before ? label(before) : t('tools.previousRecord', { count: index + 1 });
  if (before && after && status !== 'ambiguous') {
    if (before.name !== after.name) title += ' → ' + label(after);
    else if (before.version !== after.version)
      title =
        before.name +
        ' · ' +
        (before.version || t('tools.noVersionListed')) +
        ' → ' +
        (after.version || t('tools.noVersionListed'));
    else if (!before.version) title += t('tools.catalogChangesNoVersionListed');
  }
  return (
    <div>
      <strong>{title}</strong>
      <small>
        {kind !== 'unknown' && kinds[kind].label + ' · '}
        {row.assignment}
        {after && difference(row) && ' · ' + difference(row)}
      </small>
      <details>
        <summary>{t('tools.sourceAndIdentifier')}</summary>
        {before && <p>{catalogSource(before)}</p>}
        <code>{before?.id ?? row.id}</code>
        {after && (
          <>
            <p>{catalogSource(after)}</p>
            <code>{after.id}</code>
          </>
        )}
      </details>
    </div>
  );
}
const groupSize = 6;
function Group({
  rows,
  status,
  controls,
  legacy,
}: {
  rows: ChangeRow[];
  status: ChangeRow['status'];
  controls: Controls;
  legacy?: boolean;
}) {
  const [size, show] = useState(groupSize);
  const [removal, setRemoval] = useState<{
    version: number;
    records: ChangeRow[];
    bulk: boolean;
  }>();
  if (!rows.length) return null;
  const { ctx, change, scopeName } = controls;
  const available = bulkRemovable(rows);
  const remove = (records: ChangeRow[], bulk = false) =>
    setRemoval({ version: ctx.data.version, records, bulk });
  const heading = legacy ? t('tools.unclassifiedRecords') : sections[status];
  return (
    <details className={'catalog-history ' + status} open={status === 'review' || undefined}>
      <summary>{t('tools.label', { heading, count: rows.length })}</summary>
      <p>{legacy ? t('tools.nameAndTypeWereNotSavedSo') : explanations[status]}</p>
      {available.length > 0 && rows.length > 1 && (
        <div className="catalog-tool-line">
          <button type="button" className="outline" onClick={() => remove(available, true)}>
            {t('tools.clearMissingRecords', { count: available.length })}
          </button>
          <small>{t('tools.reviewAlwaysUseAndDonTUse')}</small>
        </div>
      )}
      {rows.slice(0, size).map((row, index) => (
        <div className="catalog-tool-line" key={row.before?.id ?? row.id}>
          <RecordName row={row} index={index} />
          {status === 'review' && row.kind === 'skill' && row.after?.kind === 'skill' && (
            <ReviewButton {...controls} row={row} />
          )}
          {status === 'review' && row.kind !== 'skill' && (
            <small>{t('tools.checkTheNewItemInTheList')}</small>
          )}
          {status !== 'retained' && (
            <button
              type="button"
              className="link"
              aria-label={
                (row.before?.name ?? t('tools.previousRecord', { count: index + 1 })) +
                t('tools.unassignSuffix')
              }
              onClick={() => remove([row])}
            >
              {t('tools.removeAssignment')}
            </button>
          )}
        </div>
      ))}
      {rows.length > size && (
        <button type="button" className="link" onClick={() => show(size + groupSize)}>
          {t('tools.showMore', { count: Math.min(rows.length - size, groupSize) })}
        </button>
      )}
      {removal && (
        <Editor
          title={
            removal.bulk
              ? t('tools.catalogChangesClearMissingRecords')
              : t('tools.removeThisAssignment')
          }
          label={
            removal.bulk
              ? t('tools.clear', { count: removal.records.length })
              : t('tools.removeAssignment')
          }
          busy={false}
          close={() => setRemoval(undefined)}
          stale={removal.version !== ctx.data.version}
          submit={async () => {
            if (removal.version !== ctx.data.version) return false;
            const { selection } = catalogUpdates(ctx);
            change(removeRecords(selection, removal.records));
            return true;
          }}
        >
          <strong>
            {scopeName} ·{' '}
            {removal.bulk
              ? t('tools.missingRecords', { count: removal.records.length })
              : (removal.records[0].before?.name ?? t('tools.catalogChangesPreviousRecord')) +
                ' · ' +
                removal.records[0].assignment}
          </strong>
          <p>{t('tools.removesAssignmentsInThisScopeOnlyOriginal')}</p>
          {removal.bulk && <p>{t('tools.coversAllPagesRegardlessOfSearchTerms')}</p>}
          {removal.records.some((r) => r.assignmentCode === 'required') && (
            <p className="ai-warn">{t('tools.thisSkillWillNoLongerBeRequired')}</p>
          )}
          {removal.records.some((r) => r.assignmentCode === 'off') && (
            <p className="ai-warn">{t('tools.ifThisSkillIsFoundAgainAutomatic')}</p>
          )}
          {ctx.scope === 'project' && removal.records.some((r) => r.kind === 'mcp') && (
            <p>{t('tools.savedProjectQueryValuesForRemovedTools')}</p>
          )}
          <p className="ai-note">{saveHint(ctx)}</p>
        </Editor>
      )}
    </details>
  );
}

export function CatalogChanges({
  rows,
  kind,
  ...controls
}: Controls & { rows: ChangeRow[]; kind: Kind | 'any' | 'unknown' }) {
  const relevant = visibleChanges(rows, kind);
  const unknown = kind === 'any' ? visibleChanges(rows, 'unknown') : [];
  const { ctx } = controls;
  const key = [ctx.scope, ctx.scope === 'member' && ctx.role, kind].join('/');
  return (
    <>
      {(Object.keys(sections) as ChangeRow['status'][]).map((status) => (
        <Group
          key={key + status}
          status={status}
          controls={controls}
          legacy={kind === 'unknown'}
          rows={relevant.filter((r) => r.status === status)}
        />
      ))}
      {!!unknown.length && (
        <Group key={key + 'legacy'} status="missing" controls={controls} legacy rows={unknown} />
      )}
    </>
  );
}

export function LegacyCatalogChanges({
  data,
  change,
}: {
  data: AiGlobalSettings;
  change: (allow: string[]) => void;
}) {
  const ctx = { scope: 'system' as const, data };
  return (
    <CatalogChanges
      ctx={ctx}
      kind="unknown"
      scopeName={t('tools.allProjects')}
      rows={catalogUpdates(ctx).rows}
      change={({ allow }) => change(allow)}
    />
  );
}
