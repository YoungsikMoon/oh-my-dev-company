import type { Goal, GoalAttempt, GoalReview, GoalStep } from '../../../packages/contracts/goal.ts';
import type { PostDetail, Run } from '../../../packages/contracts/index.ts';
import { goalRemaining } from '../../../packages/contracts/goal.ts';
import { isClosed } from './chatTimeline';
import { linkedText, useSources } from './ChatFiles';
import { reviewOf } from './goalView';
import { projectFlow } from './graphLayout';
import './taskGoal.css';

const verdicts = {
  verified: '달성',
  missing: '미달',
  unknown: '미확인',
  decision: '대표 판단 필요',
  repair: '자동 보완',
  limit: '한도 도달',
  working: '진행 중',
  pending: '확인 전',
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
          <b>다음 계획</b>　{step.plan}
        </p>
      )}
      {!!step.checks?.length && (
        <ul>
          {step.checks.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      )}
      {!!step.files?.length && (
        <p>
          <b>대상 파일</b>　{linkedText(step.files.join(' · '), scope, false)}
        </p>
      )}
      {step.commit && (
        <p>
          <b>커밋</b>　{step.commit}
        </p>
      )}
      <small>
        누적 호출 {step.calls}회 ·{' '}
        {step.tokens === undefined
          ? '토큰 수 미확인'
          : step.tokens.toLocaleString('ko-KR') + ' 토큰'}
      </small>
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
      <summary>검증과 보완 기록 {attempts.length}건</summary>
      <ol>
        {attempts.map((step, i) => (
          <li key={i}>
            <strong>
              {step.round}차 · {step.attempt ? '보완 ' + step.attempt + '회' : '최초 검증'} ·{' '}
              {verdicts[step.outcome]}
            </strong>
            <time dateTime={step.createdAt}>
              {new Date(step.createdAt).toLocaleTimeString('ko-KR')}
            </time>
            <GoalEvidence step={step} runId={step.runId} />
            {reviewOf(goal, step.review) && (
              <details>
                <summary>이때의 기준별 판정</summary>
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
                업무 흐름 보기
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
        목표 검증{count !== undefined && ' · ' + count + '/' + snapshot.criteria.length + '개 달성'}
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
          <b>QA 제안</b>　{review.next}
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
          .map((n) => (n.member?.name ? n.member.name + ' · ' : '') + n.title)
          .join(' / ')
      : '';
  const next =
    post.status === 'reconciling'
      ? '종료 확인 필요'
      : goal.state === 'paused'
        ? '일시정지'
        : !isClosed(post.status)
          ? pending || '실행 중'
          : post.approvalPending
            ? '원본 반영 검토'
            : last?.outcome === 'decision'
              ? '대표 판단 필요'
              : last?.outcome === 'limit'
                ? '한도 도달'
                : post.completedAt
                  ? '대표 확인 완료'
                  : current
                    ? '결과 검토'
                    : '다음 지시 대기';
  const repairing = !isClosed(post.status) && last?.outcome === 'repair';
  const title = [goal.objective, next, last?.reason].filter(Boolean).join(' · ');
  return (
    <div className="room-goal" role="status" title={title}>
      <span>
        {goal.objective} · <b>{next}</b>
      </span>
      <span>
        {post.round}차 · {!!goal.autoUsed && '자동 보완 ' + goal.autoUsed + '회 · '}추가{' '}
        {goalRemaining(goal, post.round)}회 남음
      </span>
      {repairing && <span className="goal-reason">보완 사유 · {last.reason}</span>}
    </div>
  );
}
