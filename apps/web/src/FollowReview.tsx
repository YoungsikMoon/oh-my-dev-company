import { t as tr } from './i18n.ts';
import { useId, useLayoutEffect, useState } from 'react';
import { Dialog, DialogActions, DialogContent, DialogTitle } from '@mui/material';
import type { Comment } from '../../../packages/contracts/index.ts';
import type { ChatComposerProps } from './ChatComposer';
import type { localSaveChoice } from './chatIntent';
import { WorkflowSelect, ModeSelect } from './WorkOptions';
import { defaultMode } from './execution';
import { revisionPrefix } from './chatTimeline';
import { useAiChoice } from './AiChoice';
import { followDecision } from './followDecision';
import { goalFollow } from './goalView';
import { GoalConsent, useGoalConsent } from './GoalFields';
const labels = {
  get follow() {
    return tr('chat.additionalInstructions');
  },
  get revise() {
    return tr('chat.revisionRequest');
  },
};

export type ReviewData = {
  report: Comment;
  version: number;
  original: string;
  text: string;
  intent: 'revise' | 'follow';
  lastCommentId: string | null;
};
type ReviewProps = Pick<
  ChatComposerProps,
  'post' | 'project' | 'execution' | 'draft' | 'updateDraft' | 'showChanges' | 'openSettings'
> & {
  review: ReviewData;
  localSave: ReturnType<typeof localSaveChoice>;
  disabled: boolean;
  close: () => void;
  comment: () => void;
  start: (request: Record<string, unknown>) => void;
};

export default function FollowReview({
  post,
  project,
  execution,
  draft,
  updateDraft,
  showChanges,
  review,
  localSave,
  disabled,
  close,
  comment,
  start,
  openSettings,
}: ReviewProps) {
  const id = useId();
  const [confirmation, setConfirmation] = useState<string | null>();
  const [text, setText] = useState(review.text);
  const prefix = review.intent === 'revise' ? revisionPrefix : '';
  const instruction = prefix + text;
  const choice = useAiChoice(
    execution,
    project,
    draft.mode,
    post.title,
    instruction,
    {
      omitted: draft.omitted,
      change: (omitted) => updateDraft({ omitted }),
    },
    post.boardId,
    [post.criteria, post.restrictions].join('\n'),
    !!post.goal,
  );
  const workflow = draft.workflow ?? review.report.workflow ?? post.workflow;
  const goal = post.goal;
  const {
    remaining,
    blocked: goalBlocked,
    checksGoal,
    allowAuto,
  } = goalFollow(goal, post.round, instruction, !!choice.live?.auto);
  const base = {
    ...(choice.live && { live: choice.live }),
    reportId: review.report.id,
    expectedVersion: review.version,
    ...(review.lastCommentId && { expectedLastCommentId: review.lastCommentId }),
    expectedRound: review.report.round,
    instruction,
    mode: draft.mode,
    workflow,
  };
  const consent = useGoalConsent(
    allowAuto && goal ? JSON.stringify([base, goal.id, remaining]) : undefined,
    choice.autonomy?.repair,
  );
  const request = consent.checked && goal ? { ...base, goalConsent: goal.id } : base;
  const decision = followDecision(post, request, project?.version, confirmation);
  const stale = disabled || decision === 'stale' || project?.id !== post.projectId;
  const valid =
    !stale && !goalBlocked && !choice.invalid && !!text.trim() && instruction.length <= 3000;
  const confirming = confirmation !== undefined;
  const edited = text !== review.original;
  function keepEdits() {
    updateDraft({
      text,
      intent: review.intent,
      previous: draft.previous ?? draft.text,
      snapshot: {
        runId: review.report.runId,
        expectedVersion: review.version,
        lastCommentId: review.lastCommentId,
      },
    });
    close();
  }
  useLayoutEffect(() => {
    if (confirmation && !valid) setConfirmation(null);
  }, [confirmation, valid]);
  function proceed() {
    if (!valid) return;
    if (typeof decision === 'object') setConfirmation(decision.confirm);
    else if (decision === 'send') start(request);
  }
  return (
    <Dialog
      open
      fullWidth
      maxWidth="sm"
      onClose={close}
      aria-labelledby={id}
      className="om-follow-dialog"
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.repeat) e.preventDefault();
      }}
    >
      <DialogTitle id={id}>
        {stale
          ? tr('tasks.sharingConditionsChanged')
          : confirming
            ? tr('tasks.unappliedChangesRemain')
            : labels[review.intent] + tr('tasks.confirmation')}
      </DialogTitle>
      <DialogContent className="om-follow-summary">
        {goal && !stale && (
          <p role={goalBlocked ? 'alert' : 'status'}>
            {goalBlocked
              ? tr('tasks.theGoalIsPausedOrOutOfRuns')
              : tr('tasks.usesOneGoalRun') +
                (remaining - 1) +
                tr('tasks.remaining') +
                (checksGoal && choice.live
                  ? tr('tasks.qaForEachCriterion')
                  : tr('tasks.noSeparateGoalCheck')) +
                (consent.checked ? tr('tasks.revisionLimit', { count: remaining - 1 }) : '')}
          </p>
        )}
        {stale ? (
          <p role="alert">{tr('tasks.nothingStartedCheckTheTaskStatusAndInstructions')}</p>
        ) : confirming ? (
          <>
            <strong>
              {post.title} · {post.round + 1}
              {tr('chat.run')} {labels[review.intent]}
            </strong>
            <p>
              {tr('tasks.startingAnotherRunPreventsApprovalOfRun')} {post.round}
              {tr('tasks.reviewAndApplyThoseChangesFirstIfYou')}
            </p>
            <p>{tr('tasks.cancellingKeepsTheOriginalDraftReviewingChangesKeeps')}</p>
          </>
        ) : (
          <>
            <strong>
              {post.title} · {post.round + 1}
              {tr('chat.run')}
            </strong>
            {draft.directorSent && review.original.length <= 2000 && <p>{localSave.hint}</p>}
            {(!!draft.images?.length || !!draft.files?.length) && (
              <p>{tr('tasks.attachmentsStayInTheConversationOnlyTheFollowing')}</p>
            )}
            <textarea
              aria-label={tr('tasks.instructionsToRun')}
              rows={5}
              maxLength={3000 - prefix.length}
              className="om-prompt-text"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            {edited && <p role="status">{tr('tasks.cancelToRestoreTheOriginalDraft')}</p>}
            <div className="om-options">
              <div className="form-pair">
                <WorkflowSelect
                  value={workflow}
                  change={(workflow) => updateDraft({ workflow, mode: defaultMode(workflow) })}
                />
                <ModeSelect value={draft.mode} onChange={(mode) => updateDraft({ mode })} />
              </div>
              {choice.application}
              {choice.control}
              {allowAuto && choice.live && choice.autonomy?.repair !== false && (
                <GoalConsent {...consent} repairs={remaining - 1} turns={choice.live.turns} />
              )}
              {execution === 'codex' && choice.invalid && (
                <button
                  className="link"
                  type="button"
                  onClick={() => {
                    keepEdits();
                    openSettings();
                  }}
                >
                  {tr('tasks.keepInstructionsAndOpenAiWorkspace')}
                </button>
              )}
            </div>
          </>
        )}
      </DialogContent>
      <DialogActions className="om-follow-actions">
        <button type="button" className="plain" autoFocus onClick={close}>
          {stale ? tr('chat.close') : tr('tasks.cancel')}
        </button>
        {!stale &&
          (confirming ? (
            <button
              type="button"
              className="primary"
              onClick={() => {
                if (edited) keepEdits();
                else close();
                showChanges(post.runId);
              }}
            >
              {tr('tasks.reviewPreviousChanges')}
            </button>
          ) : edited ? (
            <button type="button" className="plain" onClick={keepEdits}>
              {tr('tasks.keepEditedInstructionsInComposer')}
            </button>
          ) : (
            review.original.length <= 2000 && (
              <button type="button" className="plain" title={localSave.hint} onClick={comment}>
                {localSave.label}
              </button>
            )
          ))}
        {!stale && (
          <button
            type="button"
            className={confirming ? 'outline' : 'primary'}
            disabled={!valid}
            onClick={proceed}
          >
            {confirming
              ? tr('tasks.startNextRunWithoutApplying')
              : typeof decision === 'object'
                ? tr('tasks.reviewPendingChanges')
                : consent.checked
                  ? tr('tasks.startWithAutomaticRevisions')
                  : choice.action}
          </button>
        )}
      </DialogActions>
    </Dialog>
  );
}
