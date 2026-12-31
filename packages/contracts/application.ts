// A task can narrow the standing grant. This extra stop never grants permission.
export function needsManualApplication(...directions: (string | undefined)[]) {
  return directions.some(
    (text) =>
      text &&
      /자동\s*(?:반영|적용)\s*(?:금지|보류|제외|하지|안\s*함)|(?:원본|로컬)\s*(?:에는|에|은|을|의|는)?\s*(?:자동\s*)?(?:반영|적용|변경|수정|건드리|손대|덮어쓰|병합).{0,22}(?:금지|제외|보류|하지|승인|말|마세요|마\b|없이|안\s*함)|원본.{0,12}(?:그대로|유지|건드리지|손대지)|(?:직접|별도|대표|내가|제가)\s*승인|(?:격리|작업본|사본).{0,8}(?:에서만|까지만)|(?:do not|don't|never|without|no)\s+(?:auto[- ]?)?(?:apply|merge|modify|touch|change)|(?:leave|keep) .{0,18}(?:unchanged|untouched)|(?:manual|owner|my) approval|(?:work(?:space|tree)|isolated copy) only/i.test(
        text.normalize('NFKC'),
      ),
  );
}
