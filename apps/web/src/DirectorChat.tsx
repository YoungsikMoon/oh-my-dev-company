import { t as tr } from './i18n.ts';
import { useEffect, useId, useState } from 'react';
import { Dialog, DialogActions, DialogContent, DialogTitle } from '@mui/material';
import { Copy, LoaderCircle, RefreshCw, Send } from 'lucide-react';
import type { Comment } from '../../../packages/contracts/index.ts';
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
          setResult(tr('chat.copied'));
        } catch {
          setResult(tr('chat.selectAndCopyManually'));
        }
      }}
    >
      <Copy size={13} /> {result || tr('chat.copyAnswer')}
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
                ? tr('chat.wellCheckForAResponseWhenReconnected')
                : message.state === 'writing'
                  ? tr('chat.writingAResponse')
                  : tr('chat.checkingMessage')}
              {online && slow && tr('chat.takingLongerThanUsual')}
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
  alreadyShared,
  sharedNote,
  comment,
  retry,
  director,
  disabled,
  onSubmitted,
}: {
  alreadyShared: boolean;
  sharedNote?: Comment;
  comment: Comment;
  retry?: DirectorMessage;
  director: Controller;
  disabled: boolean;
  onSubmitted: () => void;
}) {
  const [open, show] = useState(false);
  const [consent, agree] = useState(false);
  const [question, edit] = useState('');
  const id = useId();
  const attached =
    retry && !retry.sharedCommentId ? attachmentLabel(comment.imageCount, comment.fileCount) : '';
  const mustAsk = !retry && alreadyShared && !question.trim();
  const label = retry
    ? tr('desk.retry')
    : alreadyShared
      ? tr('chat.askAboutThis')
      : tr('chat.sendToDirector');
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
      onSubmitted();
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
            {retry ? tr('chat.askTheDirectorAgain') : tr('chat.shareThisCommentWithTheDirector')}
          </DialogTitle>
          <DialogContent className="om-follow-summary">
            <p className="om-shared-text">
              {sharedNote && sharedNote.id !== comment.id && sharedNote.body + '\n\n'}
              {comment.body}
            </p>
            {!retry && (
              <label className="om-share-question">
                {alreadyShared ? tr('chat.question') : tr('chat.questionToIncludeOptional')}
                <textarea
                  value={question}
                  rows={3}
                  maxLength={2000}
                  className="om-prompt-text"
                  onChange={(e) => edit(e.target.value)}
                  placeholder={tr('chat.compareThisWithThePreviousReport')}
                />
              </label>
            )}
            <p>
              {retry
                ? tr('chat.retryingMayCountTowardAccountUsage')
                : tr('chat.theCommentIsSharedForThisRequestOnly')}
              {tr('chat.openaiWillAlsoReceivePermittedExcerptsFromThis')}
              {(!retry || sharedNote) && tr('chat.attachmentsFromTheOriginalCommentAreExcluded')}
            </p>
            {!!attached && (
              <label className="om-retry-consent">
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(e) => agree(e.target.checked)}
                />{' '}
                {attached}
                {comment.fileCount ? tr('chat.fileNamesAndExtractedText') : ''} {tr('chat.resend')}
              </label>
            )}
            {!director.ready && (
              <p role="alert">
                {director.notice || tr('chat.enableDirectorChatForThisProjectFirst')}
              </p>
            )}
          </DialogContent>
          <DialogActions className="om-follow-actions">
            <button type="button" className="plain" autoFocus onClick={() => show(false)}>
              {tr('chat.close')}
            </button>
            <button
              className="primary"
              type="button"
              disabled={locked || !director.ready || mustAsk || (!!attached && !consent)}
              onClick={send}
            >
              {retry ? tr('chat.retryRequest') : tr('chat.send')}
            </button>
          </DialogActions>
        </Dialog>
      )}
    </>
  );
}
