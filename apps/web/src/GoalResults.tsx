import { counter, t as tr, locale } from './i18n.ts';
import type { Goal, GoalAttempt, GoalReview, GoalStep } from '../../../packages/contracts/goal.ts';
import type { PostDetail, Run } from '../../../packages/contracts/index.ts';
import { goalRemaining } from '../../../packages/contracts/goal.ts';
import { isClosed } from './chatTimeline';
import { linkedText, useSources } from './ChatFiles';
import { CommitId } from './CommitId';
import { ReviewChecks } from './DeliveryReview';
import { reviewOf } from './goalView';
import { projectFlow, taskProgress } from './graphLayout';
import './taskGoal.css';

const verdicts = {
  get verified() {
    return tr('workflow.met');
  },
  get missing() {
    return tr('workflow.notMet');
  },
  get unknown() {
    return tr('workflow.unknown');
  },
  get decision() {
    return tr('workflow.ownerDecisionNeeded');
  },
  get repair() {
    return tr('workflow.autoRevision2');
  },
  get limit() {
    return tr('workflow.limitReached');
  },
  get working() {
    return tr('projects.inProgress2');
  },
  get pending() {
    return tr('workflow.notChecked');
  },
} as const;

export function GoalChecks({
  criteria,
  review,
  waiting = 'pending',
  runId,
}: {
  criteria: string[];
  review?: GoalReview;
  waiting?: 'decision' | 'working' | 'pending' | 'unknown';
  runId?: string;
}) {
  const source = useSources();
  const scope = source && runId ? { ...source, runId } : source;
  return (
    <ol className="goal-checks">
      {criteria.map((line, index) => {
        const check = review?.checks[index];
        const verdict =
          waiting === 'decision' && check?.verdict === 'unknown'
            ? 'decision'
            : (check?.verdict ?? waiting);
        return (
          <li key={line}>
            <div>
              <b>
                {index + 1}. {line}
              </b>
              <span className={verdict}>{verdicts[verdict]}</span>
            </div>
            {check && (
              <p>
                {check.reason}
                {check.source && <> · {linkedText(check.source, scope, true)}</>}
              </p>
            )}
          </li>
        );
      })}
    </ol>
  );
}

export function GoalEvidence({ step, runId }: { step: GoalStep; runId?: string }) {
  const source = useSources();
  const scope = source && runId ? { ...source, runId } : source;
  return (
    <>
      <p>{step.reason}</p>
      {step.plan && (
        <p>
          <b>{tr('workflow.nextPlan')}</b>　{step.plan}
        </p>
      )}
      {!!step.checks?.length && <ReviewChecks checks={step.checks} />}
      <details>
        <summary>{tr('workflow.executionDetails')}</summary>
        {!!step.files?.length && (
          <p>
            <b>{tr('workflow.targetFiles')}</b>　{linkedText(step.files.join(' · '), scope, false)}
          </p>
        )}
        {step.commit && (
          <p>
            <b>{tr('delivery.commit')}</b>　<CommitId id={step.commit} />
          </p>
        )}
        <small>
          {tr('workflow.callCount', { count: step.calls })} ·{' '}
          {step.tokens === undefined
            ? tr('workflow.tokenCountUnknown')
            : step.tokens.toLocaleString(locale()) + tr('workflow.tokens')}
        </small>
      </details>
    </>
  );
}

export function GoalHistory({
  attempts,
  goal,
  inspect,
}: {
  attempts?: GoalAttempt[];
  goal: Pick<Goal, 'id' | 'criteria'>;
  inspect?: (attempt: GoalAttempt) => void;
}) {
  if (!attempts?.length) return null;
  return (
    <details className="goal-history">
      <summary>
        {tr('workflow.checksAndRevisions')} {attempts.length}
        {counter('entries')}
      </summary>
      <ol>
        {attempts.map((step, i) => (
          <li key={i}>
            <strong>
              {step.round}
              {tr('chat.roundSeparator')}{' '}
              {step.attempt
                ? tr('workflow.revision') + step.attempt + counter('times')
                : tr('workflow.initialCheck')}{' '}
              · {verdicts[step.outcome]}
            </strong>
            <time dateTime={step.createdAt}>
              {new Date(step.createdAt).toLocaleTimeString(locale())}
            </time>
            <GoalEvidence step={step} runId={step.runId} />
            {reviewOf(goal, step.review) && (
              <details>
                <summary>{tr('workflow.criteriaAtThisPoint')}</summary>
                <GoalChecks
                  criteria={goal.criteria}
                  review={step.review}
                  runId={step.runId}
                  waiting={step.outcome === 'decision' ? 'decision' : 'unknown'}
                />
              </details>
            )}
            {inspect && (
              <button type="button" className="link" onClick={() => inspect(step)}>
                {tr('chat.viewWorkflow')}
              </button>
            )}
          </li>
        ))}
      </ol>
    </details>
  );
}

export function GoalReport({ run }: { run: Run }) {
  const snapshot = run.settings?.goal;
  if (!snapshot?.criteria) return null;
  const review = reviewOf(
    { id: snapshot.id, criteria: snapshot.criteria },
    run.events.at(-1)?.report?.goalReview,
  );
  const attempts = run.events.flatMap((e) =>
    e.seq <= run.seq && e.goalStep
      ? [{ ...e.goalStep, runId: run.id, round: run.round, createdAt: e.createdAt }]
      : [],
  );
  const last = attempts.at(-1);
  const count = review?.checks.filter((c) => c.verdict === 'verified').length;
  return (
    <section className="goal-report">
      <h3>
        {tr('workflow.goalCheck')}
        {count !== undefined &&
          ' · ' + count + '/' + snapshot.criteria.length + tr('workflow.met2')}
      </h3>
      {snapshot.objective && <p>{snapshot.objective}</p>}
      <GoalChecks
        criteria={snapshot.criteria}
        review={review}
        waiting={last?.outcome === 'decision' ? 'decision' : 'unknown'}
      />
      {last && last.outcome !== 'verified' && <p>{last.reason}</p>}
      {review?.next && (
        <p>
          <b>{tr('workflow.qaSuggestion')}</b>　{review.next}
        </p>
      )}
      <GoalHistory attempts={attempts} goal={{ id: snapshot.id, criteria: snapshot.criteria }} />
    </section>
  );
}

export function GoalProgress({ goal, post, run }: { goal: Goal; post: PostDetail; run?: Run }) {
  const current = run?.id === post.runId && run.settings?.goal?.id === goal.id ? run : undefined;
  const last = goal.attempts?.findLast((a) => a.runId === post.runId);
  const pending =
    current && !isClosed(post.status)
      ? projectFlow(current, current.seq)
          .nodes.filter((n) => n.state === 'running')
          .map((n) => (n.member?.name ? n.member.name + ' · ' : '') + (taskProgress(n) || n.title))
          .join(' / ')
      : '';
  const next =
    post.status === 'reconciling'
      ? tr('workflow.confirmStop')
      : goal.state === 'paused'
        ? tr('workflow.pause')
        : !isClosed(post.status)
          ? pending || tr('workflow.running')
          : post.approvalPending
            ? tr('workflow.reviewLocalChanges')
            : last?.outcome === 'decision'
              ? tr('workflow.ownerDecisionNeeded')
              : last?.outcome === 'limit'
                ? tr('workflow.limitReached')
                : post.completedAt
                  ? tr('workflow.ownerReviewed')
                  : current
                    ? tr('workflow.reviewResults2')
                    : tr('workflow.awaitingInstructions');
  const repairing = !isClosed(post.status) && last?.outcome === 'repair';
  const title = [goal.objective, next, last?.reason].filter(Boolean).join(' · ');
  return (
    <div className="room-goal" role="status" title={title}>
      <span>
        {goal.objective} · <b>{next}</b>
      </span>
      <span>
        {post.round}
        {tr('chat.roundSeparator')}{' '}
        {!!goal.autoUsed && tr('workflow.revisionNumber', { round: goal.autoUsed })}
        {tr('delivery.add')} {goalRemaining(goal, post.round)}
        {tr('workflow.remaining')}
      </span>
      {repairing && (
        <span className="goal-reason">
          {tr('workflow.reasonForRevision')} {last.reason}
        </span>
      )}
    </div>
  );
}
