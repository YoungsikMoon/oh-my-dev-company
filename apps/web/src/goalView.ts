import { t as tr } from './i18n.ts';
import {
  goalInstruction,
  goalRemaining,
  type Goal,
  type GoalInput,
  type GoalReview,
} from '../../../packages/contracts/goal.ts';

export function draftGoal(
  title: string,
  lines: string,
  budget: number,
  automatic: boolean,
): { input?: GoalInput; issue: string } {
  const objective = title.trim();
  const criteria = lines
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const issue =
    criteria.length > 6
      ? tr('workflow.addUpTo6Criteria')
      : criteria.some((line) => line.length > 180)
        ? tr('workflow.aLineExceeds180CharactersSplitTheCriterion')
        : new Set(criteria).size !== criteria.length
          ? tr('workflow.duplicateCriterion')
          : '';
  return !issue &&
    objective &&
    objective.length <= 240 &&
    criteria.length &&
    Number.isInteger(budget) &&
    budget >= 1 &&
    budget <= 5
    ? { issue, input: { objective, criteria, budget, ...(automatic && { automatic: true }) } }
    : { issue };
}

export function goalChanged(goal: Goal, next: GoalInput) {
  return (
    goal.objective !== next.objective ||
    goal.criteria.length !== next.criteria.length ||
    goal.criteria.some((line, i) => line !== next.criteria[i])
  );
}

// A later directive spends one round itself. It may request automatic repair only
// if another round is still available and the full owner-reviewed goal is intact.
export function goalFollow(
  goal: Goal | undefined,
  round: number,
  instruction: string,
  team: boolean,
) {
  const remaining = goal ? goalRemaining(goal, round) : 0;
  const blocked = !!goal && (goal.state === 'paused' || !remaining);
  const prefix = goal && goalInstruction(goal);
  const checksGoal =
    !!prefix && (instruction.trim() === prefix || instruction.trim().startsWith(prefix + '\n'));
  return {
    remaining,
    blocked,
    checksGoal,
    allowAuto: !!goal?.automatic && team && checksGoal && !blocked && remaining > 1,
  };
}

export function reviewOf(goal: Pick<Goal, 'id' | 'criteria'> | undefined, assessment?: GoalReview) {
  return goal && assessment?.id === goal.id && assessment.checks.length === goal.criteria.length
    ? assessment
    : undefined;
}
