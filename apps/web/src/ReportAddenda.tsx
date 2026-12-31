import { t as tr, locale } from './i18n.ts';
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
      <summary>{tr('workflow.viewOwnerEvidence')}</summary>
      {post.comments
        .filter((c) => ids.has(c.id))
        .map((c) => (
          <div key={c.id}>
            <time dateTime={c.createdAt}>{new Date(c.createdAt).toLocaleString(locale())}</time>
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
          v{item.version} · v{item.version - 1}
          {tr('workflow.additions')}
        </strong>
        <time dateTime={item.createdAt}>
          {tr('workflow.ownerReviewed2')} {new Date(item.createdAt).toLocaleString(locale())}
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
      <summary>
        {items.length ? tr('workflow.compareVersions') : tr('workflow.viewOriginalReportV1')}
      </summary>
      {items.map((item) => (
        <Revision key={item.id} post={post} item={item} />
      ))}
      <div className="wr-revision">
        <div className="wr-version">
          <strong>{tr('workflow.v1OriginalReport')}</strong>
          <time dateTime={report.createdAt}>
            {new Date(report.createdAt).toLocaleString(locale())}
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
    return (
      <span className="wr-supplement-saved">
        {tr('workflow.finalReportV')}
        {saved.version}
        {tr('workflow.updated')}
      </span>
    );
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
    return <span className="wr-supplement-saved">{tr('workflow.suggestionForAPastVersion')}</span>;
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
        <FilePlus2 size={14} /> {tr('workflow.updateReport')}
      </button>
      {review && (
        <Dialog open fullWidth maxWidth="sm" onClose={close} aria-labelledby={title}>
          <DialogTitle id={title}>
            {report.round}
            {tr('workflow.updateFinalReport')}
          </DialogTitle>
          <DialogContent className="wr-supplement-dialog">
            {changed ? (
              <p role="alert">{tr('workflow.theConversationOrReportChangedCloseThisWindow')}</p>
            ) : (
              <>
                <p>{tr('workflow.appendThisTextToTheReportTaskStatus')}</p>
                <strong>
                  v{current} → v{current + 1} {tr('workflow.aiDirectorAnalysis')}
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
              {tr('chat.close')}
            </button>
            {!changed && (
              <button
                type="button"
                className="primary"
                disabled={pending || disabled}
                onClick={accept}
              >
                {pending
                  ? tr('workflow.saving')
                  : error
                    ? tr('desk.retry')
                    : 'v' + (current + 1) + tr('workflow.save')}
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
        label={latest ? tr('workflow.additionsAndVersions') : undefined}
      >
        {latest ? (
          <>
            <h3>{tr('workflow.updatedReportAiDirectorAnalysis')}</h3>
            <Revision post={post} item={latest} />
            <History post={post} report={report} items={prior} />
            <p className="wr-supplement-note">
              {tr('workflow.ownerResultsAndEstimatesAreSeparateFromOmdc')}
            </p>
          </>
        ) : (
          <Markdown
            text={report.body}
            fileLinks={!report.external}
            report={report.external ? undefined : { title: post.title, lead: report.leadName, run }}
            runId={report.external ? undefined : report.runId}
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
            verify(tr('workflow.separateTheOwnersResultsAndEstimatesInThe') + latest.body)
          }
        >
          <ListChecks size={15} /> {tr('workflow.requestMoreChecks')}
        </button>
      )}
      {pending?.answerId && verify && (
        <AcceptSupplement post={post} answerId={pending.answerId} disabled={disabled} />
      )}
    </section>
  );
}
