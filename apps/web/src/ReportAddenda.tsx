import { useId, useRef, useState } from 'react';
import { Dialog, DialogActions, DialogContent, DialogTitle } from '@mui/material';
import { FilePlus2, ListChecks } from 'lucide-react';
import type { Comment, PostDetail, Result, Run } from '../../../packages/contracts/index.ts';
import type { ReportAddendum } from '../../../packages/contracts/director.ts';
import { api, explain, refresh } from './api';
import { Markdown } from './Markdown';
import { ReportBrief } from './ReportBriefPanel';
import type { WorkScope } from './resultData';
import type { DeliveryState } from './DeliveryReview';
import './reportAddenda.css';

function versions(post: PostDetail, reportId: string) {
  return (post.addenda ?? [])
    .filter((item) => item.reportId === reportId)
    .sort((a, b) => b.version - a.version);
}

function Evidence({ post, answerId }: { post: PostDetail; answerId: string }) {
  const source = post.directorMessages?.find((m) => m.answerId === answerId);
  if (!source) return null;
  const ids = new Set([source.sharedCommentId, source.commentId]);
  return (
    <details className="wr-evidence">
      <summary>대표가 제공한 근거 보기</summary>
      {post.comments
        .filter((c) => ids.has(c.id))
        .map((c) => (
          <div key={c.id}>
            <time dateTime={c.createdAt}>{new Date(c.createdAt).toLocaleString('ko-KR')}</time>
            <Markdown text={c.body} />
          </div>
        ))}
    </details>
  );
}

function Revision({ post, item }: { post: PostDetail; item: ReportAddendum }) {
  return (
    <div className="wr-revision">
      <div className="wr-version">
        <strong>
          v{item.version} · v{item.version - 1}에서 추가한 내용
        </strong>
        <time dateTime={item.createdAt}>
          대표 확인 · {new Date(item.createdAt).toLocaleString('ko-KR')}
        </time>
      </div>
      <Markdown text={item.body} prose />
      <Evidence post={post} answerId={item.answerId} />
    </div>
  );
}

function History({
  post,
  report,
  items,
}: {
  post: PostDetail;
  report: Comment;
  items: ReportAddendum[];
}) {
  return (
    <details className="wr-history">
      <summary>{items.length ? '이전 버전과 비교' : 'v1 원본 보고 보기'}</summary>
      {items.map((item) => (
        <Revision key={item.id} post={post} item={item} />
      ))}
      <div className="wr-revision">
        <div className="wr-version">
          <strong>v1 · 원본 보고</strong>
          <time dateTime={report.createdAt}>
            {new Date(report.createdAt).toLocaleString('ko-KR')}
          </time>
        </div>
        <Markdown text={report.body} />
      </div>
    </details>
  );
}

export function AcceptSupplement({
  post,
  answerId,
  disabled,
}: {
  post: PostDetail;
  answerId: string;
  disabled: boolean;
}) {
  const title = useId();
  const lock = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [review, setReview] = useState<{
    key: string;
    expectedReportVersion: number;
    expectedVersion: number;
    expectedLastCommentId: string;
  }>();
  const saved = post.addenda?.find((item) => item.answerId === answerId);
  if (saved)
    return <span className="wr-supplement-saved">최종 보고 v{saved.version}에 반영됨</span>;
  const answer = post.comments.find((c) => c.id === answerId);
  const report = post.comments.find((c) => c.kind === 'report' && c.runId === post.runId);
  const lastId = post.comments.at(-1)?.id;
  if (
    !report ||
    !answer ||
    !lastId ||
    answer.runId !== report.runId ||
    !answer.director ||
    post.comments.indexOf(answer) <= post.comments.indexOf(report)
  )
    return null;
  const items = versions(post, report.id);
  const current = items[0]?.version ?? 1;
  if (items[0] && items[0].createdAt > answer.createdAt)
    return <span className="wr-supplement-saved">이전 버전에 대한 제안</span>;
  const changed =
    review &&
    (review.expectedVersion !== post.version ||
      review.expectedReportVersion !== current ||
      review.expectedLastCommentId !== lastId);
  function close() {
    if (!lock.current) setReview(undefined);
  }
  async function accept() {
    if (!review || disabled || changed || lock.current || !report) return;
    const { key, ...expected } = review;
    lock.current = true;
    setPending(true);
    setError('');
    try {
      await api<Result>('/posts/' + encodeURIComponent(post.id) + '/report-addenda', {
        key,
        body: { runId: report.runId, reportId: report.id, answerId, ...expected },
      });
      setReview(undefined);
    } catch (err) {
      setError(explain(err));
    } finally {
      refresh(post.id);
      setPending(false);
      lock.current = false;
    }
  }
  return (
    <>
      <button
        type="button"
        className="link om-emphasis"
        disabled={disabled}
        onClick={() => {
          setError('');
          setReview({
            key: crypto.randomUUID(),
            expectedReportVersion: current,
            expectedVersion: post.version,
            expectedLastCommentId: lastId,
          });
        }}
      >
        <FilePlus2 size={14} /> 최종 보고 보완
      </button>
      {review && (
        <Dialog open fullWidth maxWidth="sm" onClose={close} aria-labelledby={title}>
          <DialogTitle id={title}>{report.round}차 최종 보고 보완</DialogTitle>
          <DialogContent className="wr-supplement-dialog">
            {changed ? (
              <p role="alert">대화나 보고서가 변경됐습니다. 창을 닫고 최신 제안을 확인해 주세요.</p>
            ) : (
              <>
                <p>
                  기존 보고에 아래 내용을 추가합니다. 업무 상태와 실제 검증 기록은 그대로
                  유지됩니다.
                </p>
                <strong>
                  v{current} → v{current + 1} · AI 기술이사 분석
                </strong>
                <Markdown text={answer.body} collapsible={false} />
                <Evidence post={post} answerId={answerId} />
                <History post={post} report={report} items={items} />
                {error && (
                  <p role="alert" className="rd-error">
                    {error}
                  </p>
                )}
              </>
            )}
          </DialogContent>
          <DialogActions className="om-follow-actions">
            <button type="button" className="outline" onClick={close} disabled={pending}>
              닫기
            </button>
            {!changed && (
              <button
                type="button"
                className="primary"
                disabled={pending || disabled}
                onClick={accept}
              >
                {pending ? '저장 중' : error ? '다시 시도' : 'v' + (current + 1) + '로 저장'}
              </button>
            )}
          </DialogActions>
        </Dialog>
      )}
    </>
  );
}

export function ReportAddenda({
  post,
  report,
  run,
  scope,
  delivery,
  disabled,
  verify,
}: {
  post: PostDetail;
  report: Comment;
  run: Run;
  scope: WorkScope;
  delivery: DeliveryState;
  disabled: boolean;
  verify?: (seed: string) => void;
}) {
  const [latest, ...prior] = versions(post, report.id);
  const pending = post.directorMessages?.findLast(
    (m) =>
      m.runId === report.runId &&
      m.kind === 'supplement' &&
      m.state === 'completed' &&
      m.answerId &&
      (!latest || (m.updatedAt >= latest.createdAt && m.answerId !== latest.answerId)),
  );
  return (
    <section className="wr-summary">
      <ReportBrief
        scope={scope}
        delivery={delivery}
        label={latest ? '보완 내용과 이전 버전' : undefined}
      >
        {latest ? (
          <>
            <h3>보완된 보고 · AI 기술이사 분석</h3>
            <Revision post={post} item={latest} />
            <History post={post} report={report} items={prior} />
            <p className="wr-supplement-note">
              대표가 공유한 결과와 추정치는 OMDC의 직접 검증 기록과 구분됩니다.
            </p>
          </>
        ) : (
          <Markdown
            text={report.body}
            report={{ title: post.title, lead: report.leadName, run }}
            runId={report.runId}
            collapsible={false}
          />
        )}
      </ReportBrief>
      {latest && verify && (
        <button
          type="button"
          className="link"
          disabled={disabled}
          onClick={() =>
            verify(
              '아래 보고서 보완 내용에서 대표가 제공한 결과와 추정치를 구분하고, 확인 가능한 근거로 추가 검증해 주세요. 검증하지 못한 항목과 사유도 명시해 주세요.\n\n' +
                latest.body,
            )
          }
        >
          <ListChecks size={15} /> 추가 검증 요청
        </button>
      )}
      {pending?.answerId && verify && (
        <AcceptSupplement post={post} answerId={pending.answerId} disabled={disabled} />
      )}
    </section>
  );
}
