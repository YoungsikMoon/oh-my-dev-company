import { t as tr } from './i18n.ts';
import type { ReactNode } from 'react';
import type { DeliveryState } from './DeliveryReview';
import type { WorkScope } from './resultData';
import { briefReport } from './reportBrief';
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
  if (!summary) return <>{children}</>;
  return (
    <>
      <dl className="report-brief" aria-label={tr('workflow.reportSummary')}>
        <div className="report-outcome">
          <dt>{tr('workflow.conclusion')}</dt>
          <dd>
            <strong>{summary.conclusion}</strong>
          </dd>
        </div>
        <div className="report-next">
          <dt>{tr('workflow.ownerDecision2')}</dt>
          <dd>{summary.decision}</dd>
        </div>
        <div>
          <dt>{tr('workflow.risksAndUnknowns')}</dt>
          <dd>{summary.risk}</dd>
        </div>
        <div className="report-description">
          <dt>{tr('workflow.highlights')}</dt>
          <dd>{summary.changes}</dd>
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
      <details className="report-original">
        <summary>{label}</summary>
        {children}
      </details>
    </>
  );
}
