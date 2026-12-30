import { ChevronDown } from 'lucide-react';
import type { ResultData } from './resultData';
import { type executionMetrics, usageTotals } from './runMetrics';
import './usageReport.css';

type Attempt = ReturnType<typeof executionMetrics>['rows'][number];
type Totals = ReturnType<typeof usageTotals>;
const format = (n?: number) => n?.toLocaleString('ko-KR') ?? '—';

function TokenSplit({ totals }: { totals: Totals }) {
  return (
    <span className="usage-split">
      <span>입력 {format(totals.input)}</span>
      <span>입력 중 캐시 {format(totals.cached)}</span>
      <span>출력 {format(totals.output)}</span>
    </span>
  );
}

function ContextLine({ attempt }: { attempt: Attempt }) {
  const context = attempt.sent && attempt.detail?.contextUse;
  if (!context) return null;
  const by = context.memorySources;
  const origins =
    by &&
    [
      by.owner && '대표 ' + by.owner,
      by.verified && '검증 기록 ' + by.verified,
      by.inferred && 'AI 추정 ' + by.inferred,
      by.domain && '도메인 ' + by.domain,
    ]
      .filter(Boolean)
      .join(' · ');
  return (
    <span className="usage-split">
      <span>
        파일 본문 {format(context.sourceCount)}개
        {context.sourceBytes > 0 && ' (' + format(context.sourceBytes) + '바이트)'}
      </span>
      <span>
        기억 전달 {format(context.memoryCount)}건{origins && ' (' + origins + ')'}
        {!!context.memoryReasons?.length && ' · ' + context.memoryReasons.join(' · ')}
      </span>
      {!!context.excludedMemoryCount && (
        <span>
          기억 제외 {format(context.excludedMemoryCount)}건
          {context.excludedMemoryBytes !== undefined &&
            ' (본문 ' + format(context.excludedMemoryBytes) + '바이트 제외)'}
        </span>
      )}
      <span>인계 {format(context.handoffCount)}건</span>
      {!!context.excludedSourceCount && (
        <span>
          경로만 전달 {format(context.excludedSourceCount)}개
          {context.excludedSourceBytes !== undefined &&
            ' (본문 ' + format(context.excludedSourceBytes) + '바이트 제외)'}
        </span>
      )}
      {context.savedBytes > 0 && <span>중복 제거 {format(context.savedBytes)}바이트</span>}
    </span>
  );
}

function CallDetails({ attempt }: { attempt: Attempt }) {
  const totals = usageTotals([attempt]);
  const detail = attempt.detail;
  if (!detail) return null;
  return (
    <>
      {totals.bytes !== undefined && <span>요청문 {format(totals.bytes)}바이트</span>}
      {!!detail.toolCalls?.length && (
        <ul className="usage-tools">
          {detail.toolCalls.map((call, i) => (
            <li key={i}>
              {call.kind === 'search' ? '자료 탐색' : '추가 검토'} · {format(call.tokens)} 토큰
              <span>
                입력 {format(call.tokenSplit?.input)} · 입력 중 캐시{' '}
                {format(call.tokenSplit?.cachedInput)} · 출력 {format(call.tokenSplit?.output)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Partial({ totals }: { totals: Totals }) {
  return totals.known > 0 && totals.known < totals.calls ? (
    <span>
      {' '}
      ({totals.calls}회 중 {totals.known}회만 집계)
    </span>
  ) : null;
}

export function ExecutionUsage({ attempt }: { attempt: Attempt }) {
  const totals = usageTotals([attempt]);
  if (!totals.calls) return null;
  return (
    <div className="usage-node">
      <TokenSplit totals={totals} />
      <Partial totals={totals} />
      <ContextLine attempt={attempt} />
      {(totals.tools > 0 || totals.bytes !== undefined) && (
        <details>
          <summary>
            요청문 크기{totals.tools > 0 && ' · 추가 호출 ' + totals.tools + '회 포함'}
            <ChevronDown size={16} />
          </summary>
          <CallDetails attempt={attempt} />
          <small>크기는 UTF-8 텍스트 기준입니다. — 표시는 미확인입니다.</small>
        </details>
      )}
    </div>
  );
}

export function UsageReport({ metrics }: { metrics: ResultData['metrics'] }) {
  const { totals, rows, repairs } = metrics;
  if (!rows.length) return <>실행 기록 없음</>;
  return (
    <div className="usage-report">
      {totals.calls > 0 ? (
        <>
          확인된 AI 호출 {format(totals.calls)}회 ·{' '}
          {totals.tokens === undefined ? '토큰 수 미확인' : format(totals.tokens) + ' 토큰'}
          <Partial totals={totals} />
        </>
      ) : (
        'AI 호출 미확인'
      )}
      {repairs > 0 && <> · 자동 보완 {repairs}회</>}
      <details>
        <summary>
          직원별 사용량과 전달 자료
          <ChevronDown size={16} />
        </summary>
        <TokenSplit totals={totals} />
        <ol>
          {rows.map((row) => {
            const t = usageTotals([row]);
            return (
              <li key={row.id}>
                <div>
                  <b>
                    {row.name && row.name + ' · '}
                    {row.title}
                  </b>
                  <span>
                    {t.calls ? format(t.tokens) + ' 토큰' : '호출 미확인'}
                    <Partial totals={t} />
                  </span>
                </div>
                {row.detail && (
                  <span>
                    {row.detail.confirmed ? '실행' : '요청'} 모델 {row.detail.model} · 추론{' '}
                    {row.detail.effort}
                    {t.tools > 0 && ' · 추가 호출 ' + t.tools + '회 포함'}
                  </span>
                )}
                {!!t.calls && <TokenSplit totals={t} />}
                <ContextLine attempt={row} />
                <CallDetails attempt={row} />
              </li>
            );
          })}
        </ol>
        <small>
          — 표시는 미확인입니다. 캐시는 입력에 포함됩니다. 요청문과 중복 제거 크기는 UTF-8 텍스트
          기준입니다. 기억은 전달 건수만 확인할 수 있습니다. 단가와 실청구액은 미확인입니다.
        </small>
      </details>
    </div>
  );
}
