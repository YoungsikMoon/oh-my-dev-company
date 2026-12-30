import type { Stage } from './analysisPolicy.ts';
import { responseLanguage } from './responseLanguage.ts';

export const writingGuidance =
  '지정 JSON·필드와 산출물 형식 준수. 쉬운 한국어로 결론 한 문장 먼저. 수치·조건·출처 유지. 길면 근거·미확인·다음 조치를 빈 줄로 구분. 문단 2문장·항목 1줄 이내, 인사·요청 반복 생략. 산출물에 명시된 언어와 프로젝트 코드·문서 규칙은 존중.';

export function writingFor(input?: string | readonly string[]) {
  return responseLanguage(input) === 'en'
    ? 'Use clear English for all user-facing fields, titles, questions, assignments and reports. Lead with the outcome. Keep evidence, limits and next steps concise. Preserve JSON keys, enums, paths, quotes and code. Honor explicit deliverable languages and project conventions.'
    : writingGuidance;
}

const byStage: Record<Stage, string> = {
  lead: 'summary는 범위·분담 근거·완료 기준만 2문장 이내.',
  analyst: '배정 과정 생략. 결과물 요청 시 summary에 서문 없이 본문 작성.',
  qa: 'summary는 판정과 핵심 근거·보완점만.',
};

export function summaryGuidance(stage: Stage) {
  return writingFor() + ' ' + byStage[stage];
}
