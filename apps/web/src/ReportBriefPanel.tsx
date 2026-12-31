import { t as tr } from './i18n.ts';
import type { ReactNode } from 'react';
import type { DeliveryState } from './DeliveryReview';
import type { WorkScope } from './resultData';
import { briefReport, reportFacts } from './reportBrief';
import { matchesRound } from './resultData';
import { Items, Comparison, SubmittedReport } from './ReportEvidence';
import { Markdown } from './Markdown';
import { readableText } from './readableText';
import { locale } from './i18n';
import './reportBrief.css';

export function ReportBrief({
  scope,
  delivery,
  children,
  label = tr('workflow.originalReportAndEvidence'),
}: {
  scope: WorkScope;
  delivery: DeliveryState;
  children: ReactNode;
  label?: string;
}) {
  const summary = briefReport(scope, delivery);
  const { report, post, run } = scope;
  if (report?.external && matchesRound(scope))
    return <SubmittedReport scope={scope}>{children}</SubmittedReport>;
  if (!summary) return <>{children}</>;
  const { brief, checks, failed, partial } = reportFacts(scope, delivery);
  const revised = post.addenda?.some((item) => item.reportId === report?.id);
  const current =
    brief && !failed && !revised && brief.review === 'passed' && run.status === 'succeeded'
      ? brief
      : undefined;
  const remotePending = post.githubState && post.githubState !== 'succeeded';
  const highlights =
    current?.conclusion && !partial && !remotePending && !post.completedAt
      ? readableText(current.conclusion).text
      : '';
  const issues = [...(brief?.risks ?? []), ...(brief?.unverified ?? [])];
  const number = new Intl.NumberFormat(locale(), { maximumFractionDigits: 3 });
  const performance = brief?.performance.map((m) => ({
    name: m.criterion + ' · ' + tr('tasks.medianBatch', { total: m.runsPerBatch }),
    before: number.format(m.beforeMs) + ' ms',
    after: number.format(m.afterMs) + ' ms',
  }));
  return (
    <>
      <dl className="report-brief" aria-label={tr('workflow.reportSummary')}>
        <div className="report-outcome">
          <dt>{tr('workflow.conclusion')}</dt>
          <dd>
            <strong>{highlights || summary.conclusion}</strong>
          </dd>
        </div>
        <div className="report-next">
          <dt>{tr('workflow.ownerDecision2')}</dt>
          <dd>{summary.decision}</dd>
        </div>
        <div>
          <dt>{tr('workflow.risksAndUnknowns')}</dt>
          <dd className={failed || partial || issues.length ? 'report-attention' : ''}>
            {partial && !failed && <p>{tr('tasks.partialChecks')}</p>}
            {summary.risk}
            {issues.length > 0 && (
              <ul>
                {issues.map((line, i) => (
                  <li key={i}>{readableText(line).text}</li>
                ))}
              </ul>
            )}
          </dd>
        </div>
        <div className="report-description">
          <dt>{tr('workflow.highlights')}</dt>
          <dd>
            {highlights
              ? summary.conclusion
              : partial
                ? tr('workflow.expandTheOriginalReportAndEvidence')
                : summary.changes}
            {current?.impact && (
              <p>
                <b>{tr('tasks.impact')}</b> · {readableText(current.impact).text}
              </p>
            )}
          </dd>
        </div>
        <div>
          <dt>{tr('workflow.checks')}</dt>
          <dd>{summary.checks}</dd>
        </div>
        <div>
          <dt>{tr('delivery.changedFiles')}</dt>
          <dd>{summary.files}</dd>
        </div>
      </dl>
      {current?.deliverable && <Markdown text={current.deliverable} runId={run.id} reply />}
      {current?.problem && (
        <p>
          <b>{tr('tasks.finding')}</b> · {readableText(current.problem).text}
        </p>
      )}
      {current?.solution && (
        <p>
          <b>{tr('tasks.resolution')}</b> · {readableText(current.solution).text}
        </p>
      )}
      <Items label={tr('tasks.mainChanges')} items={current?.changes} />
      <Comparison rows={performance} />
      {current?.next && !post.completedAt && !remotePending && (
        <p>
          <strong>{tr('tasks.reportNext')}</strong> · {readableText(current.next).text}
        </p>
      )}
      {!!checks.length && (
        <details className="report-original">
          <summary>
            {tr('tasks.testDetails', { total: checks.length })} · {tr('delivery.passed')}{' '}
            {checks.filter((c) => c.status === 'passed').length} / {checks.length}
          </summary>
          <ul>
            {checks.map((check, i) => (
              <li key={i} className="report-raw">
                <b>
                  {tr(
                    check.status === 'failed'
                      ? 'delivery.failed'
                      : check.status === 'passed'
                        ? 'delivery.passed'
                        : 'tasks.unverifiedResult',
                  )}
                </b>{' '}
                · {check.text}
              </li>
            ))}
          </ul>
        </details>
      )}
      <details className="report-original">
        <summary>{label}</summary>
        {children}
      </details>
    </>
  );
}
