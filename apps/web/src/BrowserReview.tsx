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
  'desktop-light': '데스크톱 · 라이트',
  'desktop-dark': '데스크톱 · 다크',
  'mobile-light': '모바일 · 라이트',
  'mobile-dark': '모바일 · 다크',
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
        <div className="bq-steps" role="group" aria-label="검사 시점">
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
              {i === 0 ? '최초 검사' : '최근 검사'}
            </button>
          ))}
        </div>
      )}
      <div className="bq-modes" role="group" aria-label="화면 환경">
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
                <CircleCheck size={14} className="bq-pass" aria-label="통과" />
              ) : (
                <TriangleAlert size={14} className="bq-fail" aria-label="실패" />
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
          const label = i === 0 ? '변경 전' : '변경 후';
          return (
            <figure key={i}>
              <figcaption>
                <strong>{label}</strong>
                <span className={frame.ok ? 'bq-pass' : 'bq-fail'}>
                  {frame.ok ? '통과' : '실패'}
                </span>
                <span>{frame.steps}단계</span>
              </figcaption>
              {frame.image ? (
                <img
                  alt={mode + ' ' + label + ' 레이아웃'}
                  src={'data:image/jpeg;base64,' + frame.image}
                  draggable={false}
                />
              ) : (
                <p className="wr-secondary">캡처할 수 없었습니다.</p>
              )}
              {frame.issue && <p className="bq-fail">{frame.issue}</p>}
            </figure>
          );
        })}
      </div>
      <p className="wr-secondary">
        {after.changed !== undefined &&
          (after.changed ? '레이아웃 차이 감지 · ' : '레이아웃 차이 없음 · ')}
        민감정보를 가린 레이아웃 캡처입니다. 이 기기에서만 확인할 수 있습니다.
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
          throw Error('선택한 회차의 검사 기록을 확인할 수 없습니다.');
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
    <p role="status">검사 화면을 불러오는 중입니다.</p>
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
    <section className="wr-section bq-review" aria-label="브라우저 QA">
      <div className="rd-toolbar">
        <h3>브라우저 QA</h3>
        <span className={passed === browserModes.length ? 'bq-pass' : 'bq-fail'}>
          최근 {browserModes.length}개 환경 중 {passed}개 통과
        </span>
        <button
          type="button"
          className="link"
          aria-controls={id}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? '화면 접기' : '변경 전후 화면 보기'} <ChevronDown size={15} aria-hidden="true" />
        </button>
      </div>
      <div id={id} hidden={!open}>
        {open && <Opened run={run} path={path} />}
      </div>
    </section>
  );
}
