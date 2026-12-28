import { useRef, useState } from 'react';
import { Dialog, DialogActions, DialogContent, DialogTitle } from '@mui/material';
import { CircleCheck, CircleHelp, CircleMinus, Target } from 'lucide-react';
import type { PostDetail, Run } from '../../../packages/contracts/index.ts';
import { nextGoalInstruction, goalRemaining } from '../../../packages/contracts/goal.ts';
import { api, explain, refresh } from './api';
import { isClosed } from './chatTimeline';
import './taskGoal.css';

type Props = {
  post: PostDetail;
  run?: Run;
  disabled: boolean;
  demo: boolean;
  prepare: (text: string) => void;
  results: () => void;
};
const verdicts = {
  verified: ['QA 확인', CircleCheck],
  missing: ['보완 필요', CircleMinus],
  unknown: ['미확인', CircleHelp],
} as const;

export function TaskGoal({ post, run, disabled, demo, prepare, results }: Props) {
  const [open, setOpen] = useState(false);
  const [objective, setObjective] = useState(post.title.slice(0, 240));
  const [criteria, setCriteria] = useState(post.criteria);
  const [budget, setBudget] = useState(2);
  const [endTarget, setEndTarget] = useState<string>();
  const ending = !!endTarget && endTarget === post.goal?.id;
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const goal = post.goal;
  const remaining = goal ? goalRemaining(goal, post.round) : 0;
  const paused = goal?.state === 'paused';
  const ready =
    isClosed(post.status) &&
    !post.approvalPending &&
    (!post.githubState || ['failed', 'cancelled', 'succeeded'].includes(post.githubState));
  const assessment = run?.id === post.runId ? run.events.at(-1)?.report?.goalReview : undefined;
  const review = goal && assessment?.id === goal.id ? assessment : undefined;
  const verified = review?.checks.filter((c) => c.verdict === 'verified').length;
  const label = goal
    ? paused
      ? '목표 정지'
      : !remaining
        ? '목표 검토'
        : review
          ? '목표 ' + verified + '/' + goal.criteria.length
          : '목표 진행'
    : '목표';
  const lines = criteria
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  const issue =
    lines.length > 6
      ? '완료 기준은 6개까지 적을 수 있습니다.'
      : lines.some((s) => s.length > 180)
        ? '한 줄이 180자를 넘었습니다. 기준을 나눠 주세요.'
        : new Set(lines).size !== lines.length
          ? '같은 완료 기준이 두 번 입력됐습니다.'
          : '';
  const valid = !!objective.trim() && objective.length <= 240 && lines.length > 0 && !issue;
  function close() {
    if (lock.current) return;
    setOpen(false);
    setEndTarget(undefined);
    setError('');
  }
  async function save(action: 'start' | 'pause' | 'resume' | 'end') {
    if (disabled || lock.current) return;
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
          ...(goal
            ? { goalId: goal.id }
            : { objective: objective.trim(), criteria: lines, budget }),
        },
      });
      if (action === 'end') {
        setEndTarget(undefined);
        setOpen(false);
      }
    } catch (e) {
      setError(explain(e));
    } finally {
      refresh(post.id);
      setPending(false);
      lock.current = false;
    }
  }
  const blocked = disabled || pending;
  const handoff = goal ? nextGoalInstruction(goal, review) : '';
  const rehearsal = demo && !!goal && post.round > goal.baseRound && !review;
  return (
    <>
      <button
        type="button"
        className={'goal-trigger' + (goal ? ' tracked' : '')}
        title="업무 목표와 검증 기준"
        aria-label={'업무 목표 · ' + label}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Target size={16} />
        <span>{label}</span>
      </button>
      <Dialog open={open} fullWidth maxWidth="xs" aria-labelledby="task-goal-title" onClose={close}>
        <DialogTitle id="task-goal-title">
          {ending ? '목표 추적을 종료할까요?' : goal ? '목표와 검증 결과' : '업무 목표 설정'}
        </DialogTitle>
        <DialogContent className="goal-content">
          {goal ? (
            <>
              <strong>{goal.objective}</strong>
              {ending ? (
                <p>
                  추가 회차 제한이 해제됩니다. 이미 시작한 작업과 보고 기록은 유지되며 업무 완료는
                  별도로 결정합니다.
                </p>
              ) : (
                <>
                  <div className="goal-count">
                    <span>
                      {paused
                        ? '일시정지'
                        : review
                          ? 'QA 확인 ' + verified + ' / ' + goal.criteria.length
                          : rehearsal
                            ? '모의 실행 · QA 판정 없음'
                            : '목표 점검 대기'}
                    </span>
                    <span>
                      추가 {remaining}회 남음 · 한도 {goal.budget}회
                    </span>
                  </div>
                  <ol>
                    {goal.criteria.map((item, i) => {
                      const check = review?.checks[i];
                      const [name, Icon] = check
                        ? verdicts[check.verdict]
                        : ([rehearsal ? '모의 실행' : '점검 전', CircleMinus] as const);
                      return (
                        <li key={item}>
                          <div>
                            <b>
                              {i + 1}. {item}
                            </b>
                            <span className={check?.verdict}>
                              <Icon size={14} />
                              {name}
                            </span>
                          </div>
                          {check && (
                            <p>
                              {check.reason}
                              {check.source && ' · ' + check.source}
                            </p>
                          )}
                        </li>
                      );
                    })}
                  </ol>
                  {review?.next && (
                    <p>
                      <b>QA 제안</b>　{review.next}
                    </p>
                  )}
                  {post.round > goal.baseRound && (
                    <button
                      type="button"
                      className="link"
                      onClick={() => {
                        close();
                        results();
                      }}
                    >
                      이번 회차 근거 보기
                    </button>
                  )}
                  <p className="goal-help">
                    {paused
                      ? '새 회차를 시작할 수 없습니다. 진행 중인 작업은 업무 관리 메뉴에서 중단할 수 있습니다.'
                      : !ready
                        ? '현재 회차와 필요한 승인이 끝나면 이어서 진행할 수 있습니다.'
                        : !remaining
                          ? '한도에 도달했습니다. 최종 보고를 검토한 뒤 목표 추적을 종료하거나 업무 완료를 결정하세요.'
                          : demo
                            ? '모의 실행에서는 실제 QA 판정이 기록되지 않습니다.'
                            : '다음 지시에서 목표와 기준을 그대로 두면 독립 QA가 점검합니다. 실행한 지시와 보고는 이 업무의 조회 권한이 있는 도구에도 보입니다.'}
                  </p>
                </>
              )}
            </>
          ) : (
            <>
              <p>
                여러 회차에 걸쳐 달성할 목표를 정하세요. 목표를 저장해도 AI는 실행되지 않습니다.
              </p>
              <label>
                목표
                <input
                  value={objective}
                  maxLength={240}
                  onChange={(e) => setObjective(e.target.value)}
                />
              </label>
              <label>
                완료 기준
                <textarea
                  value={criteria}
                  rows={4}
                  placeholder={'예시\n중복 주문이 발생하지 않는다.\n기존 주문 내역은 유지된다.'}
                  onChange={(e) => setCriteria(e.target.value)}
                />
                <small>한 줄에 한 가지씩 최대 6개 · 각 180자 이내</small>
              </label>
              {issue && <p role="alert">{issue}</p>}
              <label>
                추가 실행 한도
                <select value={budget} onChange={(e) => setBudget(Number(e.target.value))}>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n}회
                    </option>
                  ))}
                </select>
              </label>
              <p className="goal-help">
                이 업무의 일반 지시, CLI, CI 보완을 포함한 모든 후속 회차에 적용합니다. 회차별 AI
                호출 한도와 승인 절차는 유지됩니다.
              </p>
              {!ready && <p role="status">진행 중인 회차와 필요한 승인을 먼저 마쳐 주세요.</p>}
            </>
          )}
          {error && <p role="alert">{error}</p>}
        </DialogContent>
        <DialogActions className="goal-actions">
          {goal && !ending && (
            <button
              type="button"
              className="link"
              disabled={blocked}
              onClick={() => setEndTarget(goal.id)}
            >
              추적 종료
            </button>
          )}
          <button
            type="button"
            className="plain"
            disabled={pending}
            onClick={() => (ending ? setEndTarget(undefined) : close())}
          >
            {ending ? '취소' : '닫기'}
          </button>
          {!goal ? (
            <button
              type="button"
              className="primary"
              disabled={blocked || !valid || !ready}
              onClick={() => void save('start')}
            >
              목표 저장
            </button>
          ) : ending ? (
            <button
              type="button"
              className="primary"
              disabled={blocked}
              onClick={() => void save('end')}
            >
              추적 종료
            </button>
          ) : (
            <>
              {remaining > 0 && (
                <button
                  type="button"
                  className="plain"
                  disabled={blocked}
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
                  onClick={() => {
                    close();
                    prepare(handoff);
                  }}
                >
                  다음 지시 준비
                </button>
              )}
            </>
          )}
        </DialogActions>
      </Dialog>
    </>
  );
}
