import { counter, t as tr } from './i18n.ts';
import { useRef, useState } from 'react';
import { Dialog, DialogActions, DialogContent, DialogTitle } from '@mui/material';
import { Target } from 'lucide-react';
import type { PostDetail, Run } from '../../../packages/contracts/index.ts';
import {
  nextGoalInstruction,
  goalRemaining,
  type GoalAttempt,
} from '../../../packages/contracts/goal.ts';
import { api, explain, refresh } from './api';
import { isClosed } from './chatTimeline';
import { GoalFields, type GoalValues } from './GoalFields';
import { GoalChecks, GoalHistory } from './GoalResults';
import { draftGoal, goalChanged, reviewOf } from './goalView';
import './taskGoal.css';

type Props = {
  post: PostDetail;
  run?: Run;
  disabled: boolean;
  mayRevoke: boolean;
  demo: boolean;
  prepare: (text: string) => void;
  results: () => void;
  inspect: (step: GoalAttempt) => void;
  stop: () => void;
};

type Action = 'start' | 'update' | 'disable' | 'pause' | 'resume' | 'end';

export function ResolveGoal({ post, disabled }: Pick<Props, 'post' | 'disabled'>) {
  const [open, setOpen] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  async function resolve() {
    if (disabled || lock.current || !confirmed) return;
    lock.current = true;
    setPending(true);
    setError('');
    try {
      await api('/posts/' + encodeURIComponent(post.id) + '/goal', {
        key: crypto.randomUUID(),
        body: {
          action: 'resolve',
          runId: post.runId,
          expectedVersion: post.version,
          confirmedStopped: true,
        },
      });
      setOpen(false);
    } catch (e) {
      setError(explain(e));
    } finally {
      refresh(post.id);
      setPending(false);
      lock.current = false;
    }
  }
  return (
    <div className="room-banner">
      {tr('workflow.checkWhetherAutomaticRevisionHasEnded')}{' '}
      <button
        type="button"
        className="link"
        disabled={disabled}
        onClick={() => {
          setConfirmed(false);
          setError('');
          setOpen(true);
        }}
      >
        {tr('workflow.reconcileAndEnd')}
      </button>
      <Dialog
        open={open}
        fullWidth
        maxWidth="xs"
        aria-labelledby="resolve-goal-title"
        onClose={() => {
          if (!lock.current) setOpen(false);
        }}
      >
        <DialogTitle id="resolve-goal-title">
          {post.round}
          {tr('workflow.endRun')}
        </DialogTitle>
        <DialogContent className="goal-content">
          <strong>{post.title}</strong>
          <p>{tr('workflow.compareTheWorkflowAndCodexHistoryCancelIf')}</p>
          <p>{tr('workflow.uncertainChangesWontBeAppliedOrRerunAutomatically')}</p>
          <label className="goal-toggle">
            <input
              type="checkbox"
              checked={confirmed}
              disabled={pending}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            {tr('workflow.iConfirmedThatCodexFinishedThisRun')}
          </label>
          {error && <p role="alert">{error}</p>}
        </DialogContent>
        <DialogActions className="goal-actions">
          <button type="button" className="plain" disabled={pending} onClick={() => setOpen(false)}>
            {tr('tasks.cancel')}
          </button>
          <button
            type="button"
            className="primary"
            disabled={disabled || !confirmed || pending}
            onClick={() => void resolve()}
          >
            {tr('workflow.reconcileAndEnd')}
          </button>
        </DialogActions>
      </Dialog>
    </div>
  );
}

export function TaskGoal({
  post,
  run,
  disabled,
  mayRevoke,
  demo,
  prepare,
  results,
  inspect,
  stop,
}: Props) {
  const goal = post.goal;
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'read' | 'edit' | 'confirm' | 'end'>('read');
  const [values, setValues] = useState<GoalValues>({ objective: '', criteria: '', budget: 2 });
  const [automatic, setAutomatic] = useState(false);
  const [version, setVersion] = useState(post.version);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const editing = mode === 'edit' || mode === 'confirm';
  const stale = mode !== 'read' && post.version !== version;
  const blocked = disabled || pending || stale;
  // A lost reply in the shared queue must not block the separate versioned revocation request.
  const revokeBlocked = !mayRevoke || pending || stale;
  const remaining = goal ? goalRemaining(goal, post.round) : 0;
  const spent = goal ? goal.budget - remaining : 0;
  const { input, issue } = draftGoal(values.objective, values.criteria, values.budget, automatic);
  const changed = !!goal && !!input && goalChanged(goal, input);
  const difference =
    changed || !goal || !!goal.automatic !== automatic || goal.budget !== values.budget;
  const paused = goal?.state === 'paused';
  const closed = isClosed(post.status);
  const ready =
    closed &&
    !post.approvalPending &&
    (!post.githubState || ['failed', 'cancelled', 'succeeded'].includes(post.githubState));
  const assessment = run?.id === post.runId ? run.events.at(-1)?.report?.goalReview : undefined;
  const current = !!goal && run?.id === post.runId && run.settings?.goal?.id === goal.id;
  const last = goal?.attempts?.findLast((a) => a.runId === post.runId);
  const review = reviewOf(goal, assessment ?? (current && !closed ? last?.review : undefined));
  const verified = review?.checks.filter((c) => c.verdict === 'verified').length;
  const rehearsal = demo && !!goal && !review;
  const label = !goal
    ? tr('workflow.goal')
    : paused
      ? tr('workflow.pauseGoal')
      : !remaining
        ? tr('workflow.reviewGoal')
        : review
          ? tr('workflow.goal2') + verified + '/' + goal.criteria.length
          : current && !closed
            ? tr('workflow.goalProgress')
            : tr('desk.goals');

  function edit() {
    setVersion(post.version);
    setValues({
      objective: goal?.objective ?? post.title.slice(0, 240),
      criteria: goal?.criteria.join('\n') ?? post.criteria,
      budget: goal?.budget ?? 2,
    });
    setAutomatic(!demo && !!goal?.automatic);
    setMode('edit');
    setError('');
  }
  function close() {
    if (lock.current) return;
    setOpen(false);
    setError('');
  }
  function leave(next: () => void) {
    if (lock.current) return;
    close();
    next();
  }
  async function save(action: Action) {
    const revoke = action === 'disable' || action === 'pause';
    if ((revoke ? revokeBlocked : blocked) || lock.current) return;
    if (action === 'update' && changed && mode !== 'confirm') {
      setMode('confirm');
      return;
    }
    lock.current = true;
    setPending(true);
    setError('');
    try {
      await api('/posts/' + encodeURIComponent(post.id) + '/goal', {
        key: crypto.randomUUID(),
        body: {
          action,
          runId: post.runId,
          expectedVersion: post.version,
          ...(goal && { goalId: goal.id }),
          ...(action === 'start' || action === 'update' ? input : {}),
          ...(action === 'update' && changed && { confirmChange: true }),
        },
      });
      setMode('read');
      if (action === 'end') setOpen(false);
    } catch (e) {
      setError(explain(e));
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
        className={'goal-trigger' + (goal ? ' tracked' : '')}
        title={tr('workflow.goalAndCriteria')}
        aria-label={tr('workflow.goal3') + label}
        aria-haspopup="dialog"
        onClick={() => {
          if (goal) setMode('read');
          else edit();
          setOpen(true);
        }}
      >
        <Target size={16} />
        <span>{label}</span>
      </button>
      <Dialog open={open} fullWidth maxWidth="xs" aria-labelledby="task-goal-title" onClose={close}>
        <DialogTitle id="task-goal-title">
          {mode === 'end'
            ? tr('workflow.stopTrackingThisGoal')
            : mode === 'confirm'
              ? tr('workflow.confirmGoalChanges')
              : editing
                ? goal
                  ? tr('workflow.editTaskGoal')
                  : tr('workflow.setTaskGoal')
                : tr('workflow.goalAndResults')}
        </DialogTitle>
        <DialogContent className="goal-content">
          {stale ? (
            <p role="alert">{tr('workflow.taskOrGoalChangedCloseThisWindowAnd')}</p>
          ) : mode === 'edit' ? (
            <>
              <p>{tr('workflow.savingDoesNotStartAiWorkExternalAi')}</p>
              <GoalFields
                value={values}
                issue={issue}
                minBudget={spent}
                change={(patch) => setValues((v) => ({ ...v, ...patch }))}
              />
              <p className="goal-help">
                {spent > 0 && tr('workflow.used') + spent + tr('workflow.runs2')}
                {tr('workflow.followUpsAndAutomaticRevisionsShareTheLimit')}
              </p>
              {!demo && (
                <div className="goal-consent">
                  <label className="goal-toggle">
                    <input
                      type="checkbox"
                      checked={automatic}
                      onChange={(e) => setAutomatic(e.target.checked)}
                    />
                    {tr('workflow.allowAutomaticRevisionsOnTheNextRequest')}
                  </label>
                  <small>{tr('workflow.theOwnerMustOptInAgainWhenIncluding')}</small>
                </div>
              )}
              {!ready && (
                <p role="status">{tr('workflow.finishActiveRunsAndRequiredApprovalsFirst')}</p>
              )}
            </>
          ) : mode === 'confirm' && goal && input ? (
            <>
              <p>{tr('workflow.theGoalOrCriteriaChangedPreviousEvidenceStays')}</p>
              <div>
                <b>
                  {tr('workflow.before')} {goal.objective}
                </b>
                <ul>
                  {goal.criteria.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              </div>
              <div>
                <b>
                  {tr('workflow.after')} {input.objective}
                </b>
                <ul>
                  {input.criteria.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              </div>
              <p className="goal-help">
                {tr('workflow.used2')} {spent}
                {tr('workflow.runs3')} {input.budget - spent}
                {tr('workflow.remainingSavingWontStartARun')}
              </p>
            </>
          ) : mode === 'end' ? (
            <>
              <strong>{goal?.objective}</strong>
              <p>{tr('workflow.disableRevisionsAndLiftTheExtraRunLimit')}</p>
            </>
          ) : (
            goal && (
              <>
                <strong>{goal.objective}</strong>
                <div className="goal-count" role="status">
                  <span>
                    {post.status === 'reconciling'
                      ? tr('workflow.confirmStop')
                      : paused
                        ? tr('workflow.pause')
                        : review
                          ? (closed ? tr('workflow.met3') : tr('workflow.lastCheck')) +
                            verified +
                            ' / ' +
                            goal.criteria.length
                          : rehearsal
                            ? tr('workflow.simulationNoQaVerdict')
                            : current && !closed
                              ? tr('workflow.checking')
                              : current
                                ? tr('workflow.unknown')
                                : tr('workflow.notChecked')}
                  </span>
                  <span>
                    {tr('delivery.add')} {remaining}
                    {tr('workflow.remainingLimit')} {goal.budget}
                    {counter('times')}
                  </span>
                </div>
                <GoalChecks
                  criteria={goal.criteria}
                  review={review}
                  waiting={
                    last?.outcome === 'decision'
                      ? 'decision'
                      : current && !closed
                        ? 'working'
                        : current || rehearsal
                          ? 'unknown'
                          : 'pending'
                  }
                />
                {last && last.outcome !== 'verified' && (
                  <p>
                    <b>
                      {last.outcome === 'decision'
                        ? tr('workflow.ownerDecisionNeeded')
                        : last.outcome === 'limit'
                          ? tr('workflow.limitReached')
                          : tr('workflow.latestRecords')}
                    </b>
                    　{last.reason}
                  </p>
                )}
                {review?.next && (
                  <p>
                    <b>{tr('workflow.qaSuggestion')}</b>　{review.next}
                  </p>
                )}
                <GoalHistory
                  attempts={goal.attempts}
                  goal={goal}
                  inspect={(step) => leave(() => inspect(step))}
                />
                <p className="goal-help">
                  {paused
                    ? tr('workflow.newRunsBlockedStopTheActiveRunSeparately')
                    : !ready
                      ? tr('workflow.editOrResumeTheGoalWhenTheCurrent')
                      : !remaining
                        ? tr('workflow.limitReachedReviewResultsThenAdjustTheLimit')
                        : demo
                          ? tr('workflow.simulationsSkipRealQaVerdictsAndAutomaticRevisions')
                          : goal.automatic
                            ? tr('workflow.optInAgainOnYourNextRequestTo')
                            : tr('workflow.keepTheSameGoalAndCriteriaOnYour')}
                </p>
                <div className="goal-tools">
                  {(post.round > goal.baseRound || current) && (
                    <button type="button" className="link" onClick={() => leave(results)}>
                      {tr('workflow.viewEvidenceForThisRun')}
                    </button>
                  )}
                  {ready && (
                    <button type="button" className="link" disabled={blocked} onClick={edit}>
                      {tr('workflow.editGoal')}
                    </button>
                  )}
                  {goal.automatic && (
                    <button
                      type="button"
                      className="link"
                      disabled={revokeBlocked}
                      onClick={() => void save('disable')}
                    >
                      {tr('workflow.disableRevisions')}
                    </button>
                  )}
                  {!closed && (
                    <button
                      type="button"
                      className="link"
                      disabled={
                        blocked || post.status === 'cancelling' || post.status === 'reconciling'
                      }
                      onClick={() => leave(stop)}
                    >
                      {tr('workflow.stopRun')}
                    </button>
                  )}
                </div>
              </>
            )
          )}
          {error && <p role="alert">{error}</p>}
        </DialogContent>
        <DialogActions className="goal-actions">
          {mode === 'read' && goal && (
            <button
              type="button"
              className="link"
              disabled={blocked}
              onClick={() => {
                setVersion(post.version);
                setMode('end');
              }}
            >
              {tr('workflow.endTracking')}
            </button>
          )}
          <button
            type="button"
            className="plain"
            disabled={pending}
            onClick={() => {
              if (stale || mode === 'read' || !goal) close();
              else {
                setError('');
                setMode(mode === 'confirm' ? 'edit' : 'read');
              }
            }}
          >
            {!stale && mode !== 'read' && goal ? tr('tasks.cancel') : tr('chat.close')}
          </button>
          {!stale &&
            (editing ? (
              <button
                type="button"
                className="primary"
                disabled={blocked || !input || !ready || !difference || values.budget < spent}
                onClick={() => void save(goal ? 'update' : 'start')}
              >
                {mode === 'confirm'
                  ? tr('workflow.applyChanges')
                  : changed
                    ? tr('workflow.reviewChanges')
                    : tr('workflow.saveGoal')}
              </button>
            ) : mode === 'end' ? (
              <button
                type="button"
                className="primary"
                disabled={blocked}
                onClick={() => void save('end')}
              >
                {tr('workflow.endTracking')}
              </button>
            ) : (
              goal && (
                <>
                  {(remaining > 0 || paused) && (
                    <button
                      type="button"
                      className="plain"
                      disabled={paused ? blocked : revokeBlocked}
                      onClick={() => void save(paused ? 'resume' : 'pause')}
                    >
                      {paused ? tr('workflow.resume') : tr('workflow.pause')}
                    </button>
                  )}
                  {remaining > 0 && !paused && (
                    <button
                      type="button"
                      className="primary"
                      disabled={blocked || !ready || !run}
                      onClick={() => leave(() => prepare(nextGoalInstruction(goal, review)))}
                    >
                      {tr('workflow.planNextRequest')}
                    </button>
                  )}
                </>
              )
            ))}
        </DialogActions>
      </Dialog>
    </>
  );
}
