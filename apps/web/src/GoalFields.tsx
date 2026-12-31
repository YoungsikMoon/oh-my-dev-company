import { counter, t as tr } from './i18n.ts';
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
        {tr('workflow.goal')}
        <input
          value={value.objective}
          maxLength={240}
          required
          onChange={(e) => change({ objective: e.target.value })}
        />
      </label>
      <label>
        {tr('chat.acceptanceCriteria')}
        <textarea
          value={value.criteria}
          rows={3}
          maxLength={maxCriteria}
          required
          aria-invalid={!!issue}
          aria-describedby={id}
          placeholder={tr('workflow.keepTheSearchTextWhenReturningToThe')}
          onChange={(e) => change({ criteria: e.target.value })}
        />
      </label>
      <small id={id} role={issue ? 'alert' : undefined}>
        {issue || tr('workflow.upTo6LinesOneCriterionPerLine')}
      </small>
      <label className="goal-budget">
        {tr('workflow.additionalRunLimit')}
        <select value={value.budget} onChange={(e) => change({ budget: Number(e.target.value) })}>
          {[1, 2, 3, 4, 5].map((n) => (
            <option key={n} value={n} disabled={n < minBudget}>
              {n}
              {counter('times')}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

// Keep one-time consent out of persisted drafts and discard it if the reviewed
// request, project permissions or source preview change while this dialog is open.
export function useGoalConsent(signature: string | undefined, repair?: boolean) {
  const [approved, setApproved] = useState<string>();
  // An explicit opt-out survives edits to an ADE draft. Manual approvals
  // remain bound to the original request, as before.
  const [declined, setDeclined] = useState(false);
  useLayoutEffect(() => setApproved(undefined), [signature, repair]);
  if (repair !== undefined)
    return {
      checked: !!signature && repair && !declined,
      change: (value: boolean) => setDeclined(!value),
    };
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
        {tr('workflow.allowAutomaticRevisionsForThisRun')}
      </label>
      <small id={id}>
        {tr('workflow.ifCriteriaArentMetAllowUpTo')} {repairs}
        {tr('workflow.revisionsWithoutFurtherInstructionsTotalCodexCallsIncluding')} {turns}
        {tr('workflow.within30MinutesUsageAppliesApplyingChangesRequires')}
      </small>
    </div>
  );
}
