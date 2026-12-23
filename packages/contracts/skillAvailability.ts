import { skillRestriction, type AiSettingsData, type CatalogItem } from './ai.ts';
import type { Role } from './index.ts';
import { skillRequirement } from './skillRequirements.ts';

export const skillLabels = {
  ready: '사용 가능',
  limited: '제한적 사용',
  blocked: '직원 지정 불가',
} as const;
export type SkillStatus = keyof typeof skillLabels;
export type SkillDiagnosis = { status: SkillStatus; reason: string; action: string };

function blocked(reason: string, action: string): SkillDiagnosis {
  return { status: 'blocked', reason, action };
}
function limited(reason: string, action: string): SkillDiagnosis {
  return { status: 'limited', reason, action };
}

// Only an identifier is stored alongside a catalog record. Evaluate the app's
// capabilities here so upgrades apply to existing inventories without re-granting.
const capability = {
  missing: blocked(
    '등록된 지침의 원본을 확인할 수 없습니다.',
    '직접 추가한 스킬의 내용을 확인하고 다시 등록하세요.',
  ),
  text: {
    status: 'ready',
    reason: '공유한 텍스트와 코드로 업무 지침을 적용할 수 있습니다.',
    action: '프로젝트에서 허용한 뒤 자동 선택을 켜거나 직원에게 지정하세요.',
  },
  mcp: blocked(
    '외부 MCP 도구를 스킬이 직접 호출해야 합니다.',
    'MCP 탭에서 읽기 전용 조회 도구를 따로 연결하고 직원에게 지정하세요. 스킬의 직접 호출은 지원하지 않습니다.',
  ),
  browser: blocked(
    '브라우저나 PC 화면을 직접 조작하는 도구가 필요합니다.',
    '브라우저가 연결된 환경에서 실행하거나 재현 단계와 오류 내용을 텍스트로 공유하세요.',
  ),
  figma: blocked(
    'Figma 원본 조회나 편집에 전용 도구가 필요합니다.',
    'Figma 연결이 있는 환경에서 작업하거나 디자인 명세를 텍스트로 공유하세요.',
  ),
  video: blocked(
    '영상 프레임과 음성을 직접 읽을 수 없습니다.',
    '영상 분석 도구가 연결된 환경을 사용하거나 자막·대화록을 텍스트로 공유하세요.',
  ),
  media: blocked(
    '이미지·영상 제작이나 장면 처리에 전용 미디어 도구가 필요합니다.',
    '이곳에서는 구성안이나 대본을 작성하고 제작과 검증은 해당 도구에서 진행하세요.',
  ),
  pets: blocked(
    '펫 조회와 변경에는 전용 도구가 필요합니다.',
    'ChatGPT의 펫 관리 기능에서 작업하세요.',
  ),
  documents: blocked(
    '문서 파일이나 템플릿을 직접 편집하고 렌더링할 도구가 필요합니다.',
    '본문 초안은 일반 업무로 요청하고 파일 제작과 레이아웃 확인은 문서 편집기에서 진행하세요.',
  ),
  web: blocked(
    '실시간 웹 검색이나 외부 자료 조회가 필요합니다.',
    '검색 가능한 환경에서 자료를 확인하고 필요한 부분을 텍스트로 공유하세요.',
  ),
  service: blocked(
    '외부 서비스에 로그인하거나 계정의 데이터를 직접 다루는 기능이 필요합니다.',
    '연결된 서비스에서 작업하세요. 조회만 필요하면 MCP 탭에서 지원하는 읽기 전용 도구를 확인하세요.',
  ),
  git: blocked(
    'Git 명령이나 GitHub 계정의 직접 조작이 필요합니다.',
    'Git 작업은 개발 환경에서 진행하고 변경 내역이나 실패 로그를 공유하세요.',
  ),
  agents: blocked(
    '별도 에이전트 호출이나 대화 세션 제어가 필요합니다.',
    '직원별 역할과 인계 방법을 앱의 업무 흐름에서 설정하세요.',
  ),
  setup: blocked(
    '설치, 로컬 설정 변경 또는 자동화 프로그램 실행이 필요합니다.',
    '해당 도구의 설치·설정 화면에서 직접 진행하세요.',
  ),
  shell: blocked(
    '터미널 명령이나 외부 프로그램을 직접 실행해야 합니다.',
    '개발 환경에서 실행한 결과를 공유하세요. 앱의 자동 검사는 지정된 범위에서만 실행됩니다.',
  ),
  tests: limited(
    '테스트 설계와 코드 작성은 가능하지만 전체 테스트를 직접 실행할 수 없습니다.',
    '직원에게 설계나 코드 검토를 지정하고 실행 결과를 별도로 확인하세요.',
  ),
  preview: limited(
    '화면 코드와 설계는 검토할 수 있지만 실제 화면·기기에서 동작을 확인할 수 없습니다.',
    '소스와 기대 동작을 공유하고 브라우저나 기기에서 결과를 확인하세요.',
  ),
  lookup: limited(
    '제공한 자료는 분석할 수 있지만 외부 서비스의 최신 정보나 상태를 확인할 수 없습니다.',
    '업무에 필요한 최신 자료를 직접 공유하고 외부 조회나 반영은 별도로 진행하세요.',
  ),
  context: limited(
    '선택한 자료만 검토할 수 있어 저장소 전체나 다른 세션까지 확인하기 어렵습니다.',
    '대상 파일과 변경 내역을 함께 공유하고 검토 범위를 지정하세요.',
  ),
  validation: limited(
    '설계나 초안 작성은 가능하지만 실행 환경의 변경과 검증은 제한됩니다.',
    '직원에게 맡길 범위를 정하고 실제 적용과 검증은 별도로 진행하세요.',
  ),
} satisfies Record<string, SkillDiagnosis>;
export type SkillNeed = keyof typeof capability;

export function skillKey(item: CatalogItem) {
  return item.name.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function diagnoseSkill(item: CatalogItem): SkillDiagnosis {
  const restriction = skillRestriction(item);
  if (restriction) {
    if (item.kind === 'skill' && item.enabled !== false && item.dependencies?.length)
      return { ...capability.mcp, reason: restriction + ' · ' + item.dependencies.join(', ') };
    return blocked(
      restriction,
      item.enabled === false
        ? 'Codex에서 활성화한 뒤 다시 검색하세요.'
        : '도구 목록을 다시 검색해 원본을 확인하세요.',
    );
  }
  const need = skillRequirement(item, skillKey(item));
  return capability[need];
}

export function autoSkill(item: CatalogItem) {
  return diagnoseSkill(item).status === 'ready';
}

export function canRunSkill(item: CatalogItem) {
  return !skillRestriction(item) && item.skillNeed !== 'missing';
}

// Eligibility for bounded assistance only. The caller still checks the grants,
// project, employee exclusions, source digest and each requested operation.
export function automationCandidate(data: AiSettingsData, item: CatalogItem) {
  return data.project.autoSkills === true && !!data.project.skillAutomation && canRunSkill(item);
}

export function skillProblem(item: CatalogItem) {
  const d = diagnoseSkill(item);
  return d.status === 'blocked' ? d.reason : '';
}

// Filter permissions before comparing versions. Never replace a missing required
// ID with a namesake. The caller also checks whether auto-selection was enabled.
export function preferredSkills(data: AiSettingsData, role?: Role, projectId?: string) {
  const member = role && data.members[role];
  const allowed = new Set(data.system.allow);
  const excluded = new Set(member?.exclude);
  const explicit = new Set(member?.allow);
  const required = new Set(member?.required);
  const byId = new Map(data.inventory?.items.map((item) => [item.id, item]));
  const chosen = new Map<string, string>();
  const priority = new Map<string, number>();
  for (const id of data.project.allow) {
    const item = byId.get(id);
    if (!item || item.kind !== 'skill' || excluded.has(id)) continue;
    if (item.projectId ? projectId && item.projectId !== projectId : !allowed.has(id)) continue;
    const { status } = diagnoseSkill(item);
    if (
      (status === 'blocked' || (status === 'limited' && !explicit.has(id))) &&
      !automationCandidate(data, item)
    )
      continue;
    const key = skillKey(item);
    const rank =
      Number(required.has(id)) * 4 + Number(explicit.has(id)) * 2 + Number(!!item.projectId);
    if (rank <= (priority.get(key) ?? -1)) continue;
    priority.set(key, rank);
    chosen.set(key, id);
  }
  return chosen;
}
