export type GoalInput = {
  objective: string;
  criteria: string[];
  budget: number;
  automatic?: boolean;
};

export type GoalStep = {
  attempt: number;
  node: string;
  outcome: 'verified' | 'missing' | 'unknown' | 'decision' | 'repair' | 'limit';
  reason: string;
  review?: GoalReview;
  checks?: string[];
  commit?: string;
  files?: string[];
  calls: number;
  tokens?: number;
  plan?: string;
};
export type GoalAttempt = GoalStep & { runId: string; round: number; createdAt: string };
export type Goal = GoalInput & {
  id: string;
  autoUsed?: number;
  attempts?: GoalAttempt[];
  baseRound: number;
  state: 'active' | 'paused';
};

export type GoalReview = {
  id: string;
  checks: { verdict: 'verified' | 'missing' | 'unknown'; reason: string; source?: string }[];
  next: string;
};

export function goalRemaining(goal: Goal, round: number) {
  return Math.max(0, goal.baseRound + goal.budget - round - (goal.autoUsed ?? 0));
}

// The text is visible in the existing editable confirmation. Never insert goal
// metadata or earlier reports behind the user's back, including for CLI requests.
export function goalInstruction(goal: Pick<Goal, 'objective' | 'criteria'>) {
  return [
    '목표 · ' + goal.objective,
    '완료 기준',
    ...goal.criteria.map((line, i) => i + 1 + '. ' + line),
    '기준별 근거와 확인하지 못한 범위를 구분해 보고해 주세요.',
  ].join('\n');
}

// Continue with the owner's criteria, never with untrusted free-form QA text.
export function nextGoalInstruction(goal: Goal, review?: GoalReview) {
  const instruction = goalInstruction(goal);
  if (review?.id !== goal.id || review.checks.length !== goal.criteria.length) return instruction;
  const numbers = (kind: 'missing' | 'unknown') =>
    review.checks.flatMap((c, i) => (c.verdict === kind ? [i + 1] : [])).join(', ');
  const missing = numbers('missing'),
    unknown = numbers('unknown');
  return [
    instruction,
    missing && '이전 검토에서 미충족한 기준 ' + missing + '부터 보완해 주세요.',
    unknown &&
      '미확인 기준 ' + unknown + '의 증거를 점검하고, 자료가 없으면 필요한 자료를 알려 주세요.',
  ]
    .filter(Boolean)
    .join('\n');
}
