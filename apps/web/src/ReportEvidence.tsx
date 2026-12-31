import { type ReactNode } from 'react';
import type { ExternalReport } from '../../../packages/contracts/index';
import { isExternalReport } from '../../../packages/contracts/externalReport';
import { t as tr } from './i18n';
import { CommitId } from './CommitId';
import { Markdown } from './Markdown';
import { cautions, readableText } from './readableText';
import { fileLabel } from './reviewDiff';
import type { WorkScope } from './resultData';
import { isCurrent } from './resultData';

type Checks = NonNullable<ExternalReport['checks']>;
export type Metrics = NonNullable<ExternalReport['metrics']>;

export function Comparison({ rows }: { rows?: Metrics }) {
  if (!rows?.length) return null;
  return (
    <div className="report-comparison">
      <table>
        <caption>{tr('tasks.comparison')}</caption>
        <thead>
          <tr>
            <th scope="col">{tr('tasks.measure')}</th>
            <th scope="col">{tr('tasks.priorValue')}</th>
            <th scope="col">{tr('tasks.newValue')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ name, before, after }, i) => (
            <tr key={i}>
              <th scope="row">{name}</th>
              <td>{before}</td>
              <td>{after}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Items({
  label,
  items,
  alert = false,
}: {
  label: string;
  items?: string[];
  alert?: boolean;
}) {
  if (!items?.length) return null;
  const list = [...new Set(items)];
  const entry = (item: string) => <li key={item}>{readableText(item).text}</li>;
  return (
    <div className={'report-points' + (alert ? ' report-warning' : '')}>
      <strong>{label}</strong>
      <ul>{(alert ? list : list.slice(0, 5)).map(entry)}</ul>
      {!alert && list.length > 5 && (
        <details className="report-original">
          <summary>{tr('tasks.moreRows', { total: list.length - 5 })}</summary>
          <ul>{list.slice(5).map(entry)}</ul>
        </details>
      )}
    </div>
  );
}

export function checkName(status: Checks[number]['status']) {
  return tr(
    status === 'passed'
      ? 'delivery.passed'
      : status === 'failed'
        ? 'delivery.failed'
        : status === 'skipped'
          ? 'delivery.skipped'
          : 'tasks.unverifiedResult',
  );
}

function ExternalFiles({ files }: { files: NonNullable<ExternalReport['files']> }) {
  return (
    <details className="report-original">
      <summary>{tr('tasks.reportedFiles', { total: files.length })}</summary>
      <ul className="report-file-list">
        {files.map(({ path, kind, added, removed }, i) => {
          const { name, folder } = fileLabel(path);
          return (
            <li key={i}>
              <span>
                <bdi>{name}</bdi>{' '}
                {kind && (
                  <small>
                    {tr(
                      (
                        {
                          added: 'tasks.opAdd',
                          deleted: 'tasks.opRemove',
                          modified: 'delivery.modified',
                          moved: 'tasks.opMove',
                        } as const
                      )[kind],
                    )}
                  </small>
                )}
                {folder && (
                  <small className="report-folder">
                    <bdi>{folder}/</bdi>
                  </small>
                )}
              </span>
              <span className="rd-stats">
                {added !== undefined && <span>+{added}</span>}
                {removed !== undefined && <span>−{removed}</span>}
              </span>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

// No file opening or remote links for untrusted, externally supplied evidence.
export function ExternalEvidence({ details }: { details: ExternalReport }) {
  const { checks, commits, files, metrics } = details;
  const titled = commits?.flatMap((c) => (c.title ? [c.title] : []));
  return (
    <>
      <Items
        label={tr('tasks.mainChanges')}
        items={details.changes?.length ? details.changes : titled}
      />
      <Comparison rows={metrics} />
      {checks?.length ? (
        <div className="report-points">
          <strong>{tr('tasks.reportChecks')}</strong>
          <ul className="report-file-list">
            {checks.map(({ status, name, detail }, i) => (
              <li key={i}>
                <span>
                  {detail ? (
                    <details className="report-original">
                      <summary>{name}</summary>
                      <span className="report-raw">{detail}</span>
                    </details>
                  ) : (
                    name
                  )}
                </span>
                <b className={status !== 'passed' ? 'report-attention' : ''}>{checkName(status)}</b>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="report-caption">{tr('tasks.undocumented')}</p>
      )}
      {details.original && (
        <p>
          {tr('tasks.submittedStatus')} ·{' '}
          <b>
            {tr(
              details.original === 'applied'
                ? 'tasks.sourceApplied'
                : details.original === 'unchanged'
                  ? 'tasks.sourceUntouched'
                  : 'tasks.sourceUnknown',
            )}
          </b>
        </p>
      )}
      {details.next && (
        <p>
          <strong>{tr('tasks.reportNext')}</strong> · {details.next}
        </p>
      )}
      {!!files?.length && <ExternalFiles files={files} />}
      {!!commits?.length && (
        <details className="report-original">
          <summary>{tr('tasks.reportedCommits', { total: commits.length })}</summary>
          <ul className="report-file-list">
            {commits.map(({ id, title }, i) => (
              <li key={i}>
                <span>{title || tr('tasks.noTitle')}</span>
                <CommitId id={id} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

export function SubmittedReport({ scope, children }: { scope: WorkScope; children: ReactNode }) {
  const { run, post, report } = scope;
  const saved = run.settings?.externalReport;
  const details = isExternalReport(saved) ? saved : undefined;
  const body = report!.body;
  const { text, ids } = readableText(body);
  const failed = details?.checks?.some((c) => c.status === 'failed');
  const partial = details?.checks?.some((c) => c.status !== 'passed');
  const changed = text !== body;
  const notes = cautions(text);
  const latest = post.addenda
    ?.filter((item) => item.reportId === report!.id && item.runId === run.id)
    .sort((a, b) => b.version - a.version)[0];
  const hasRevisions = !!latest;
  // Keep short legacy reports in place. The original remains available even
  // when a list of identifiers is condensed or a later addendum is present.
  const compact = changed || !!details || hasRevisions || body.length > 900;
  const summary = details?.summary;
  const showBody = !details || (!summary && !failed && !partial);
  const risks = [...(details?.risks ?? []), ...(!showBody || body.length > 900 ? notes : [])];
  return (
    <div className="report-submitted">
      <span className="report-caption">{tr('tasks.externalSource')}</span>
      {(failed || partial) && (
        <p className="report-attention">
          <strong>{tr(failed ? 'tasks.failedChecks' : 'tasks.partialChecks')}</strong>
        </p>
      )}
      {summary && !partial && !hasRevisions && (
        <p className="report-lead">{readableText(summary).text}</p>
      )}
      {risks.length > 0 && <Items label={tr('tasks.reportRisks')} items={risks} alert />}
      {hasRevisions ? (
        <div className="report-points">
          <strong>{tr('tasks.updatedReport')}</strong>
          <Markdown text={latest.body} reply fileLinks={false} />
        </div>
      ) : (
        showBody && (compact ? <Markdown text={text} prose fileLinks={false} /> : children)
      )}
      {details && <ExternalEvidence details={details} />}
      {compact && (
        <details className="report-original">
          <summary>
            {hasRevisions ? tr('workflow.additionsAndVersions') : tr('tasks.technical')}
          </summary>
          <strong>{tr('tasks.readableTask')}</strong>
          <Markdown text={run.instruction || post.instruction} fileLinks={false} />
          {ids.length > 0 && (
            <div className="report-identifiers">
              <b>{tr('tasks.identifiers')}</b>
              {ids.map((id) => (
                <CommitId id={id} key={id} />
              ))}
            </div>
          )}
          {summary && (
            <p>
              {tr('tasks.extSubmit')} · {summary}
            </p>
          )}
          <strong>{tr('tasks.checkNotes')}</strong>
          {children}
          {hasRevisions && <div className="report-raw">{body}</div>}
        </details>
      )}
      {isCurrent(scope) && !post.completedAt && (
        <p className="report-decision">{tr(partial ? 'tasks.reviseFirst' : 'tasks.extReview')}</p>
      )}
    </div>
  );
}
