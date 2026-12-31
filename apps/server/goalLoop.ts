import { checkText } from './checkStatus.ts';
import { runText as tr } from './responseLanguage.ts';
import { goalInstruction, type GoalReview, type GoalStep } from '../../packages/contracts/goal.ts';
import type { Role, RunSettings } from '../../packages/contracts/index.ts';
import { analysisOutput, cleanMessage } from './analysisPolicy.ts';
import { workerKey, type Assignment } from './teamPlan.ts';
import type { Development } from './development.ts';
import { sensitive } from './inventory-files.ts';
import { reject } from './projects.ts';

// The queue owns the transaction, deadline, permission check and durable counter.
// No handler is reachable through a prompt, an external-tool result or a comment.
export type GoalLoop = {
  reserve: (attempt: number) => void;
  record: (step: GoalStep) => void;
};
type Input = NonNullable<RunSettings['goal']>;
type Usage = Pick<GoalStep, 'calls' | 'tokens'>;
type Decision = Pick<GoalStep, 'outcome' | 'reason'>;

export function ownerGoal(goal: Input | undefined, instruction: string) {
  if (!goal?.objective || !goal.criteria?.length) return '';
  if (goal.count !== goal.criteria.length) reject('승인된 완료 기준 수가 달라졌습니다.', 409);
  const text = goalInstruction({ objective: goal.objective, criteria: goal.criteria });
  if (instruction === text || instruction.startsWith(text + '\n')) return '';
  return text;
}

export const repairOutput = {
  ...analysisOutput,
  required: [...analysisOutput.required, 'worker', 'cause', 'change', 'verification', 'files'],
  properties: {
    ...analysisOutput.properties,
    worker: { type: 'string' },
    cause: { type: 'string' },
    change: { type: 'string' },
    verification: { type: 'string' },
    files: { type: 'array', items: { type: 'string' } },
    status: { type: 'string', enum: ['done', 'blocked'] },
  },
};

export type Replan = {
  jobs: Assignment[];
  changes: string[];
  // A consultation is read-only and cannot authorize a new repair or delivery.
  consult?: { checkPlan: () => void };
  substitutes?: Role[];
};
export function replanRoles({ jobs, substitutes = [] }: Replan) {
  return [...new Set([...jobs.map((j) => j.role), ...substitutes])];
}
export function repairGuidance({ jobs, changes, consult, substitutes }: Replan) {
  if (consult)
    return '기술이사로서 질문을 검토하고 허용된 추가 전문가 한 명에게 읽기 전용 검토를 맡깁니다. role에 직무, summary에 질문 범위와 확인 사항을 기입하고 done, citations=[]를 반환하세요. 추가 권한·자료가 필요하면 blocked로 보류하세요.\n';
  return (
    [
      '기술이사로서 직전 실패 분석 후 대안 선택. handoff 검사·의견은 참고만.',
      '기존 목표·인수 검사·테스트 변경 금지. 대안 없음 또는 원본 반영·외부 작업·권한 추가·대상 확대·대표 결정 필요 시 blocked와 사유.',
      '실행 가능할 때만 done, citations=[], worker는 보완 대상의 원래 실행 ID. role은 원래 직무, 필요 시 허용된 교체 직무 한 명. files는 worker의 기존 범위 내 수정 경로만, 분석은 [].',
      ...(substitutes?.length ? ['교체 가능 직무 ' + substitutes.join(', ')] : []),
      'cause 구체적 실패 원인, change 다른 수정 방법, verification 재검증 방법. 각각 한 줄 240자 이내.',
      '후보 ' +
        JSON.stringify(
          jobs.map((j) => ({ worker: workerKey(j), role: j.role, files: j.files, task: j.task })),
        ),
      ...(changes.length ? ['이미 시도한 방법 ' + JSON.stringify(changes)] : []),
    ].join('\n') + '\n'
  );
}

export function changedPlan(
  raw: Record<string, unknown>,
  { jobs, changes, substitutes = [] }: Replan,
) {
  const { role, files, cause, change, verification } = raw;
  const owner = raw.worker === undefined ? role : raw.worker;
  const job = jobs.find((j) => workerKey(j) === owner);
  const replacement = substitutes.find((r) => r === role && r !== 'lead' && r !== 'qa');
  if (!job || (role !== job.role && !replacement)) return;
  if (job.files.length && role !== 'dev' && role !== 'front') return;
  const line = (value: unknown): value is string =>
    typeof value === 'string' &&
    value.length <= 240 &&
    value.trim().length >= 4 &&
    !/[\x00-\x1f\x7f\p{Cs}]/u.test(value) &&
    !sensitive(value) &&
    cleanMessage(value) === value.trim();
  if (
    !Array.isArray(files) ||
    !!files.length !== !!job.files.length ||
    new Set(files).size !== files.length ||
    files.some((f) => !job.files.includes(f)) ||
    !line(cause) ||
    !line(change) ||
    !line(verification)
  )
    return;
  const key = (s: string) =>
    s
      .normalize('NFKC')
      .replace(/[^\p{L}\p{N}]/gu, '')
      .toLowerCase();
  const action = key(change);
  if (
    action.length < 3 ||
    [cause, verification, ...jobs.map((j) => j.task), ...changes].some((x) => key(x) === action)
  )
    return;
  return {
    owner: workerKey(job),
    change: change.trim(),
    assignment: {
      ...job,
      ...(role !== job.role && { role: replacement!, worker: undefined }),
      files,
      after: [],
      task:
        tr('원인 · ', 'Cause · ') +
        cause.trim() +
        tr('\n보완 · ', '\nChange · ') +
        change.trim() +
        tr('\n재검증 · ', '\nVerification · ') +
        verification.trim(),
    },
  };
}

// Acceptance expressions carry author-chosen labels. Only consider the later,
// host-produced records and never accept an old suite as the candidate run.
function verifiedTests(criterion: string, dev?: Development) {
  if (
    !dev?.passed ||
    /(?:빌드|\b(?:build|all|every|full|each)\b|전체|모든|모두|전부|전수|빠짐없이|누락\s*없이|\d|%|\.(?:test|spec)\b|e2e|통합\s*테스트)/i.test(
      criterion,
    ) ||
    /\b(?:npm|pnpm|yarn|bun|jest|mypy|pyright|ruff|clippy|eslint|unittest)\b|\bcargo\s+(?!test\b)[a-z]+|node\s+--test/i.test(
      criterion,
    )
  )
    return false;
  const checks = dev.checks.slice(dev.tests.length);
  const has = (record: RegExp) => checks.some((c) => record.test(c));
  const vitest = has(/^통과 · 실제 Vitest · .* · 통과 [1-9]\d*건/);
  const node = has(/^통과 · 격리 테스트 .*통과 [1-9]\d*건/);
  const pytest = has(/^통과 · 실제 pytest · 통과 [1-9]\d*건/);
  const cargo = has(/^통과 · 실제 Cargo test · 통과 [1-9]\d*건/);
  const tsc = has(/^통과 · 실제 TypeScript .*tsc --noEmit/);
  const suite = vitest || node || pytest || cargo;
  const script =
    /\b(?:js|ts|javascript|typescript|front[- ]?end)\b|자바스크립트|타입스크립트|프[런론]트/i.test(
      criterion,
    );
  const types = /(?:타입|형식)\s*검사|type\s*check|\btsc\b/i.test(criterion);
  if (types && (!tsc || /\b(?:python|rust)\b|파이썬|러스트/i.test(criterion))) return false;
  if (script && /회귀|테스트|\btests?\b/i.test(criterion) && !vitest && !node) return false;
  if (script && /검사|check/i.test(criterion) && !tsc) return false;
  if (/검사/.test(criterion) && !suite && !tsc && !dev.integrationVerified) return false;
  if (/테스트|\btests?\b/i.test(criterion) && !suite) return false;
  if (/회귀|기존\s*테스트/.test(criterion) && (!suite || has(/^미검증 · 격리 테스트/)))
    return false;
  if (/pytest|\bpython\b|파이썬/i.test(criterion) && !pytest) return false;
  if (/cargo\s+test|\brust\b|러스트/i.test(criterion) && !cargo) return false;
  if (/vitest/i.test(criterion) && !vitest) return false;
  return true;
}

// SQL is checked as text only. The browser runner only proves its named
// synthetic scenario, never an external login or arbitrary UI behavior.
// Require an action tied to a target, not just a product name or a file.
function unsupportedObservation(criterion: string) {
  // Remove only the nominal action. A separate live requirement in this same
  // criterion still needs evidence (e.g. "실행 계획 검토 후 DB에 적용").
  const text = criterion
    .replace(/\s+/g, ' ')
    .replace(
      /(?:실행|적용|반영|롤백|성공|실패|완료|동작|확인|검증) *(?=(?:처리 )?(?:코드|로직|방법|순서|조건|계획|문구|메시지|표시 문안|예시|가이드|설명|전 |금지|없이|하지 *(?:않|말)))/g,
      '',
    )
    .replace(/\b(?:do not|never|don't) (?:execute|run|apply|rollback|roll back) /gi, '');
  if (
    /(?:\b(?:db|database|sql|sqlite|mysql|postgres(?:ql)?|migrations?)\b|데이터베이스|마이그레이션|쿼리)(?: *(?:스크립트|파일))?(?:에서|으로|에|을|를|이|가)? *(?:실환경|실제|직접)? *(?:실행|적용|반영|롤백|복구|\b(?:executed|applied|rolled back|ran)\b)/i.test(
      text,
    ) ||
    /\b(?:execute|run|apply|rollback|roll back) (?:the )?(?:sql|migrations?|database migration|db migration)\b/i.test(
      text,
    )
  )
    return tr(
      'SQL은 텍스트만 검사합니다. 실제 데이터베이스 실행 근거가 없습니다.',
      'SQL checks only cover the text. There is no evidence of database execution.',
    );

  const browser =
    /브라우저|크롬|엣지|\b(?:browser|chrome|edge|firefox|safari|webkit|playwright)\b/i.test(text);
  const external =
    /실계정|실서비스|(?:실제|외부|원격|운영) *(?:계정|서버|서비스|로그인|인증)|\b(?:real|external|live) (?:account|server|service|login)\b/i.test(
      text,
    );
  const login =
    /(?:로그인|인증)(?:을|이)? *(?:성공|완료|확인|검증|시도|한다|된다|[.!]?$)|\b(?:log in|sign in|(?:login|authentication) (?:works|succeeds?|passed))\b/i.test(
      text,
    );
  if ((external || browser) && login)
    return tr(
      '합성 시나리오 결과만으로 실제 로그인·인증을 확인할 수 없습니다.',
      'Synthetic scenarios cannot verify real sign-in or authentication.',
    );
  if (
    browser &&
    /(?:동작|작동|재현|화면|접속|클릭|출력|표시|렌더링)(?:을|를|이)? *(?:성공|확인|검증|완료|통과|한다|된다)|\b(?:renders|works|loads) (?:in|on)\b/i.test(
      text,
    )
  )
    return tr(
      '지정된 브라우저 QA 외의 화면 동작에는 별도 실행 근거가 필요합니다.',
      'UI behavior beyond the specified browser QA needs separate evidence.',
    );
}

// Re-run QA against the entire latest candidate. Never let a cited source line
// substitute for an observation that this run could not have made.
export function verifiedScope(
  review: GoalReview,
  criteria: string[] | undefined,
  dev?: Development,
) {
  for (const [i, item] of review.checks.entries()) {
    const original = criteria?.[i];
    if (!original) continue;
    const marker = '(@contract-v1)';
    if (original.includes(marker) && dev?.integrationVerified !== true) {
      review.checks[i] = {
        verdict: 'unknown',
        reason: tr(
          '연결 검사 근거 없음 · 양쪽 동작을 함께 확인한 기록이 필요합니다.',
          'Missing integration evidence. Both sides must be checked together.',
        ),
      };
      continue;
    }
    // The version number is metadata. Strip only the exact marker so counts,
    // external actions and tool-specific requirements still require evidence.
    const needsBrowser =
      /(브라우저\s*(?:QA|검사|테스트|자동 검증)|browser\s*(?:QA|checks?|tests?)|\(@browser-v1\))/i.test(
        original,
      );
    if (needsBrowser && (!dev?.passed || dev.browserVerified !== true)) {
      review.checks[i] = {
        verdict: 'unknown',
        reason: tr(
          '현재 변경에 대한 브라우저 검증 근거가 없습니다.',
          'No browser verification was recorded for these changes.',
        ),
      };
      continue;
    }
    const criterion = original
      .replaceAll(marker, '')
      .replace(
        /브라우저\s*(?:QA|검사|테스트|자동 검증)|browser\s*(?:QA|checks?|tests?)|\(@browser-v1\)/gi,
        '',
      );
    // A successful fixture verifies only the declared run. It is not a
    // generic proof of any surrounding business requirement.
    if (
      needsBrowser &&
      !/^(?:통과|성공|검증|확인|실행|pass(?:ed)?|success)?[.!]?$/i.test(criterion.trim())
    ) {
      review.checks[i] = {
        verdict: 'unknown',
        reason: tr(
          '브라우저 QA 범위 밖의 추가 조건은 별도 근거가 필요합니다.',
          'Conditions outside browser QA require separate evidence.',
        ),
      };
      continue;
    }
    const unsupported = unsupportedObservation(criterion);
    if (unsupported) {
      review.checks[i] = { verdict: 'unknown', reason: unsupported };
      continue;
    }
    const measured = dev?.timings.get(original);
    if (measured) {
      if (measured.verdict !== 'verified' || item.verdict === 'verified')
        review.checks[i] = { ...item, verdict: measured.verdict, reason: measured.reason };
      continue;
    }
    let reason = '';
    if (
      /(?:GitHub\s*Actions|(?:^|\W)CI\b|배포|운영\s*(?:서버|환경)|원격\s*(?:검사|푸시)|실제\s*청구|GitHub.{0,24}(?:pass|success|green|통과|성공)|(?:pass|success|green|통과|성공).{0,24}GitHub|\b(?:deploy(?:ment|ed)?|production|billing)\b)/i.test(
        criterion,
      )
    )
      reason = tr(
        '외부 환경에서 실제로 확인한 기록이 없습니다.',
        'No verification was recorded in the external environment.',
      );
    else if (
      /(?:응답\s*(?:시간|속도)|처리\s*시간|실행\s*시간|지연\s*시간|속도|성능|처리량|latency|throughput|faster|performance|response time|\bp(?:50|90|95|99)\b|\d\s*(?:ms\b|milliseconds?|seconds?|밀리초|초\s*(?:이내|이하|미만|단축|이상)|%\s*(?:증가|향상|단축|개선|감소)))/i.test(
        criterion,
      )
    )
      reason = tr(
        '같은 조건의 성능 측정 근거가 없습니다.',
        'No performance measurements were recorded under comparable conditions.',
      );
    else if (
      /(?:테스트|검사|회귀|빌드|\b(?:tests?|vitest|tsc|type\s*check|mypy|pyright|cargo\s+check)\b).*(?:통과|성공|실행|검증|pass|succeed|green|success)|(?:실행|통과|성공|run|pass|green).*(?:테스트|검사|빌드|\b(?:tests?|vitest|tsc|type\s*check)\b)|\b(?:build|pytest|cargo\s+test)\b/i.test(
        criterion,
      ) &&
      !verifiedTests(criterion, dev)
    ) {
      reason = tr(
        '요청한 범위의 실행 기록을 확인하지 못했습니다.',
        'No run covered the requested scope.',
      );
    }
    if (reason) review.checks[i] = { verdict: 'unknown', reason };
  }
}

export function automaticGoal(
  settings: RunSettings,
  loop: GoalLoop | undefined,
  usage: () => Usage,
) {
  const { goal, live } = settings;
  if (!goal?.automatic) return;
  const remaining = goal.remaining;
  if (
    settings.manualGoal ||
    !loop ||
    !live?.auto ||
    !goal.objective ||
    !goal.criteria?.length ||
    goal.count !== goal.criteria.length ||
    remaining === undefined ||
    !Number.isSafeInteger(remaining) ||
    remaining < 0 ||
    remaining > 5
  )
    return reject('자동 보완 승인과 실행 한도를 확인해 주세요.', 409);

  let misses: number[] | undefined;
  let failures: string[] | undefined;
  let conclusion = '';
  const decide = (
    attempt: number,
    review: GoalReview | undefined,
    passed: boolean,
    dev?: Development,
  ): Decision => {
    if (review?.checks.some((c) => c.verdict === 'unknown'))
      return {
        outcome: 'unknown',
        reason: tr(
          '확인할 수 없는 기준이 있어 대표의 검토가 필요합니다.',
          'Some criteria could not be verified. Owner review is required.',
        ),
      };
    let reason = '';
    if (review) {
      const missing = review.checks.flatMap((c, i) => (c.verdict === 'missing' ? [i + 1] : []));
      if (!missing.length)
        return passed
          ? {
              outcome: 'verified',
              reason: tr(
                '독립 QA가 모든 완료 기준을 확인했습니다. 최종 판단은 대표에게 맡깁니다.',
                'Independent QA verified all acceptance criteria. The final decision rests with the owner.',
              ),
            }
          : {
              outcome: 'decision',
              reason: tr(
                '기준별 판정과 QA 의견이 달라 검토가 필요합니다.',
                'Criterion results and QA disagree. Review is required.',
              ),
            };
      const previous = misses;
      if (
        previous &&
        (missing.length >= previous.length || missing.some((i) => !previous.includes(i)))
      )
        return {
          outcome: 'decision',
          reason: tr(
            '미달한 기준이 줄지 않았거나 이미 확인한 기준에 문제가 생겼습니다.',
            'The number of unmet criteria did not decrease or a previously verified criterion failed.',
          ),
        };
      misses = missing;
      reason =
        tr('완료 기준 ', 'Unmet acceptance criteria · ') + missing.join(', ') + tr(' 미달', '');
    } else {
      const failed = dev?.checks.filter((c) => c.startsWith('실패')) ?? [];
      if (
        misses ||
        !failed.length ||
        failed.some((c) => /미실행|비교 불가|끝내지 못|임시 폴더|검사가 중단|사라졌/.test(c))
      )
        return {
          outcome: 'decision',
          reason: tr(
            '검사 실패 원인과 실행 범위를 대표가 확인해야 합니다.',
            'The owner must check the reason for failure and the scope of the checks.',
          ),
        };
      const previous = failures;
      if (
        previous &&
        (failed.length >= previous.length || failed.some((c) => !previous.includes(c)))
      )
        return {
          outcome: 'decision',
          reason: tr(
            '동일한 검사 실패 또는 새 오류가 발생해 보완을 중단했습니다.',
            'Rework stopped because a failure recurred or a new error appeared.',
          ),
        };
      failures = failed;
      reason = checkText(failed[0]);
    }
    if (attempt >= remaining || live.turns - usage().calls < 3)
      return {
        outcome: 'limit',
        reason:
          reason +
          tr(
            ' · 보완 횟수 또는 재계획·수정·독립 QA 호출 한도가 부족합니다.',
            ' · Not enough attempts or calls left for replanning, changes and independent QA.',
          ),
      };
    return { outcome: 'missing', reason };
  };
  return {
    decide,
    get conclusion() {
      return conclusion;
    },
    reserve: loop.reserve,
    record(
      attempt: number,
      node: string,
      decision: Decision,
      review?: GoalReview,
      dev?: Development,
      plan?: string,
    ) {
      if (!['missing', 'repair'].includes(decision.outcome))
        conclusion =
          decision.reason + tr(' (자동 보완 ', ' (Automatic retries · ') + attempt + tr('회)', ')');
      loop.record({
        ...usage(),
        attempt,
        node,
        ...decision,
        ...(plan && { plan }),
        ...(review && { review }),
        ...(dev && {
          checks: [...dev.checks],
          files: dev.changedFiles,
          ...(dev.passed && dev.commit && { commit: dev.commit }),
        }),
      });
    },
  };
}
export type AutomaticGoal = NonNullable<ReturnType<typeof automaticGoal>>;
