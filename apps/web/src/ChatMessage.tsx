import { t as tr, locale } from './i18n.ts';
import {
  createContext,
  memo,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { CornerDownRight, LockKeyhole, Reply } from 'lucide-react';
import { workflows } from './channelPresets.ts';
import { type Comment, type PostDetail } from '../../../packages/contracts/index.ts';
import { api, refresh } from './api';
import { Avatar } from './Avatar';
import type { Composer } from './ChatComposer';
import { CommentAttachments } from './ChatImages';
import type { proposalFor } from './chatIntent';
import { quotePreview } from './chatMarkdown';
import { commentPreview, revisionPrefix, type ChatItem } from './chatTimeline';
import { CopyAnswer } from './DirectorChat';
import { executionLabel } from './execution';
import { time } from './inboxModel';
import { Markdown } from './Markdown';
import { useTranslation } from 'react-i18next';

export function Stamp({ date }: { date: string }) {
  return (
    <time title={new Date(date).toLocaleString(locale())} dateTime={date}>
      {time(date)}
    </time>
  );
}

// The composer changes on every keystroke. Keep settled messages independent
// of its text, while passing live controls for reports, proposals and retries.
export const MessageBubble = memo(function MessageBubble({
  row,
  post,
  visible,
  shared,
  parent,
  actual,
  canReply,
  composingLocked,
  events,
  response,
  suggested,
  reportView,
  notices,
  children,
  history,
}: {
  row: ChatItem;
  post: PostDetail;
  visible: boolean;
  shared?: boolean;
  parent?: Comment | null;
  actual: boolean;
  canReply: boolean;
  composingLocked: boolean;
  events: React.RefObject<{ goTo: (row?: string) => void; choose: (next?: Composer) => void }>;
  response?: NonNullable<PostDetail['directorMessages']>[number];
  suggested?: ReturnType<typeof proposalFor>;
  reportView?: ReactNode;
  notices?: ReactNode;
  children?: ReactNode;
  history?: ReactNode;
}) {
  const c = row.comment;
  useTranslation();
  const report = c?.kind === 'report';
  const director = c?.director === true;
  const instruction = row.kind === 'instruction';
  const external = c
    ? c.external === 1
    : post.comments.some(
        (item) => item.kind === 'report' && item.round === 1 && item.external === 1,
      );
  const name =
    report && external
      ? tr('tasks.externalWork')
      : report || director
        ? c.leadName || c.leadPosition || tr('chat.aiDirector2')
        : tr('chat.owner');
  const revision = c?.kind === 'instruction' && c.body.startsWith(revisionPrefix);
  const label = report
    ? tr('chat.finalReport')
    : revision
      ? tr('chat.revisionRequest')
      : c
        ? tr('chat.additionalInstructions')
        : tr('chat.taskBrief');
  return (
    <div
      className={'om-message ' + (report ? 'om-report' : director ? 'om-director' : 'om-mine')}
      data-chat-report={report || undefined}
    >
      <Avatar name={name} role={(report && !external) || director ? 'lead' : 'owner'} size={32} />
      <div className="om-body">
        <div className="om-byline">
          <strong>{name}</strong>
          {director && <span>{tr('chat.aiDirector')}</span>}
          {c?.localOnly && (
            <span className="om-state">
              <LockKeyhole size={12} />
              {shared
                ? tr('chat.localCommentIncludedInAiRequest')
                : tr('chat.localCommentExcludedFromAiChat')}
            </span>
          )}
          {response && (
            <>
              {response?.kind === 'clarify' && (
                <span className="om-round">{tr('chat.clarificationNeeded')}</span>
              )}
              {response?.kind === 'supplement' && (
                <span className="om-round">{tr('chat.reportUpdateSuggested')}</span>
              )}
              {response?.kind === 'separate' && (
                <span className="om-round">{tr('chat.separateTaskSuggested')}</span>
              )}
              {response?.kind === 'opinion' && (
                <span className="om-round">{tr('chat.feedbackReceived')}</span>
              )}
              {suggested && (
                <span className="om-round">
                  {response.kind === 'draft'
                    ? tr('chat.followUpDraft')
                    : response.kind === 'resume'
                      ? tr('chat.resumeTask')
                      : response.kind === 'review'
                        ? tr('chat.readOnlyReviewSuggested')
                        : suggested.intent === 'revise'
                          ? tr('chat.revisionSuggested')
                          : tr('chat.moreWorkSuggested')}
                </span>
              )}
            </>
          )}

          {report && !external && c.leadPosition && c.leadPosition !== name && (
            <span>{c.leadPosition}</span>
          )}
          {(report || instruction) && (
            <span className="om-round">{tr('chat.runWithLabel', { round: row.round, label })}</span>
          )}
          <Stamp date={row.createdAt} />
          {report && <Seen comment={c} visible={visible} />}
        </div>
        {parent && (
          <button
            type="button"
            className="om-parent"
            onClick={() => events.current.goTo('c-' + parent.id)}
          >
            <CornerDownRight size={13} />
            <span>
              {tr('chat.runWithLabel', {
                round: parent.round,
                label:
                  parent.kind === 'report'
                    ? tr('chat.report')
                    : parent.director
                      ? tr('chat.answer')
                      : tr('chat.comment'),
              })}{' '}
              · {quotePreview(commentPreview(parent)) || tr('chat.viewOriginal')}
            </span>
          </button>
        )}
        {(!!c?.imageCount || !!c?.fileCount) && <CommentAttachments comment={c} />}
        <div className="om-text">
          {reportView ?? (
            <Markdown
              runId={row.runId}
              reply={director}
              text={revision ? row.body.slice(revisionPrefix.length) : row.body}
            />
          )}
          {!c && post.criteria && (
            <div className="om-condition">
              <b>{tr('chat.acceptanceCriteria')}</b>
              <Markdown text={post.criteria} />
            </div>
          )}
          {!c && post.restrictions && (
            <div className="om-condition">
              <b>{tr('chat.constraints')}</b>
              <Markdown text={post.restrictions} />
            </div>
          )}
        </div>
        {instruction && (
          <div className="om-meta">
            {!external && <>{workflows[c?.workflow ?? post.workflow]} · </>}
            {executionLabel(actual, c?.mode ?? post.mode, external)}
          </div>
        )}
        {report && !actual && (
          <div className="om-meta">
            {external ? tr('tasks.externalNotRun') : tr('chat.simulationSourceUnchanged')}
          </div>
        )}
        {notices}
        <div className="om-buttons">
          {children}
          {director && <CopyAnswer text={row.body} />}
          {c && canReply && (
            <button
              type="button"
              disabled={composingLocked}
              onClick={() =>
                events.current.choose({
                  type: 'reply',
                  target: c,
                  version: post.version,
                  mode: c.mode,
                })
              }
            >
              <Reply size={13} />
              {c.localOnly ? tr('chat.localReply') : tr('chat.reply')}
            </button>
          )}
        </div>
        {history}
      </div>
    </div>
  );
});

export const ReportReadContext = createContext(true);
export function Seen({ comment, visible }: { comment: Comment; visible: boolean }) {
  const marker = useRef<HTMLSpanElement>(null);
  const allowRead = useContext(ReportReadContext);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const el = marker.current;
    if (!allowRead || !visible || comment.read || !el || failed) return;
    let viewing = false,
      sent = false,
      disposed = false;
    // Menus and dialogs may be portalled outside the task room. Intersection
    // alone does not tell us that a modal is covering a report.
    const overlays = new MutationObserver(() => mark());
    const mark = () => {
      if (
        disposed ||
        sent ||
        !viewing ||
        !el.isConnected ||
        document.hidden ||
        !document.hasFocus()
      )
        return;
      if (
        el.closest('[aria-hidden="true"], [inert], [hidden]') ||
        document.querySelector(
          '[role="dialog"], [role="alertdialog"], [role="menu"], [aria-modal="true"], dialog[open]',
        )
      ) {
        overlays.observe(document.body, {
          childList: true,
          subtree: true,
          attributeFilter: ['aria-hidden', 'inert', 'hidden', 'open'],
        });
        return;
      }
      overlays.disconnect();
      sent = true;
      // A GitHub result can mark the same report unread again.
      api('/reports/' + comment.id + '/read', { body: {}, key: crypto.randomUUID() })
        .then(() => refresh(comment.postId))
        .catch(() => setFailed(true));
    };
    const observer = new IntersectionObserver(
      ([entry]) => {
        viewing = entry.isIntersecting && entry.intersectionRatio >= 0.1;
        mark();
      },
      { threshold: 0.1 },
    );
    observer.observe(el.closest('[data-chat-report]') ?? el);
    document.addEventListener('visibilitychange', mark);
    window.addEventListener('focus', mark);
    return () => {
      disposed = true;
      observer.disconnect();
      overlays.disconnect();
      document.removeEventListener('visibilitychange', mark);
      window.removeEventListener('focus', mark);
    };
  }, [allowRead, visible, comment.read, comment.id, comment.postId, failed]);
  if (comment.read) return null;
  return failed ? (
    <button className="link" onClick={() => setFailed(false)}>
      {tr('chat.retryMarkingAsRead')}
    </button>
  ) : (
    <span className="new" ref={marker} aria-label={tr('chat.unread')} />
  );
}
