import type { CatalogItem } from '../../packages/contracts/ai.ts';
import type { Member } from '../../packages/contracts/index.ts';
import { diagnoseSkill, skillKey } from '../../packages/contracts/skillAvailability.ts';
import { skillRequirement } from '../../packages/contracts/skillRequirements.ts';
import { taskIntent } from './skillIntent.ts';

const roleTerms: Partial<Record<Member['role'], string>> = {
  front: 'frontend',
  dev: 'backend',
  qa: 'test',
  pm: 'planning',
};
const aliases = new Map(
  Object.entries({
    보안: 'security',
    감사: 'audit',
    테스트: 'test',
    testing: 'test',
    tests: 'test',
    프론트: 'frontend',
    프런트: 'frontend',
    프론트엔드: 'frontend',
    프런트엔드: 'frontend',
    백엔드: 'backend',
    접근성: 'accessibility',
    회귀: 'regression',
    기획: 'planning',
    디자인: 'design',
    배포: 'deployment',
    정적: 'static',
    영상: 'video',
    동영상: 'video',
    비디오: 'video',
    파이썬: 'python',
    리액트: 'react',
    타입스크립트: 'typescript',
    자바스크립트: 'javascript',
    자바: 'java',
    코틀린: 'kotlin',
    피그마: 'figma',
    깃허브: 'github',
    성능: 'performance',
    데이터베이스: 'database',
    이미지: 'image',
    아키텍처: 'architecture',
  }),
);
const expandedAliases = new Map([
  ...aliases,
  ...Object.entries({
    러스트: 'rust',
    장고: 'django',
    스프링부트: 'springboot',
    라라벨: 'laravel',
    플러터: 'flutter',
    안드로이드: 'android',
    스위프트: 'swift',
    레디스: 'redis',
    마이그레이션: 'migrations',
    디버깅: 'debugging',
    오류: 'error',
    예외: 'error',
    처리: 'handling',
    동시성: 'concurrency',
    프롬프트: 'prompt',
    최적화: 'optimizer',
    에이전트: 'agent',
    대시보드: 'dashboard',
    가이드: 'guide',
    시스템: 'system',
    운영: 'ops',
    서버: 'server',
    디비: 'database',
    플러그인: 'plugin',
    관리: 'management',
    설정: 'setup',
    설치: 'setup',
    이메일: 'email',
    메시지: 'messages',
    네트워크: 'network',
    평가: 'eval',
    벤치마크: 'benchmark',
    방법론: 'methodology',
    터미널: 'terminal',
    블렌더: 'blender',
    모션: 'motion',
    상태: 'state',
    검사: 'inspection',
    허깅페이스: 'huggingface',
    데이터셋: 'datasets',
    논문: 'papers',
    병렬: 'parallel',
    실행: 'execution',
    병목: 'latency',
    브랜드: 'brand',
    탐색: 'discovery',
    토큰: 'token',
    예산: 'budget',
    예산안: 'budget',
    대화: 'context',
    마케팅: 'marketing',
    캠페인: 'campaign',
    콘텐츠: 'content',
    자동화: 'automation',
    정책: 'policy',
    의료: 'healthcare',
    형식: 'formal',
    정형: 'formal',
    스캔: 'scan',
    진단: 'diagnostics',
    구글: 'google',
    워크스페이스: 'workspace',
    회고: 'retrospective',
  }),
]);
const ignored = new Set(
  `로컬 스킬 지침 개발 qa 업무 기능 수정 추가 작성 구현 검토 검증 확인 점검 분석 보고 요청 방법 사용 적용
   프로젝트 코드 파일 작업 변경 결과 개발자 담당자 skill skills md use when for with to and the of or in on this
   code review check development analysis general bug idea dev patterns feature update updates change 업데이트`.split(
    /\s+/,
  ),
);
const broad = new Set(['test', 'security', 'audit', 'frontend', 'backend', 'design', 'planning']);

function terms(text: string, vocabulary = aliases) {
  const tokens = text.toLowerCase().match(/[가-힣]{2,}|[a-z][a-z0-9]+/g) ?? [];
  const words = new Set<string>();
  for (const token of tokens) {
    const base = token.replace(
      /^([가-힣]{2,}?)(?:에서|으로|하고|해줘|해주세요|[을를이가과와의에도은는로])$/,
      '$1',
    );
    if (!ignored.has(base)) words.add(vocabulary.get(base) ?? base);
  }
  return words;
}

// Only refine a positive match for an ordinary text/code skill. Neither task intent
// detection nor tool planning receives domain hints, even if a hint names a tool.
export function domainSkillBonus(skill: CatalogItem, hints: string[] = []) {
  if (!hints.length) return 0;
  const key = skillKey(skill);
  if (!['text', 'tests', 'validation'].includes(skillRequirement(skill, key))) return 0;
  if (hints.some((hint) => hint.normalize('NFKC').toLowerCase().trim() === key)) return 4;
  const preferred = terms(hints.join(' '), expandedAliases);
  return [...terms(key, expandedAliases)].some((word) => preferred.has(word)) ? 2 : 0;
}

// Match task evidence first. A role can refine a match but cannot introduce one.
export function skillScorer(task: string, member: Member, available?: ReadonlyMap<string, string>) {
  const intent = available && taskIntent(task, available);
  const vocabulary = available ? expandedAliases : aliases;
  const normalized = task.normalize('NFKC').toLowerCase();
  const work = terms(task, vocabulary);
  const role = roleTerms[member.role] ?? member.role;
  const expertise = terms(role + ' ' + member.specialty + ' ' + member.position, vocabulary);
  return (skill: CatalogItem) => {
    const name = terms(skill.name, vocabulary);
    const direct = [...name].filter((word) => work.has(word));
    const specialist = Number([...name].some((word) => expertise.has(word)));
    if (intent) {
      const key = skillKey(skill);
      const priority = intent(skill);
      if (priority < 0) return 0;
      if (priority) return priority + specialist * 5;
      // Match custom Korean names too. Generic words in plugin descriptions
      // must never suffice to choose an external operation or extra session.
      const exact = key.length >= 2 && /[가-힣]/.test(key) && normalized.includes(key);
      if (exact) return 180 + specialist * 5;
      // A whole compound such as "허깅페이스 데이터셋" identifies a tool;
      // a single "테스트" or "설정" token in a longer title does not.
      if (
        diagnoseSkill(skill).status === 'blocked' &&
        (direct.length < 2 || direct.length !== name.size)
      )
        return 0;
      if (direct.length && direct.length === name.size)
        return 60 + Math.min(4, direct.length) * 7 + specialist * 5;
      if (!skill.managed && !skill.projectId && !/[가-힣]/.test(skill.name)) return 0;
    }
    const details = [...terms(skill.description, vocabulary)].filter(
      (word) => work.has(word) && !name.has(word) && !broad.has(word),
    );
    if (!direct.length && !details.length) return 0;
    // A request for tests alone is not evidence for a platform-specific test skill.
    if (
      !details.length &&
      direct.length === 1 &&
      broad.has(direct[0]) &&
      [...name].some((word) => !work.has(word) && !expertise.has(word))
    )
      return 0;
    return direct.length * 4 + details.length * 2 + specialist;
  };
}
