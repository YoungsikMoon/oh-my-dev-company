import type { Stage } from './analysisPolicy.ts';

export const writingGuidance =
  '지정 JSON·필드와 산출물 형식 준수. 쉬운 한국어로 결론 한 문장 먼저. 수치·조건·출처 유지. 길면 근거·미확인·다음 조치를 빈 줄로 구분. 문단 2문장·항목 1줄 이내, 인사·요청 반복 생략.';

const byStage: Record<Stage, string> = {
  lead: 'summary는 범위·분담 근거·완료 기준만 2문장 이내.',
  analyst: '배정 과정 생략. 결과물 요청 시 summary에 서문 없이 본문 작성.',
  qa: 'summary는 판정과 핵심 근거·보완점만.',
};

export function summaryGuidance(stage: Stage) {
  return writingGuidance + ' ' + byStage[stage];
}
