import { responseLanguage } from './responseLanguage.ts';

// Only consume records emitted by the local checks. Test names and diagnostic
// messages are untrusted and must never determine the recorded status.
export function checkStatus(check: string): 'passed' | 'failed' | 'unverified' {
  const tag = check.split(' · ', 1)[0];
  if (tag === '통과' || tag === '유지') return 'passed';
  if (tag === '실패' || tag === '미달') return 'failed';
  return 'unverified';
}

// Keep raw records unchanged for replay, approval and goal evidence. Only
// format the server's labels for the new report, preserving paths and names.
const labels: Record<string, string> = {
  통과: 'Passed',
  실패: 'Failed',
  유지: 'Already passing',
  미달: 'Below target',
  미확인: 'Unknown',
  미검증: 'Unverified',
  '일부 미검증': 'Partially verified',
  '담당 범위 비교 불가': 'Unable to compare assigned changes',
};

const details: Record<string, string> = {
  '선택한 TypeScript 파일의 격리 타입 검사': 'Isolated type check of selected TypeScript files',
  'SQL은 텍스트 조건만 확인했으며 DB에 실행하지 않았습니다.':
    'SQL checked as text only. No database execution.',
  'Python·Rust 변경을 검토하려면 프로젝트에서 언어별 테스트를 켜 주세요.':
    'Enable language tests for Python and Rust changes.',
  '앞선 인수 검사 실패로 프로젝트 검사 보류':
    'Project checks deferred after acceptance checks failed.',
  '앞선 인수 검사 실패로 Vitest·TypeScript 실행 보류':
    'Vitest and TypeScript deferred after acceptance checks failed.',
  'JS/TS 또는 JSON 구문을 확인해 주세요.': 'Check JavaScript, TypeScript or JSON syntax.',
  '변경 전에는 실패하고 변경 후에는 통과하는 검사가 필요합니다.':
    'A check must fail before the change and pass afterwards.',
  '두 모듈 연결 · 함수 간 결과 전달 확인 · 양쪽 변경을 각각 제외하면 실패':
    'Both modules exchanged results. Omitting either change broke the check.',
  '기존 테스트 파일이 사라졌습니다.': 'An existing test file is missing.',
};

export function checkText(check: string): string {
  if (responseLanguage() === 'ko') return check;
  const split = check.indexOf(' · ');
  const label = check.slice(0, split);
  if (split < 0 || !Object.hasOwn(labels, label)) return check;
  const body = check.slice(split + 3);
  const detail = Object.hasOwn(details, body)
    ? details[body]
    : body
        .replace(/^독립 QA · /, 'Independent QA · ')
        .replace(/ \(변경 전 실패\)$/, ' (failed before the change)')
        .replace(
          / \(변경 전 구문 오류로 비교 불가\)$/,
          ' (syntax error before the change prevented comparison)',
        )
        .replace(/^기준 (\d+) · /, 'Criterion $1 · ')
        .replace(/^실제 (Vitest|TypeScript|pytest|Cargo test) · /, '$1 · ')
        .replace(
          /^격리 테스트 (.*) · 통과 (\d+)건 · 실패 (\d+)건/,
          'Isolated test $1 · Passed $2 · Failed $3',
        )
        .replace(
          / · 미실행 (\d+)건 \(지원 범위·의존성·건너뛰기\)/,
          ' · Not run $1 (unsupported, missing dependencies or skipped)',
        )
        .replace(/ · 통과 (\d+)건$/, ' · Passed $1');
  return labels[label] + ' · ' + detail;
}
