import type { Stage } from './analysisPolicy.ts';

export const writingGuidance =
  '지정 JSON·필드와 요청한 산출물 형식을 지키세요. 쉬운 한국어로 결론 한 문장부터 짧게 쓰고 수치·조건·출처를 남기세요. 길면 근거·미확인·다음 조치를 빈 줄로 나누세요. 문단당 두 문장, 항목당 한 줄 이내로 쓰고 인사·요청 반복은 생략하세요.';

const byStage: Record<Stage, string> = {
  lead: '배정 summary는 범위와 분담 근거, 완료 기준을 두 문장 이내로 쓰고 담당자 목록은 반복하지 마세요.',
  analyst:
    '결과물 자체를 요청받으면 summary에 서문 없이 본문을 작성하세요. 배정 과정은 생략하세요.',
  qa: '검토 요약은 판정과 핵심 근거, 필요한 보완점만 쓰고 담당자 설명을 반복하지 마세요.',
};

export function summaryGuidance(stage: Stage) {
  return writingGuidance + ' ' + byStage[stage];
}
