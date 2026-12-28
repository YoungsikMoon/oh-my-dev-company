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
      ? '완료 기준은 6개까지 적을 수 있습니다.'
      : criteria.some((line) => line.length > 180)
        ? '한 줄이 180자를 넘었습니다. 기준을 나눠 주세요.'
        : new Set(criteria).size !== criteria.length
          ? '같은 완료 기준이 두 번 입력됐습니다.'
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
