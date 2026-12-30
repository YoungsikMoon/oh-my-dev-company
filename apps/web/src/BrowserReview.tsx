import { t as tr } from './i18n.ts';
import { useEffect, useId, useState } from 'react';
import { ChevronDown, CircleCheck, Monitor, Smartphone, TriangleAlert } from 'lucide-react';
import {
  browserModes,
  type BrowserEvidence,
  type BrowserMode,
  type BrowserSummary,
} from '../../../packages/contracts/browser.ts';
import type { Run } from '../../../packages/contracts/index.ts';
import { api, explain } from './api';
import './browserReview.css';

const labels: Record<BrowserMode, string> = {
  get 'desktop-light'() {
    return tr('delivery.desktopLight');
  },
  get 'desktop-dark'() {
    return tr('delivery.desktopDark');
  },
  get 'mobile-light'() {
    return tr('delivery.mobileLight');
  },
  get 'mobile-dark'() {
    return tr('delivery.mobileDark');
  },
};
type Attempt = BrowserEvidence['attempts'][number];

function matches(run: Run, data: BrowserSummary | BrowserEvidence) {
  return (
    run.id === data.runId &&
    run.postId === data.postId &&
    run.projectId === data.projectId &&
    run.round === data.round
  );
}

function firstView(attempt: Attempt) {
  return attempt.candidate.findIndex((frame) => !frame.ok) >= 0
    ? attempt.candidate.findIndex((frame) => !frame.ok)
    : Math.max(
        0,
        attempt.baseline.findIndex((frame) => !frame.ok),
      );
}

function Comparison({ data }: { data: BrowserEvidence }) {
  const attempts = data.attempts;
  const [index, setIndex] = useState(attempts.length - 1);
  const attempt = attempts[index];
  const [selected, setSelected] = useState(() => firstView(attempt));
  const after = attempt.candidate[selected];
  const mode = labels[after.mode];
  return (
    <>
      {attempts.length > 1 && (
        <div className="bq-steps" role="group" aria-label={tr('delivery.checkHistory')}>
          {attempts.map((item, i) => (
            <button
              key={i}
              type="button"
              aria-pressed={i === index}
              onClick={() => {
                setIndex(i);
                setSelected(firstView(item));
              }}
            >
              {i === 0 ? tr('delivery.firstCheck') : tr('delivery.latestCheck')}
            </button>
          ))}
        </div>
      )}
      <div className="bq-modes" role="group" aria-label={tr('delivery.display')}>
        {attempt.candidate.map(({ mode, ok }, i) => {
          const Device = mode.startsWith('desktop') ? Monitor : Smartphone;
          return (
            <button
              key={mode}
              type="button"
              aria-pressed={i === selected}
              aria-label={labels[mode]}
              onClick={() => setSelected(i)}
            >
              <Device size={15} aria-hidden="true" />
              {labels[mode]}
              {ok ? (
                <CircleCheck size={14} className="bq-pass" aria-label={tr('delivery.passed')} />
              ) : (
                <TriangleAlert size={14} className="bq-fail" aria-label={tr('delivery.failed')} />
              )}
            </button>
          );
        })}
      </div>
      <div
        className={'bq-pair' + (after.mode.startsWith('mobile') ? ' bq-mobile' : '')}
        aria-live="polite"
      >
        {[attempt.baseline[selected], after].map((frame, i) => {
          const label = i === 0 ? tr('delivery.before') : tr('delivery.after');
          return (
            <figure key={i}>
              <figcaption>
                <strong>{label}</strong>
                <span className={frame.ok ? 'bq-pass' : 'bq-fail'}>
                  {frame.ok ? tr('delivery.passed') : tr('delivery.failed')}
                </span>
                <span>
                  {frame.steps}
                  {tr('delivery.step')}
                </span>
              </figcaption>
              {frame.image ? (
                <img
                  alt={mode + ' ' + label + tr('delivery.layout')}
                  src={'data:image/jpeg;base64,' + frame.image}
                  draggable={false}
                />
              ) : (
                <p className="wr-secondary">{tr('delivery.captureUnavailable')}</p>
              )}
              {frame.issue && <p className="bq-fail">{frame.issue}</p>}
            </figure>
          );
        })}
      </div>
      <p className="wr-secondary">
        {after.changed !== undefined &&
          (after.changed ? tr('delivery.layoutChangesDetected') : tr('delivery.noLayoutChanges'))}
        {tr('delivery.sensitiveDataIsHiddenThisLayoutCaptureIs')}
      </p>
    </>
  );
}

// Sensitive images live only in this expanded view, never the shared query cache.
function Opened({ run, path }: { run: Run; path: string }) {
  const [data, setData] = useState<BrowserEvidence>();
  const [error, setError] = useState('');
  useEffect(() => {
    const request = new AbortController();
    api<BrowserEvidence>(path, { signal: request.signal })
      .then((result) => {
        if (request.signal.aborted) return;
        if (!matches(run, result) || !result.attempts.length)
          throw Error(tr('delivery.noCheckRecordForThisRun'));
        setData(result);
      })
      .catch((e) => {
        if (!request.signal.aborted) setError(explain(e));
      });
    return () => request.abort();
  }, [run, path]);
  return error ? (
    <p role="alert" className="bq-fail">
      {error}
    </p>
  ) : data && matches(run, data) ? (
    <Comparison data={data} />
  ) : (
    <p role="status">{tr('delivery.loadingScreenshots')}</p>
  );
}

export function BrowserReview({ run }: { run: Run }) {
  const [meta, setMeta] = useState<BrowserSummary>();
  const [open, setOpen] = useState(false);
  const id = useId();
  const path = '/runs/' + encodeURIComponent(run.id) + '/browser-evidence';
  useEffect(() => {
    const request = new AbortController();
    api<BrowserSummary>(path + '?summary=1', { signal: request.signal })
      .then((result) => {
        if (!request.signal.aborted && matches(run, result)) setMeta(result);
      })
      .catch(() => {
        if (!request.signal.aborted) setMeta(undefined);
      });
    const hide = () => {
      if (document.hidden) setOpen(false);
    };
    document.addEventListener('visibilitychange', hide);
    return () => {
      request.abort();
      document.removeEventListener('visibilitychange', hide);
    };
  }, [path, run]);
  if (!meta?.available || !matches(run, meta)) return null;
  const passed = meta.passed ?? 0;
  return (
    <section className="wr-section bq-review" aria-label={tr('delivery.browserQa')}>
      <div className="rd-toolbar">
        <h3>{tr('delivery.browserQa')}</h3>
        <span className={passed === browserModes.length ? 'bq-pass' : 'bq-fail'}>
          {tr('delivery.latest')} {browserModes.length}
          {tr('delivery.environments')} {passed}
          {tr('delivery.passed2')}
        </span>
        <button
          type="button"
          className="link"
          aria-controls={id}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? tr('delivery.hideScreenshots') : tr('delivery.compareScreenshots')}{' '}
          <ChevronDown size={15} aria-hidden="true" />
        </button>
      </div>
      <div id={id} hidden={!open}>
        {open && <Opened run={run} path={path} />}
      </div>
    </section>
  );
}
