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
      자동 보완의 종료 여부를 확인해 주세요.{' '}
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
        결과 대조 후 종료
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
        <DialogTitle id="resolve-goal-title">{post.round}차 실행을 종료할까요?</DialogTitle>
        <DialogContent className="goal-content">
          <strong>{post.title}</strong>
          <p>
            업무 흐름과 Codex 실행 기록을 대조하세요. 아직 실행 중이거나 종료를 확인할 수 없으면
            취소하세요.
          </p>
          <p>
            결과가 불확실한 작업은 반영하지 않으며 자동으로 다시 실행하지 않습니다. 업무 완료
            처리와는 별개입니다.
          </p>
          <label className="goal-toggle">
            <input
              type="checkbox"
              checked={confirmed}
              disabled={pending}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            이 회차의 Codex 실행이 끝난 것을 직접 확인했습니다.
          </label>
          {error && <p role="alert">{error}</p>}
        </DialogContent>
        <DialogActions className="goal-actions">
          <button type="button" className="plain" disabled={pending} onClick={() => setOpen(false)}>
            취소
          </button>
          <button
            type="button"
            className="primary"
            disabled={disabled || !confirmed || pending}
            onClick={() => void resolve()}
          >
            결과 대조 후 종료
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
    ? '목표'
    : paused
      ? '목표 정지'
      : !remaining
        ? '목표 검토'
        : review
          ? '목표 ' + verified + '/' + goal.criteria.length
          : current && !closed
            ? '목표 진행'
            : '목표 추적';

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
        title="업무 목표와 검증 기준"
        aria-label={'업무 목표 · ' + label}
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
            ? '목표 추적을 종료할까요?'
            : mode === 'confirm'
              ? '목표 변경 확인'
              : editing
                ? goal
                  ? '업무 목표 수정'
                  : '업무 목표 설정'
                : '목표와 검증 결과'}
        </DialogTitle>
        <DialogContent className="goal-content">
          {stale ? (
            <p role="alert">
              업무 또는 목표가 변경되었습니다. 창을 닫고 최신 기록을 다시 확인해 주세요.
            </p>
          ) : mode === 'edit' ? (
            <>
              <p>
                목표를 저장해도 AI가 실행되지 않습니다. 지시에 포함한 목표와 기준은 조회 권한이 있는
                외부 AI에도 보입니다.
              </p>
              <GoalFields
                value={values}
                issue={issue}
                minBudget={spent}
                change={(patch) => setValues((v) => ({ ...v, ...patch }))}
              />
              <p className="goal-help">
                {spent > 0 && '이미 ' + spent + '회 사용했습니다. '}후속 지시와 자동 보완이 이
                한도를 함께 씁니다. 목표를 수정해도 사용한 횟수는 유지됩니다.
              </p>
              {!demo && (
                <div className="goal-consent">
                  <label className="goal-toggle">
                    <input
                      type="checkbox"
                      checked={automatic}
                      onChange={(e) => setAutomatic(e.target.checked)}
                    />
                    다음 지시에서 자동 보완 선택 가능
                  </label>
                  <small>
                    목표를 포함한 다음 지시에서 대표가 다시 허용해야 합니다. 지시 1회와 자동 보완에
                    최소 2회의 한도가 필요합니다.
                  </small>
                </div>
              )}
              {!ready && <p role="status">진행 중인 회차와 필요한 승인을 먼저 마쳐 주세요.</p>}
            </>
          ) : mode === 'confirm' && goal && input ? (
            <>
              <p>
                목표 또는 기준이 바뀌어 기존 판정을 사용할 수 없습니다. 이전 회차에 근거를 보존하고
                새 기준으로 다시 검증합니다.
              </p>
              <div>
                <b>변경 전 · {goal.objective}</b>
                <ul>
                  {goal.criteria.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              </div>
              <div>
                <b>변경 후 · {input.objective}</b>
                <ul>
                  {input.criteria.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              </div>
              <p className="goal-help">
                사용한 {spent}회 유지 · 추가 {input.budget - spent}회 남음. 변경만으로 새 실행이
                시작되지 않습니다.
              </p>
            </>
          ) : mode === 'end' ? (
            <>
              <strong>{goal?.objective}</strong>
              <p>
                자동 보완을 끄고 추가 회차 제한을 해제합니다. 이미 시작한 작업과 보고 기록은
                유지되며 업무 완료는 별도로 결정합니다.
              </p>
            </>
          ) : (
            goal && (
              <>
                <strong>{goal.objective}</strong>
                <div className="goal-count" role="status">
                  <span>
                    {post.status === 'reconciling'
                      ? '종료 확인 필요'
                      : paused
                        ? '일시정지'
                        : review
                          ? (closed ? '달성 ' : '최근 검증 ') +
                            verified +
                            ' / ' +
                            goal.criteria.length
                          : rehearsal
                            ? '모의 실행 · QA 판정 없음'
                            : current && !closed
                              ? '검증 진행 중'
                              : current
                                ? '미확인'
                                : '확인 전'}
                  </span>
                  <span>
                    추가 {remaining}회 남음 · 한도 {goal.budget}회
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
                        ? '대표 판단 필요'
                        : last.outcome === 'limit'
                          ? '한도 도달'
                          : '최근 기록'}
                    </b>
                    　{last.reason}
                  </p>
                )}
                {review?.next && (
                  <p>
                    <b>QA 제안</b>　{review.next}
                  </p>
                )}
                <GoalHistory
                  attempts={goal.attempts}
                  goal={goal}
                  inspect={(step) => leave(() => inspect(step))}
                />
                <p className="goal-help">
                  {paused
                    ? '새 회차가 차단됩니다. 진행 중인 실행은 별도로 중단할 수 있습니다.'
                    : !ready
                      ? '현재 실행과 필요한 승인이 끝나면 목표를 수정하거나 이어서 진행할 수 있습니다.'
                      : !remaining
                        ? '한도에 도달했습니다. 결과를 검토한 뒤 한도를 조정하거나 추적을 종료하세요.'
                        : demo
                          ? '모의 실행에서는 실제 QA 판정과 자동 보완을 진행하지 않습니다.'
                          : goal.automatic
                            ? '자동 보완은 다음 지시에서 한 번 더 허용해야 실행됩니다.'
                            : '다음 지시에 목표와 기준을 그대로 두면 독립 QA가 점검합니다.'}
                </p>
                <div className="goal-tools">
                  {(post.round > goal.baseRound || current) && (
                    <button type="button" className="link" onClick={() => leave(results)}>
                      이번 회차 근거 보기
                    </button>
                  )}
                  {ready && (
                    <button type="button" className="link" disabled={blocked} onClick={edit}>
                      목표 수정
                    </button>
                  )}
                  {goal.automatic && (
                    <button
                      type="button"
                      className="link"
                      disabled={revokeBlocked}
                      onClick={() => void save('disable')}
                    >
                      자동 보완 해제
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
                      실행 중단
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
              추적 종료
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
            {!stale && mode !== 'read' && goal ? '취소' : '닫기'}
          </button>
          {!stale &&
            (editing ? (
              <button
                type="button"
                className="primary"
                disabled={blocked || !input || !ready || !difference || values.budget < spent}
                onClick={() => void save(goal ? 'update' : 'start')}
              >
                {mode === 'confirm' ? '변경 적용' : changed ? '변경 확인' : '목표 저장'}
              </button>
            ) : mode === 'end' ? (
              <button
                type="button"
                className="primary"
                disabled={blocked}
                onClick={() => void save('end')}
              >
                추적 종료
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
                      {paused ? '재개' : '일시정지'}
                    </button>
                  )}
                  {remaining > 0 && !paused && (
                    <button
                      type="button"
                      className="primary"
                      disabled={blocked || !ready || !run}
                      onClick={() => leave(() => prepare(nextGoalInstruction(goal, review)))}
                    >
                      다음 지시 준비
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
