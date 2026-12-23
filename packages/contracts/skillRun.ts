import type { AiGlobalSettings, AiSettingsData, CatalogItem } from './ai.ts';
import { skillKey } from './skillAvailability.ts';
import { skillRequirement } from './skillRequirements.ts';
export { canRunSkill } from './skillAvailability.ts';

export const skillFormats = ['docx', 'xlsx', 'pptx', 'html', 'md'] as const;
export type SkillFormat = (typeof skillFormats)[number];
type Mode = 'research' | 'document' | 'media' | 'agents' | 'assist' | 'general';
interface SkillPlan {
  mode: Mode;
  title: string;
  description: string;
  example: string;
  web: boolean;
  format: SkillFormat;
}

export function skillPlan(item: CatalogItem): SkillPlan {
  const name = skillKey(item);
  const need = skillRequirement(item, name);
  const base = { web: false, format: 'md' as const };
  switch (need) {
    case 'documents': {
      const table =
        /tracker|dashboard|financial|budget|forecast|calendar|pipeline|spreadsheet|xlsx/.test(
          name,
        ) || /^Create a spreadsheet\b/i.test(item.description);
      const deck =
        /slides|presentation|powerpoint|pptx/.test(name) ||
        /^Create a presentation\b/i.test(item.description);
      return {
        ...base,
        mode: 'document',
        title: '문서 만들기',
        description:
          '지침에 맞게 초안을 만들고 편집한 뒤 파일로 저장합니다. 기존 파일의 서식이나 원본 템플릿을 그대로 가져오지는 않습니다.',
        example: table
          ? '붙여 넣은 자료를 항목별로 정리하고 합계를 표에 넣어 주세요.'
          : deck
            ? '핵심 결론, 근거와 다음 조치를 슬라이드 5장으로 구성해 주세요. 장마다 제목과 핵심 문장 3개를 적어 주세요.'
            : '핵심 결론, 근거, 다음 조치를 담은 보고서를 작성해 주세요.',
        format: table ? 'xlsx' : deck ? 'pptx' : name === 'pdf' ? 'html' : 'docx',
      };
    }
    case 'web':
      return {
        ...base,
        mode: 'research',
        web: true,
        title: '웹으로 조사',
        description:
          'Codex 웹 검색으로 공개 자료를 조사합니다. 전용 데이터베이스와 유료 서비스의 정보는 별도 접근이 필요합니다.',
        example:
          name === 'openai-docs'
            ? 'OpenAI 공식 문서에서 Codex의 스킬 관리 방법을 찾아 출처와 함께 요약해 주세요.'
            : '최근 공개 자료를 비교하고 근거가 되는 출처와 날짜를 정리해 주세요.',
      };
    case 'agents':
      return {
        ...base,
        mode: 'agents',
        title: '여러 관점으로 검토',
        description:
          '독립된 두 세션이 제안을 만들고 세 번째 세션이 비교해 종합합니다. 다른 앱의 에이전트나 장기 자동화는 실행하지 않습니다.',
        example: '구현안과 위험 요소를 각각 검토한 후 우선순위와 인수 조건을 정리해 주세요.',
      };
    case 'video':
      return {
        ...base,
        mode: 'media',
        title: '영상 장면 분석',
        description:
          '선택한 영상의 정지 화면이나 입력한 자막을 분석합니다. 음성 인식과 영상 편집은 지원하지 않습니다.',
        example: '선택한 장면 순서대로 화면 변화와 문제가 보이는 구간을 정리해 주세요.',
      };
    case 'figma':
      return {
        ...base,
        mode: 'assist',
        title: '디자인 자료로 작업',
        description:
          '화면 이미지나 연결된 조회 결과로 구현안과 코드를 작성합니다. Figma 원본을 조작하지 않습니다.',
        example: '첨부한 화면을 바탕으로 레이아웃과 컴포넌트를 분석하고 구현 예시를 작성해 주세요.',
      };
    case 'git':
      return {
        ...base,
        mode: 'assist',
        title: 'Git 변경 검토',
        description:
          '승인한 프로젝트의 Git 요약이나 직접 제공한 변경 내역을 검토합니다. 푸시와 PR 등록은 하지 않습니다.',
        example: '변경 범위를 확인해 PR 제목과 본문, 회귀 검사 목록을 작성해 주세요.',
      };
    case 'browser':
      return {
        ...base,
        mode: 'assist',
        title: '화면 검토',
        description:
          '캡처한 화면과 재현 단계를 함께 검토합니다. 브라우저를 직접 조작하지 않습니다.',
        example: '데스크톱과 모바일 화면에서 불편한 점과 재현 절차를 정리해 주세요.',
      };
    case 'media':
    case 'pets':
      return {
        ...base,
        mode: 'assist',
        title: '이미지·기획 검토',
        description:
          '이미지나 영상에서 선택한 장면을 검토하고 제작 지침을 작성합니다. 미디어 생성이나 펫 변경은 별도 도구가 필요합니다.',
        example: '참고 이미지의 구도, 조명, 색감을 검토하고 제작 요청문을 작성해 주세요.',
      };
    case 'setup':
    case 'shell':
    case 'validation':
    case 'tests':
      return {
        ...base,
        mode: 'assist',
        title: '코드·로그 검토',
        description:
          '입력한 코드나 로그를 분석하고 격리된 JavaScript 계산을 직접 실행해 볼 수 있습니다. 시스템 명령과 설치 프로그램은 실행하지 않습니다.',
        example: '로그에서 실패 원인을 확인하고 검증 절차와 수정안을 제시해 주세요.',
      };
    case 'service':
    case 'mcp':
    case 'lookup':
      return {
        ...base,
        mode: 'assist',
        title: '자료로 초안 작성',
        description:
          '직접 넣은 자료나 승인된 MCP 조회 결과를 활용합니다. 계정 변경과 외부 발송은 하지 않습니다.',
        example: '자료를 요약하고 다음 조치와 필요한 답변 초안을 작성해 주세요.',
      };
    default:
      return {
        ...base,
        mode: 'general',
        title: '지침으로 작업',
        description: '선택한 스킬과 이번에 직접 공유한 자료로 작업합니다.',
        example: '자료를 검토하고 중요한 내용과 후속 조치를 정리해 주세요.',
      };
  }
}

// Only existing, verified, per-employee read grants can be reused. Never take a
// URL, query or credential from the model or a skill.
export function skillLookups(data: AiGlobalSettings | AiSettingsData) {
  if (!('project' in data) || !data.project.enabled) return [];
  return (data.inventory?.items ?? []).flatMap((item) => {
    if (
      item.kind !== 'mcp' ||
      !item.managed ||
      !item.endpoint ||
      !item.verified ||
      item.enabled === false
    )
      return [];
    return item.verified.tools.flatMap((tool) => {
      const id = item.id + '#' + tool.name;
      const granted = (policy: { allow: string[] }) =>
        policy.allow.includes(item.id) && policy.allow.includes(id);
      if (
        !granted(data.system) ||
        !granted(data.project) ||
        !Object.values(data.members).some(granted)
      )
        return [];
      return [{ id, label: item.name + ' · ' + tool.name }];
    });
  });
}
