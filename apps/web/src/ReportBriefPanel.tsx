import type { ReactNode } from 'react';
import type { DeliveryState } from './DeliveryReview';
import type { WorkScope } from './resultData';
import { briefReport } from './reportBrief';
import './reportBrief.css';

export function ReportBrief({
  scope,
  delivery,
  children,
  label = '보고 원문과 근거',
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
      <dl className="report-brief" aria-label="최종 보고 요약">
        <dt>결론</dt>
        <dd>
          <strong>{summary.conclusion}</strong>
        </dd>
        <dt>주요 변경</dt>
        <dd>{summary.changes}</dd>
        <dt>검증 결과</dt>
        <dd>{summary.checks}</dd>
        <dt>변경 파일</dt>
        <dd>{summary.files}</dd>
        <dt>미확인·위험</dt>
        <dd>{summary.risk}</dd>
        <dt>대표 결정</dt>
        <dd>{summary.decision}</dd>
      </dl>
      <details className="report-original">
        <summary>{label}</summary>
        {children}
      </details>
    </>
  );
}
