import { t as tr } from './i18n.ts';
import type { ReviewData } from './FollowReview';
import { lazy, Suspense, useEffect, useId, useLayoutEffect, useState } from 'react';
import { Dialog, DialogActions, DialogContent, DialogTitle, Menu, MenuItem } from '@mui/material';
import { ArrowUp, Ellipsis, MessageCircle, Sparkles, Square, X, LoaderCircle } from 'lucide-react';
import {
  type Workflow,
  type PostDetail,
  type Mode,
  type Project,
  type Comment,
} from '../../../packages/contracts/index.ts';
import { type Execution, type FileExclusions } from './execution';
import { canFollow, commentPreview, isClosed, revisionPrefix, sendWithEnter } from './chatTimeline';

import type { useDirector } from './useDirector';
import { useChatAttachments } from './useChatAttachments';
import { attachmentIntent, type ChatAttachments } from './chatAttachments';
import { localSaveChoice, sameConversation, type ConversationSnapshot } from './chatIntent';
import type { DirectorResponse, DirectorRequest } from '../../../packages/contracts/director';
import { FollowPrompt } from './FollowPrompt';
import { reportFiles } from './chatFileLinks';
import { quotePreview } from './chatMarkdown';
import { DraftNotice, useOwnerDraft } from './DraftRecovery';

const Review = lazy(() => import('./FollowReview'));

export type Composer = {
  seed?: string;
  type: 'reply' | 'follow';
  intent?: 'revise' | 'follow';
  target: Comment;
  version: number;
  mode: Mode;
};
type Intent = 'follow' | 'revise';

export type Draft = ChatAttachments & {
  outgoingKey?: string;
  directorSent?: boolean;
  intent?: Intent;
  snapshot?: ConversationSnapshot;
  previous?: string;
  omitted?: FileExclusions;
  text: string;
  mode: Mode;
  workflow?: Workflow;
};

export type ChatComposerProps = {
  post: PostDetail;
  project?: Project;
  execution: Execution;
  draft: Draft;
  target?: Composer;
  visible: boolean;
  blocked: boolean;
  busy: boolean;
  online?: boolean;
  setStop: (id: string) => void;
  onChoose: (next?: Composer) => void;
  updateDraft: (change: Partial<Draft>) => void;
  send: (path: string, body: Record<string, unknown>, key?: string) => void;
  showChanges: (id: string) => void;
  openSettings: () => void;
};

export function ChatComposer({
  post,
  project,
  execution,
  draft,
  target,
  busy: sending,
  blocked,
  online = true,
  visible,
  onChoose: choose,
  updateDraft,
  send,
  onSubmitted,
  showChanges,
  editor,
  director,
  setStop,
  openSettings,
}: ChatComposerProps & {
  onSubmitted: () => void;
  editor: React.RefObject<HTMLTextAreaElement | null>;
  director: ReturnType<typeof useDirector>;
}) {
  const report = post.comments.find((c) => c.runId === post.runId && c.kind === 'report');
  const reply = target?.type === 'reply' && !draft.intent;
  const fixed = target?.type === 'follow' ? target : undefined;
  const received =
    !!draft.outgoingKey && post.directorMessages?.some((m) => m.requestKey === draft.outgoingKey);
  const recovery = useOwnerDraft(
    post.projectId,
    received ||
      fixed ||
      draft.intent ||
      target?.seed ||
      execution === 'unsupported' ||
      project?.archived
      ? undefined
      : { kind: 'comment', postId: post.id, ...(reply && { parentId: target.target.id }) },
    draft.text,
    (text) => updateDraft({ text, outgoingKey: undefined, directorSent: undefined }),
  );
  const pendingReplies = (recovery.status.replyIds ?? []).flatMap(
    (id) => post.comments.find((c) => c.id === id) ?? [],
  );
  const latest = report && canFollow(post, report, post.version) ? report : undefined;
  const running = !isClosed(post.status);
  const privateReply = reply && target.target.localOnly === true;
  const ai = director.enabled && !privateReply;
  const [more, setMore] = useState<HTMLButtonElement | null>(null);
  // Clear a submitted text (including a reply) only once its exact receipt is
  // visible. A settings or network failure must not consume an unrelated draft.
  useEffect(() => {
    if (!received) return;
    updateDraft({
      text: '',
      images: undefined,
      files: undefined,
      outgoingKey: undefined,
      directorSent: undefined,
      intent: undefined,
      previous: undefined,
      snapshot: undefined,
    });
    if (reply) choose();
  }, [draft.outgoingKey, received]);
  const attachments = useChatAttachments(
    draft,
    ({ images, files }) => {
      director.dismiss();
      updateDraft({
        images,
        files,
        outgoingKey: undefined,
        ...(!images?.length && !files?.length && !draft.text.trim() && { directorSent: undefined }),
      });
    },
    editor,
    sending || !!director.pending || blocked || director.chat.uncertain || recovery.preparing,
  );
  const hasAttachments = !!draft.images?.length || !!draft.files?.length;
  const message = draft.text.trim() || attachmentIntent(draft, 'chat');
  const busy = sending || !!director.pending || attachments.reading || recovery.preparing;
  const intent = reply
    ? undefined
    : (draft.intent ?? (fixed ? (fixed.intent ?? 'follow') : undefined));
  const work = !!intent;
  const limit = work ? 3000 - (intent === 'revise' ? revisionPrefix.length : 0) : 2000;
  const stale = !!fixed && !canFollow(post, fixed.target, fixed.version);
  const staleDraft = work && !!draft.snapshot && !sameConversation(post, draft.snapshot);
  const staleReply =
    reply && !post.comments.some((c) => c.postId === post.id && c.id === target.target.id);
  const reason = !online
    ? tr('chat.youCanSendThisWhenTheConnectionReturns')
    : work && ['applying', 'pushing', 'checking', 'unknown'].includes(post.githubState ?? '')
      ? tr('chat.waitForTheGithubPushAndCiCheck')
      : busy
        ? tr('chat.sending')
        : blocked
          ? tr('chat.checkThatTheProjectAndChannelAreActive')
          : staleDraft
            ? tr('chat.theConversationChangedReviewTheLatestMessagesAnd')
            : stale
              ? tr('chat.theRunChangedSelectTheLatestReport')
              : staleReply
                ? tr('chat.checkWhichMessageYoureReplyingTo')
                : draft.text.length > limit
                  ? tr('chat.characterLimitExceeded')
                  : work && !latest
                    ? tr('chat.waitForThisTaskToFinishBeforeStarting')
                    : '';
  const disabled = !visible || !!reason || recovery.locked || !(work ? draft.text.trim() : message);
  const [proposal, offer] = useState<{ result: DirectorResponse; request: DirectorRequest }>();
  const [settings, configure] = useState(false);
  const [review, check] = useState<ReviewData>();
  const settingsId = useId();
  const action = intent
    ? tr('chat.reviewTask')
    : ai
      ? tr('chat.sendToAiDirector')
      : execution === 'codex' && !privateReply
        ? tr('chat.enableDirectorChat')
        : reply
          ? tr('chat.postReply')
          : tr('chat.postComment');
  const path = '/posts/' + encodeURIComponent(post.id);
  const localSave = localSaveChoice(reply, !!draft.directorSent);
  const latestComment = post.comments.at(-1)?.id ?? null;
  const canAsk = director.ready && !work && !privateReply;
  const consentNeeded = hasAttachments && !work && ai && !attachments.agreed;
  const nearLimit = draft.text.length > limit - 100;
  const compactDraft =
    !director.chat.uncertain &&
    !nearLimit &&
    (recovery.status.phase === 'dirty' || recovery.status.phase === 'saved');
  const draftNote = <DraftNotice draft={recovery} disabled={busy || director.chat.uncertain} />;
  const cannotSend =
    director.chat.uncertain ||
    (!work && !privateReply && (director.loading || director.failed || (ai && !director.ready)));
  function comment() {
    if (disabled || director.chat.uncertain || draft.text.length > 2000) return;
    setMore(null);
    check(undefined);
    attachments.reset();
    void recovery.send((key) => {
      send(
        path + '/comments',
        {
          body: draft.text.trim() || attachmentIntent(draft, 'local'),
          ...(reply && { parentId: target.target.id }),
        },
        key,
      );
      onSubmitted();
    });
  }
  function askDraft() {
    if (
      busy ||
      recovery.locked ||
      !director.ready ||
      director.chat.uncertain ||
      !visible ||
      blocked ||
      !online ||
      consentNeeded
    )
      return;
    attachments.reset();
    director.draft(message, draft, (result, request) => {
      updateDraft({ directorSent: true });
      offer({ result, request });
    });
  }
  function submit() {
    if (disabled || review || proposal || settings || more || cannotSend) return;
    if (consentNeeded) return attachments.focusConsent();
    if (intent && latest)
      check({
        report: latest,
        version: post.version,
        text: draft.text,
        original: draft.text,
        intent,
        lastCommentId: latestComment,
      });
    else if (!work && ai) {
      void recovery.send((requestKey) => {
        const key = director.sendChat(
          {
            type: 'message',
            text: message,
            parentId: reply ? target.target.id : undefined,
            images: draft.images,
            files: draft.files,
          },
          requestKey,
        );
        if (key) {
          attachments.reset();
          updateDraft({ outgoingKey: key });
          onSubmitted();
        }
      });
    } else if (!work && !director.loading) {
      if (execution === 'codex' && !privateReply) configure(true);
      else comment();
    }
  }
  function hint() {
    if (attachments.reading) return tr('chat.preparingAttachments');
    if (director.pending === 'draft') return tr('chat.theDirectorIsDraftingAFollowUp');
    if (director.pending === 'setting') return tr('chat.savingSettings');
    if (director.pending === 'chat') {
      if (!online) return tr('chat.wellCheckForAnAnswerWhenTheConnection');
      if (director.error) return director.error;
      if (director.chat.waiting) return tr('chat.sending2');
      if (director.chat.stopping) return tr('chat.stoppingResponse');
      return tr('chat.messageSentWaitingForAReply');
    }
    if (director.chat.uncertain) return tr('chat.deliveryIsUncertainWellCheckForASaved');
    if (reason || director.error) return reason || director.error;
    if (work) return tr('chat.reviewTheInstructionsAndSharedMaterialBeforeStarting');
    if (privateReply) return tr('chat.thisReplyStaysOnThisPcTheAi');
    if (director.notice) return director.notice;
    if (canAsk && draft.directorSent && message)
      return tr('chat.thePreviousRequestWasAlreadySentToOpenai');
    if (consentNeeded) return tr('chat.allowSharingOrChooseLocalStorageInSend');
    if (canAsk) return tr('chat.newWorkStartsAfterYouConfirm');
    if (execution === 'codex') return tr('chat.enableAiChatOrSaveAsAComment');
    return running
      ? tr('chat.commentsWontReachTheRunningTask')
      : tr('chat.savedOnlyInThisConversation');
  }
  useLayoutEffect(() => {
    const el = editor.current;
    if (!el) return;
    let width = el.clientWidth;
    function fit() {
      if (!el) return;
      el.style.height = 'auto';
      el.style.height = el.scrollHeight + 'px';
    }
    fit();
    const observer = new ResizeObserver(() => {
      if (width !== el.clientWidth) {
        width = el.clientWidth;
        fit();
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [draft.text, target, editor]);
  return (
    <div className="om-compose">
      {!compactDraft && draftNote}
      {!!pendingReplies.length && !target && !work && (
        <div className="owner-draft">
          <details>
            <summary>{tr('chat.replyDraftCount', { count: pendingReplies.length })}</summary>
            <nav aria-label={tr('chat.replyDraft')}>
              {pendingReplies.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className="link"
                  disabled={busy || director.chat.uncertain}
                  onClick={() =>
                    choose({ type: 'reply', target: c, version: post.version, mode: c.mode })
                  }
                >
                  {tr('chat.runNumber', { round: c.round })} · {commentPreview(c).slice(0, 48)}
                </button>
              ))}
            </nav>
          </details>
        </div>
      )}
      <div className="om-write" {...attachments.events} data-dragging={attachments.dragging}>
        {target && (
          <div className="om-target">
            <strong>
              {tr(reply ? 'chat.replyTo' : 'chat.followUpOn', {
                round: target.target.round,
                type: target.target.kind === 'report' ? tr('chat.report') : tr('chat.comment'),
              })}
            </strong>
            <span>{quotePreview(reportFiles(commentPreview(target.target)).body)}</span>
            <button
              type="button"
              aria-label={tr('chat.backToChat')}
              disabled={busy || director.chat.uncertain}
              onClick={() => choose()}
            >
              <X size={16} />
            </button>
          </div>
        )}
        {attachments.preview}
        <div className="om-input">
          <textarea
            ref={editor}
            rows={1}
            maxLength={limit}
            readOnly={busy || director.chat.uncertain}
            aria-busy={busy}
            value={draft.text}
            aria-label={
              reply ? tr('chat.replyText') : work ? tr('chat.instructions') : tr('chat.message')
            }
            aria-describedby="om-write-hint"
            placeholder={
              canAsk && hasAttachments
                ? attachmentIntent(draft, 'chat')
                : reply
                  ? tr('chat.writeAReply')
                  : work
                    ? tr('chat.describeTheNextTask')
                    : canAsk
                      ? tr('chat.askAQuestionOrRequestAFollowUp')
                      : execution === 'codex'
                        ? tr('chat.messageTheAiDirector')
                        : tr('chat.leaveACommentOnThisTask')
            }
            onChange={(e) => {
              director.dismiss();
              recovery.edit(e.target.value);
              updateDraft({
                text: e.target.value,
                outgoingKey: undefined,
                ...(!e.target.value.trim() && {
                  intent: undefined,
                  snapshot: undefined,
                  previous: undefined,
                  ...(!hasAttachments && { directorSent: undefined }),
                }),
              });
            }}
            onBlur={recovery.flush}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && e.repeat) {
                e.preventDefault();
                return;
              }
              if (!sendWithEnter(e.nativeEvent)) return;
              e.preventDefault();
              submit();
            }}
          />
        </div>
        {hasAttachments &&
          (canAsk ? (
            attachments.consent
          ) : (
            <span className="om-image-local">
              {work
                ? tr('chat.attachmentsStayInThisChatOnlyTheInstructions')
                : tr('chat.attachmentsStayOnThisPc')}
            </span>
          ))}
        <div className="om-compose-head">
          {attachments.picker}
          {execution === 'codex' && !work && (
            <button
              type="button"
              className="om-director-toggle"
              data-enabled={director.ready}
              aria-haspopup={director.failed ? undefined : 'dialog'}
              title={
                director.failed ? tr('chat.reloadAiSettings') : tr('chat.directorChatSettings')
              }
              disabled={busy || blocked || !online || director.loading}
              onClick={() => {
                attachments.reset();
                director.failed ? director.retry() : configure(true);
              }}
            >
              <MessageCircle size={16} />
              {director.failed
                ? tr('chat.reloadSettings')
                : director.enabled
                  ? tr('chat.aiDirector')
                  : tr('chat.enableDirectorChat')}
            </button>
          )}
          {latest && !reply && !stale && !work && director.enabled && (
            <button
              type="button"
              className="om-prompt"
              aria-haspopup="dialog"
              aria-label={tr('chat.draftAFollowUpPrompt')}
              title={tr('chat.sendYourTextAndTaskContextToOpenai')}
              disabled={
                busy ||
                recovery.locked ||
                blocked ||
                !director.ready ||
                !online ||
                consentNeeded ||
                director.chat.uncertain
              }
              onClick={askDraft}
            >
              <Sparkles size={16} />
              <span>
                {tr('chat.followUp2')} <span className="om-prompt-detail">{tr('chat.task')} </span>
                {tr('chat.prompt')}
              </span>
            </button>
          )}
          {message && !work && !privateReply && execution === 'codex' && (
            <>
              <button
                type="button"
                title={tr('chat.sendOptions')}
                aria-label={tr('chat.sendOptions')}
                aria-haspopup="menu"
                aria-expanded={!!more}
                disabled={disabled || director.chat.uncertain}
                onClick={(e) => setMore(e.currentTarget)}
              >
                <Ellipsis size={18} />
              </button>
              <Menu anchorEl={more} open={!!more} onClose={() => setMore(null)}>
                <MenuItem onClick={comment} disabled={disabled} title={localSave.hint}>
                  {localSave.label}
                </MenuItem>
              </Menu>
            </>
          )}
          {work && !fixed && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                updateDraft({
                  intent: undefined,
                  text: draft.previous ?? draft.text,
                  previous: undefined,
                  snapshot: undefined,
                })
              }
            >
              <X size={14} />
              {draft.previous ? tr('chat.restoreDraft') : tr('chat.backToChat')}
            </button>
          )}
          {running && (
            <button
              type="button"
              className="om-stop"
              disabled={
                !online || blocked || busy || ['cancelling', 'reconciling'].includes(post.status)
              }
              onClick={() => setStop(post.runId)}
            >
              <Square size={12} />
              {tr('chat.stop')}
            </button>
          )}
          {director.pending ? (
            <button
              className="om-send"
              type="button"
              aria-label={tr('chat.cancelDirectorRequest')}
              title={tr('chat.cancelDirectorRequest')}
              disabled={
                director.chat.stopping ||
                (director.pending === 'chat' && (!director.chat.progress || !online))
              }
              onClick={director.cancel}
            >
              <Square size={14} />
            </button>
          ) : (
            <button
              className="om-send"
              type="button"
              aria-label={action}
              title={
                consentNeeded ? tr('chat.allowAttachmentSharingToContinue') : action + ' (Enter)'
              }
              disabled={disabled || consentNeeded || cannotSend}
              onClick={submit}
            >
              <ArrowUp size={20} />
            </button>
          )}
        </div>
      </div>
      <div className="om-hint" id="om-write-hint">
        <span role="status" className={director.error || (!busy && !!reason) ? 'om-alert' : ''}>
          {director.pending && <LoaderCircle size={13} className="om-thinking" />}
          {hint()}
        </span>
        {director.chat.uncertain && !busy ? (
          <>
            <button
              type="button"
              className="link"
              title={tr('chat.stopRetryingAndKeepTheMessageAlreadySent')}
              onClick={director.chat.discard}
            >
              {tr('chat.dontResend')}
            </button>
            <button
              type="button"
              className="link"
              title={tr('chat.resendOnlyIfThereIsNoSavedMessage')}
              disabled={!online || blocked || !director.ready}
              onClick={director.chat.reconcile}
            >
              {tr('chat.checkAndRetry')}
            </button>
          </>
        ) : compactDraft ? (
          draftNote
        ) : (
          <span className={nearLimit ? 'om-length' : 'om-shortcuts'}>
            {nearLimit
              ? draft.text.length + ' / ' + limit
              : tr('chat.enterToSendShiftEnterForANew')}
          </span>
        )}
      </div>
      {settings && (
        <Dialog
          open
          fullWidth
          maxWidth="xs"
          aria-labelledby={settingsId}
          onClose={() => configure(false)}
          className="om-follow-dialog"
        >
          <DialogTitle id={settingsId}>{tr('chat.aiDirectorChat')}</DialogTitle>
          <DialogContent className="om-follow-summary">
            <strong>{project?.name}</strong>
            <p>{tr('chat.theAiDirectorAnswersQuestionsAndPreparesTask')}</p>
            <p>{tr('chat.chatAndDraftRequestsMaySendYourMessage')}</p>
            <p>{tr('chat.localCommentsAreSharedOnlyWhenSelectedImages')}</p>
            {director.error && <p role="alert">{director.error}</p>}
          </DialogContent>
          <DialogActions className="om-follow-actions">
            <button type="button" className="plain" onClick={() => configure(false)}>
              {tr('chat.close')}
            </button>
            <button
              type="button"
              className="primary"
              disabled={busy || blocked || !online}
              onClick={() => director.change(() => configure(false))}
            >
              {director.enabled ? tr('chat.disableChat') : tr('chat.enableChat')}
            </button>
          </DialogActions>
        </Dialog>
      )}
      {proposal && (
        <FollowPrompt
          initial={proposal.result.text}
          round={post.round}
          canUse={!!latest && sameConversation(post, proposal.request)}
          close={() => offer(undefined)}
          insert={(text) => {
            updateDraft({
              text,
              intent: 'follow',
              snapshot: {
                runId: proposal.request.runId,
                expectedVersion: proposal.request.expectedVersion,
                lastCommentId: proposal.request.lastCommentId,
              },
              mode: proposal.result.mode,
              workflow: proposal.result.workflow,
              previous: draft.text,
            });
            offer(undefined);
            requestAnimationFrame(() => editor.current?.focus());
          }}
        />
      )}
      {review && (
        <Suspense
          fallback={
            <Dialog
              open
              transitionDuration={0}
              aria-label={tr('chat.reviewTask2')}
              onClose={() => check(undefined)}
            >
              <DialogContent role="status">{tr('chat.preparingReview')}</DialogContent>
            </Dialog>
          }
        >
          <Review
            {...{
              post,
              project,
              execution,
              draft,
              updateDraft,
              showChanges,
              review,
              localSave,
              comment,
              openSettings,
            }}
            disabled={
              disabled || review.original !== draft.text || review.lastCommentId !== latestComment
            }
            close={() => check(undefined)}
            start={(request) => {
              check(undefined);
              attachments.reset();
              send(path + '/follow-ups', request);
              onSubmitted();
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
