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
const labels = { follow: '추가 지시', revise: '보완 요청' };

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
          ? '전송 조건이 바뀌었습니다'
          : confirming
            ? '원본에 반영할 변경이 남아 있습니다'
            : labels[review.intent] + ' 확인'}
      </DialogTitle>
      <DialogContent className="om-follow-summary">
        {goal && !stale && (
          <p role={goalBlocked ? 'alert' : 'status'}>
            {goalBlocked
              ? '목표가 일시정지 상태이거나 한도에 도달했습니다. 업무 상단에서 목표를 확인하세요.'
              : '목표 한도에서 1회를 사용합니다. 이후 ' +
                (remaining - 1) +
                '회 남음 · ' +
                (checksGoal && choice.live ? '기준별 QA 점검 포함' : '별도 목표 점검 없음') +
                (consent.checked ? ' · 자동 보완 최대 ' + (remaining - 1) + '회' : '')}
          </p>
        )}
        {stale ? (
          <p role="alert">
            새 작업을 시작하지 않았습니다. 업무 상태와 작성 내용을 다시 확인해 주세요.
          </p>
        ) : confirming ? (
          <>
            <strong>
              {post.title} · {post.round + 1}차 {labels[review.intent]}
            </strong>
            <p>
              다음 회차를 시작하면 {post.round}차 변경을 더 이상 승인할 수 없습니다. 이어서
              사용하려면 먼저 검토하고 원본에 반영하세요.
            </p>
            <p>
              취소하면 원래 초안이 남습니다. 이전 변경을 검토할 때는 수정한 지시도 입력창에
              남습니다.
            </p>
          </>
        ) : (
          <>
            <strong>
              {post.title} · {post.round + 1}차
            </strong>
            {draft.directorSent && review.original.length <= 2000 && <p>{localSave.hint}</p>}
            {!!draft.images?.length && (
              <p>
                첨부 이미지 {draft.images.length}장은 대화에 보관합니다. 다음 작업에는 이미지 없이
                아래 지시를 전달합니다.
              </p>
            )}
            <textarea
              aria-label="실행할 지시"
              rows={5}
              maxLength={3000 - prefix.length}
              className="om-prompt-text"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            {edited && <p role="status">취소하면 원래 초안으로 돌아갑니다.</p>}
            <div className="om-options">
              <div className="form-pair">
                <WorkflowSelect
                  value={workflow}
                  change={(workflow) => updateDraft({ workflow, mode: defaultMode(workflow) })}
                />
                <ModeSelect value={draft.mode} onChange={(mode) => updateDraft({ mode })} />
              </div>
              {choice.control}
              {allowAuto && choice.live && (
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
                  지시를 입력창에 남기고 AI 작업 환경 열기
                </button>
              )}
            </div>
          </>
        )}
      </DialogContent>
      <DialogActions className="om-follow-actions">
        <button type="button" className="plain" autoFocus onClick={close}>
          {stale ? '닫기' : '취소'}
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
              이전 변경 검토
            </button>
          ) : edited ? (
            <button type="button" className="plain" onClick={keepEdits}>
              수정한 지시를 입력창에 남기기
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
              ? '반영하지 않고 다음 회차 시작'
              : typeof decision === 'object'
                ? '미반영 변경 확인'
                : consent.checked
                  ? '자동 보완 포함해 시작'
                  : choice.action}
          </button>
        )}
      </DialogActions>
    </Dialog>
  );
}
