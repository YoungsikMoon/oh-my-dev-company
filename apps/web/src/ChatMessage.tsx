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
import { workflows, type Comment, type PostDetail } from '../../../packages/contracts/index.ts';
import { api, refresh } from './api';
import { Avatar } from './Avatar';
import type { Composer } from './ChatComposer';
import { CommentAttachments } from './ChatImages';
import type { proposalFor } from './chatIntent';
import { quotePreview } from './chatMarkdown';
import { revisionPrefix, type ChatItem } from './chatTimeline';
import { CopyAnswer } from './DirectorChat';
import { executionLabel } from './execution';
import { time } from './inboxModel';
import { Markdown } from './Markdown';

export function Stamp({ date }: { date: string }) {
  return (
    <time title={new Date(date).toLocaleString('ko-KR')} dateTime={date}>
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
  const report = c?.kind === 'report';
  const director = c?.director === true;
  const instruction = row.kind === 'instruction';
  const name = report || director ? c.leadName || c.leadPosition || '기술이사' : '대표';
  const revision = c?.kind === 'instruction' && c.body.startsWith(revisionPrefix);
  const label = report ? '최종 보고' : revision ? '보완 요청' : c ? '추가 지시' : '업무 지시';
  return (
    <div
      className={'om-message ' + (report ? 'om-report' : director ? 'om-director' : 'om-mine')}
      data-chat-report={report || undefined}
    >
      <Avatar name={name} role={report || director ? 'lead' : 'owner'} size={32} />
      <div className="om-body">
        <div className="om-byline">
          <strong>{name}</strong>
          {director && <span>AI 기술이사</span>}
          {c?.localOnly && (
            <span className="om-state">
              <LockKeyhole size={12} />
              {shared ? '로컬 댓글 · AI 요청에 선택됨' : '로컬 댓글 · AI 대화에서 제외'}
            </span>
          )}
          {response && (
            <>
              {response?.kind === 'clarify' && <span className="om-round">추가 확인 필요</span>}
              {response?.kind === 'supplement' && <span className="om-round">보고 보완 제안</span>}
              {response?.kind === 'separate' && <span className="om-round">별도 업무 제안</span>}
              {response?.kind === 'opinion' && <span className="om-round">의견 확인</span>}
              {suggested && (
                <span className="om-round">
                  {response.kind === 'draft'
                    ? '후속 작업 초안'
                    : response.kind === 'resume'
                      ? '업무 재개 제안'
                      : response.kind === 'review'
                        ? '읽기 전용 검토 제안'
                        : suggested.intent === 'revise'
                          ? '보완 제안'
                          : '추가 작업 제안'}
                </span>
              )}
            </>
          )}

          {report && c.leadPosition && c.leadPosition !== name && <span>{c.leadPosition}</span>}
          {(report || instruction) && (
            <span className="om-round">
              {row.round}차 {label}
            </span>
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
              {parent.round}차{' '}
              {parent.kind === 'report' ? '보고' : parent.director ? '답변' : '댓글'} ·{' '}
              {quotePreview(parent.body) || '원문 보기'}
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
              <b>완료 기준</b>
              <Markdown text={post.criteria} />
            </div>
          )}
          {!c && post.restrictions && (
            <div className="om-condition">
              <b>제한사항</b>
              <Markdown text={post.restrictions} />
            </div>
          )}
        </div>
        {instruction && (
          <div className="om-meta">
            {workflows[c?.workflow ?? post.workflow]} ·{' '}
            {executionLabel(actual, c?.mode ?? post.mode)}
          </div>
        )}
        {report && !actual && <div className="om-meta">모의 결과 · 원본 미반영</div>}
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
              {c.localOnly ? '로컬 답글' : '답글'}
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
      읽음 재시도
    </button>
  ) : (
    <span className="new" ref={marker} aria-label="읽지 않음" />
  );
}
