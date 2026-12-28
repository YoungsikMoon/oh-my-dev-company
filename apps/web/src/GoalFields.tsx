import { useId, useLayoutEffect, useState } from 'react';
import './taskGoal.css';

export type GoalValues = { objective: string; criteria: string; budget: number };

export function GoalFields({
  value,
  change,
  issue,
  minBudget = 1,
  maxCriteria,
}: {
  value: GoalValues;
  change: (patch: Partial<GoalValues>) => void;
  issue: string;
  minBudget?: number;
  maxCriteria?: number;
}) {
  const id = useId();
  return (
    <>
      <label>
        목표
        <input
          value={value.objective}
          maxLength={240}
          required
          onChange={(e) => change({ objective: e.target.value })}
        />
      </label>
      <label>
        완료 기준
        <textarea
          value={value.criteria}
          rows={3}
          maxLength={maxCriteria}
          required
          aria-invalid={!!issue}
          aria-describedby={id}
          placeholder={
            '예시\n목록으로 돌아오면 검색어가 유지된다.\n새로고침 후에도 같은 페이지가 열린다.'
          }
          onChange={(e) => change({ criteria: e.target.value })}
        />
      </label>
      <small id={id} role={issue ? 'alert' : undefined}>
        {issue || '한 줄에 한 가지씩 최대 6개 · 각 180자 이내'}
      </small>
      <label className="goal-budget">
        추가 실행 한도
        <select value={value.budget} onChange={(e) => change({ budget: Number(e.target.value) })}>
          {[1, 2, 3, 4, 5].map((n) => (
            <option key={n} value={n} disabled={n < minBudget}>
              {n}회
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

// Keep one-time consent out of persisted drafts and discard it if the reviewed
// request, project permissions or source preview change while this dialog is open.
export function useGoalConsent(signature: string | undefined) {
  const [approved, setApproved] = useState<string>();
  useLayoutEffect(() => setApproved(undefined), [signature]);
  return {
    checked: !!signature && approved === signature,
    change: (value: boolean) => setApproved(value ? signature : undefined),
  };
}

export function GoalConsent({
  checked,
  change,
  repairs,
  turns,
}: {
  checked: boolean;
  change: (checked: boolean) => void;
  repairs: number;
  turns: number;
}) {
  const id = useId();
  return (
    <div className="goal-consent">
      <label className="goal-toggle">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => change(e.target.checked)}
          aria-describedby={id}
        />
        이번 실행에서 자동 보완 허용
      </label>
      <small id={id}>
        기준이 미달하면 추가 지시 없이 최대 {repairs}회 보완합니다. 최초 작업과 보완을 합쳐 Codex
        최대 {turns}회 · 30분 이내입니다. 계정 사용량이 발생하며 원본 반영은 별도 승인합니다.
      </small>
    </div>
  );
}
