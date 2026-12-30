import { useEffect, useId, useState } from 'react';
import { Dialog, DialogActions, DialogContent, DialogTitle } from '@mui/material';
import { Copy, LoaderCircle, RefreshCw, Send } from 'lucide-react';
import type { Comment, PostDetail } from '../../../packages/contracts/index.ts';
import type { DirectorMessage } from '../../../packages/contracts/director.ts';
import type { useDirector } from './useDirector';
import { attachmentLabel } from './chatAttachments';
import { Avatar } from './Avatar';
import { Markdown } from './Markdown';

type Controller = ReturnType<typeof useDirector>;

export function CopyAnswer({ text }: { text: string }) {
  const [result, setResult] = useState('');
  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(''), 3000);
    return () => clearTimeout(timer);
  }, [result]);
  return (
    <button
      type="button"
      aria-live="polite"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setResult('복사됨');
        } catch {
          setResult('직접 선택해 복사하세요');
        }
      }}
    >
      <Copy size={13} /> {result || '답변 복사'}
    </button>
  );
}

// Preview is the public answer field, never a tool call or raw protocol frame.
export function DirectorProgress({
  message,
  name,
  online,
}: {
  message: DirectorMessage;
  name: string;
  online: boolean;
}) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    const ms = 20000 - (Date.now() - Date.parse(message.updatedAt));
    const timer = setTimeout(() => setSlow(true), Math.max(0, ms));
    return () => clearTimeout(timer);
  }, [message.updatedAt]);
  return (
    <article className="om-row om-progress" data-row={'pending-' + message.requestKey}>
      <div className="om-message om-director">
        <Avatar name={name} role="lead" size={32} />
        <div className="om-body">
          <div className="om-byline">
            <strong>{name}</strong>
            <span role="status" className="om-state">
              {online && <LoaderCircle className="om-thinking" size={14} aria-hidden="true" />}
              {!online
                ? '다시 연결되면 답변을 확인합니다.'
                : message.state === 'writing'
                  ? '답변 작성 중'
                  : '메시지 확인 중'}
              {online && slow && ' · 평소보다 오래 걸리고 있습니다.'}
            </span>
          </div>
          {message.preview && (
            <Markdown text={message.preview} collapsible={false} runId={message.runId} />
          )}
        </div>
      </div>
    </article>
  );
}

export function ForwardMessage({
  post,
  comment,
  retry,
  director,
  disabled,
}: {
  post: PostDetail;
  comment: Comment;
  retry?: DirectorMessage;
  director: Controller;
  disabled: boolean;
}) {
  const [open, show] = useState(false);
  const [consent, agree] = useState(false);
  const [question, edit] = useState('');
  const id = useId();
  const sharedNote = retry?.sharedCommentId
    ? post.comments.find((c) => c.id === retry.sharedCommentId)
    : undefined;
  const attached =
    retry && !retry.sharedCommentId ? attachmentLabel(comment.imageCount, comment.fileCount) : '';
  const alreadyShared =
    !retry &&
    post.directorMessages?.some(
      (m) => m.commentId === comment.id && m.sharedCommentId === comment.id,
    );
  const mustAsk = alreadyShared && !question.trim();
  const label = retry ? '다시 시도' : alreadyShared ? '이 글로 질문' : '기술이사에게 전달';
  const locked = disabled || !!director.pending || director.chat.uncertain;
  function send() {
    if (locked || !director.ready || mustAsk || (attached && !consent)) return;
    const key = director.sendChat(
      retry
        ? {
            type: 'retry',
            commentId: comment.id,
            shareImages: !!attached && !!comment.imageCount && consent,
            shareFiles: !!attached && !!comment.fileCount && consent,
          }
        : { type: 'share', commentId: comment.id, text: question.trim() },
    );
    if (key) {
      show(false);
      edit('');
      agree(false);
    }
  }
  return (
    <>
      <button
        type="button"
        className="om-emphasis"
        aria-haspopup="dialog"
        disabled={locked}
        onClick={() => {
          agree(false);
          show(true);
        }}
      >
        {retry ? <RefreshCw size={13} /> : <Send size={13} />}
        {label}
      </button>
      {open && (
        <Dialog
          open
          fullWidth
          maxWidth="sm"
          className="om-follow-dialog"
          aria-labelledby={id}
          onClose={() => show(false)}
        >
          <DialogTitle id={id}>
            {retry ? '기술이사에게 다시 요청' : '선택한 댓글을 기술이사에게 전달'}
          </DialogTitle>
          <DialogContent className="om-follow-summary">
            <p className="om-shared-text">
              {sharedNote && sharedNote.id !== comment.id && sharedNote.body + '\n\n'}
              {comment.body}
            </p>
            {!retry && (
              <label className="om-share-question">
                {alreadyShared ? '질문' : '함께 보낼 질문 (선택)'}
                <textarea
                  value={question}
                  rows={3}
                  maxLength={2000}
                  className="om-prompt-text"
                  onChange={(e) => edit(e.target.value)}
                  placeholder="예) 이 내용을 기존 보고와 비교해 주세요."
                />
              </label>
            )}
            <p>
              {retry
                ? '답변을 다시 요청하면 계정 사용량이 추가될 수 있습니다. '
                : '선택한 댓글은 이번 요청에만 공유합니다. 새 질문과 답변에 인용된 내용은 이후 대화에도 포함될 수 있습니다. '}
              이 업무의 공유 가능한 대화·보고 일부와 함께 OpenAI에 전송합니다.
              {(!retry || sharedNote) && ' 원래 댓글의 첨부 자료는 보내지 않습니다.'}
            </p>
            {!!attached && (
              <label className="om-retry-consent">
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(e) => agree(e.target.checked)}
                />{' '}
                {attached}
                {comment.fileCount ? ' (파일명과 추출된 텍스트)' : ''} 다시 전송
              </label>
            )}
            {!director.ready && (
              <p role="alert">
                {director.notice || '먼저 이 프로젝트의 기술이사 대화를 켜 주세요.'}
              </p>
            )}
          </DialogContent>
          <DialogActions className="om-follow-actions">
            <button type="button" className="plain" autoFocus onClick={() => show(false)}>
              닫기
            </button>
            <button
              className="primary"
              type="button"
              disabled={locked || !director.ready || mustAsk || (!!attached && !consent)}
              onClick={send}
            >
              {retry ? '다시 요청' : '전송'}
            </button>
          </DialogActions>
        </Dialog>
      )}
    </>
  );
}
