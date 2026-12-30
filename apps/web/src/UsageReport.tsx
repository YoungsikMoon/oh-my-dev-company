import { counter, t as tr, locale } from './i18n.ts';
import { ChevronDown } from 'lucide-react';
import type { ResultData } from './resultData';
import { type executionMetrics, usageTotals } from './runMetrics';
import './usageReport.css';

type Attempt = ReturnType<typeof executionMetrics>['rows'][number];
type Totals = ReturnType<typeof usageTotals>;
const format = (n?: number) => n?.toLocaleString(locale()) ?? '—';

function TokenSplit({ totals }: { totals: Totals }) {
  return (
    <span className="usage-split">
      <span>
        {tr('delivery.input')} {format(totals.input)}
      </span>
      <span>
        {tr('delivery.cachedInput')} {format(totals.cached)}
      </span>
      <span>
        {tr('delivery.output')} {format(totals.output)}
      </span>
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
      by.owner && tr('delivery.owner') + by.owner,
      by.verified && tr('delivery.verification') + by.verified,
      by.inferred && tr('delivery.aiEstimate') + by.inferred,
      by.domain && tr('projects.domains') + by.domain,
    ]
      .filter(Boolean)
      .join(' · ');
  return (
    <span className="usage-split">
      <span>
        {tr('delivery.fileContents')} {format(context.sourceCount)}
        {counter('items')}
        {context.sourceBytes > 0 && ' (' + format(context.sourceBytes) + tr('delivery.bytes')}
      </span>
      <span>
        {tr('delivery.memoriesSent')} {format(context.memoryCount)}
        {counter('entries')}
        {origins && ' (' + origins + ')'}
        {!!context.memoryReasons?.length && ' · ' + context.memoryReasons.join(' · ')}
      </span>
      {!!context.excludedMemoryCount && (
        <span>
          {tr('delivery.memoriesExcluded')} {format(context.excludedMemoryCount)}
          {counter('entries')}
          {context.excludedMemoryBytes !== undefined &&
            tr('delivery.text') +
              format(context.excludedMemoryBytes) +
              tr('delivery.bytesExcluded')}
        </span>
      )}
      <span>
        {tr('chat.handoff')} {format(context.handoffCount)}
        {counter('entries')}
      </span>
      {!!context.excludedSourceCount && (
        <span>
          {tr('delivery.pathsOnly')} {format(context.excludedSourceCount)}
          {counter('items')}
          {context.excludedSourceBytes !== undefined &&
            tr('delivery.text') +
              format(context.excludedSourceBytes) +
              tr('delivery.bytesExcluded')}
        </span>
      )}
      {context.savedBytes > 0 && (
        <span>
          {tr('delivery.deduplicated')} {format(context.savedBytes)}
          {tr('delivery.bytes2')}
        </span>
      )}
    </span>
  );
}

function CallDetails({ attempt }: { attempt: Attempt }) {
  const totals = usageTotals([attempt]);
  const detail = attempt.detail;
  if (!detail) return null;
  return (
    <>
      {totals.bytes !== undefined && (
        <span>
          {tr('delivery.prompt')} {format(totals.bytes)}
          {tr('delivery.bytes2')}
        </span>
      )}
      {!!detail.toolCalls?.length && (
        <ul className="usage-tools">
          {detail.toolCalls.map((call, i) => (
            <li key={i}>
              {call.kind === 'search' ? tr('delivery.discovery') : tr('delivery.additionalReview')}{' '}
              · {format(call.tokens)} {tr('delivery.tokens')}
              <span>
                {tr('delivery.input')} {format(call.tokenSplit?.input)}{' '}
                {tr('delivery.cachedInput2')} {format(call.tokenSplit?.cachedInput)}{' '}
                {tr('delivery.output2')} {format(call.tokenSplit?.output)}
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
      ({totals.calls}
      {tr('delivery.calls2')} {totals.known}
      {tr('delivery.counted')}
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
            {tr('delivery.promptSize')}
            {totals.tools > 0 && tr('delivery.extraCalls') + totals.tools + tr('delivery.included')}
            <ChevronDown size={16} />
          </summary>
          <CallDetails attempt={attempt} />
          <small>{tr('delivery.sizesUseUtf8TextADashMeans')}</small>
        </details>
      )}
    </div>
  );
}

export function UsageReport({ metrics }: { metrics: ResultData['metrics'] }) {
  const { totals, rows, repairs } = metrics;
  if (!rows.length) return <>{tr('delivery.noRuns')}</>;
  return (
    <div className="usage-report">
      {totals.calls > 0 ? (
        <>
          {tr('delivery.confirmedAiCalls')} {format(totals.calls)}
          {tr('workflow.calls')}{' '}
          {totals.tokens === undefined
            ? tr('workflow.tokenCountUnknown')
            : format(totals.tokens) + tr('workflow.tokens')}
          <Partial totals={totals} />
        </>
      ) : (
        tr('delivery.aiCallsUnknown')
      )}
      {repairs > 0 && (
        <>
          {' '}
          {tr('delivery.autoRevision')} {repairs}
          {counter('times')}
        </>
      )}
      <details>
        <summary>
          {tr('delivery.usageAndInputsByMember')}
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
                    {t.calls
                      ? format(t.tokens) + tr('workflow.tokens')
                      : tr('delivery.callsUnknown')}
                    <Partial totals={t} />
                  </span>
                </div>
                {row.detail && (
                  <span>
                    {row.detail.confirmed ? tr('workflow.run') : tr('delivery.requests')}{' '}
                    {tr('delivery.model')} {row.detail.model} {tr('delivery.reasoning')}{' '}
                    {row.detail.effort}
                    {t.tools > 0 && tr('delivery.extraCalls') + t.tools + tr('delivery.included')}
                  </span>
                )}
                {!!t.calls && <TokenSplit totals={t} />}
                <ContextLine attempt={row} />
                <CallDetails attempt={row} />
              </li>
            );
          })}
        </ol>
        <small>{tr('delivery.aDashMeansUnknownCachedTokensArePart')}</small>
      </details>
    </div>
  );
}
