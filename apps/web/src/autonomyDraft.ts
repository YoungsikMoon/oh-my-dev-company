import type { AutonomyPolicy } from '../../../packages/contracts/ai.ts';

const manual: AutonomyPolicy = {
  enabled: false,
  inherit: false,
  discover: false,
  share: false,
  parallel: false,
  repair: false,
  review: false,
  commit: false,
  apply: false,
};

// A disabled profile may still have individual flags left from a global revocation.
// Do not turn those permissions back on when the project opts in again.
export function autonomyDraft(saved?: AutonomyPolicy) {
  return saved?.enabled ? saved : { ...manual, inherit: saved?.inherit === true };
}

// A recommendation changes only the draft. Inheritance and applying to the
// original repository always require their own choice.
export function recommendAutonomy(current: AutonomyPolicy, limit?: AutonomyPolicy) {
  return {
    ...current,
    enabled: true,
    discover: limit?.discover ?? true,
    share: limit?.share ?? true,
    parallel: limit?.parallel ?? true,
    repair: limit?.repair ?? true,
    review: limit?.review ?? true,
    commit: limit?.commit ?? true,
  };
}

export function editAutonomy(
  current: AutonomyPolicy,
  key: keyof AutonomyPolicy,
  checked: boolean,
  project: boolean,
): AutonomyPolicy {
  if (key === 'enabled' && !checked) return { ...manual, inherit: project && current.inherit };
  const next = { ...current, [key]: checked };
  if (!next.share || !next.review || !next.commit) next.apply = false;
  // On a project this identifies the inherited folder for revocation.
  if (!project && (!next.discover || !next.share)) next.inherit = false;
  return next;
}
