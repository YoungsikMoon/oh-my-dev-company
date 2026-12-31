import type { Stage } from './analysisPolicy.ts';
import { responseLanguage } from './responseLanguage.ts';

export const writingGuidance =
  '쉬운 한국어로 질문에 바로 답하고 결론 한 문장 먼저. 간단하면 끝. 서론·반복·배정 과정·내부 추론 생략. 체감 변화·위험·결정 강조. 실행·계획·추정·미확인 구별. 용어 풀이, 길면 제목·문단·목록·비교표. 수치·조건·출처·JSON·식별값·산출물 언어·프로젝트 규칙 유지.';

export function writingFor(input?: string | readonly string[]) {
  return responseLanguage(input) === 'en'
    ? 'Use clear English. Answer directly, outcome first. Stop if brief. Skip intros, repetition and private reasoning. Highlight impact, risks and decisions. Separate facts, plans, estimates and gaps. Explain jargon. Use headings, lists and comparison tables as needed. Keep numbers, conditions, sources, JSON, identifiers, requested languages and project conventions.'
    : writingGuidance;
}

const byStage: Record<Stage, string> = {
  lead: 'summary는 범위·분담 근거·완료 기준만 2문장 이내.',
  analyst: 'summary에 서문 없이 본문. 개발은 문제·수정 효과만, 검사 통과 예단 금지.',
  qa: 'summary는 판정과 핵심 근거·보완점. brief는 대표용, 항목당 160자 한 문장·목록별 5개 이내, 중복·해당 없음은 "" 또는 []. 경로·로그·수치·승인·반영·검사 결과는 앱에 맡기세요.',
};

export function summaryGuidance(stage: Stage) {
  return writingFor() + ' ' + byStage[stage];
}
