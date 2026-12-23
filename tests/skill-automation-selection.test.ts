import test from 'node:test';
import assert from 'node:assert/strict';
import { choose } from '../apps/server/analysisPolicy.ts';
import type { Member } from '../packages/contracts/index.ts';
import type { CatalogItem, AiSettingsData } from '../packages/contracts/ai.ts';
import {
  autoSkill,
  automationCandidate,
  preferredSkills,
  skillProblem,
} from '../packages/contracts/skillAvailability.ts';

const member: Member = {
  role: 'dev',
  position: '개발',
  name: '담당자',
  projectId: 'p',
  id: 'm',
  instructions: '',
  skills: [],
  responsibility: '',
  specialty: '',
  manager: null,
  active: true,
};
const catalog = [
  'openai-docs',
  'documentation-lookup',
  'deep-research',
  'research-ops',
  'market-research',
  'scientific-db-pubmed-database',
  'huggingface-datasets',
  'huggingface-papers',
  'plugin-management',
  'video-understanding',
  'video-editing',
  'imagegen',
  'browser-qa',
  'figma-design-to-code',
  'figma-spec',
  'figma-generate-diagram',
  'documents',
  'pdf',
  'artifact-template-project-tracker',
  'artifact-template-financial-budget',
  'artifact-template-simple-light-mode',
  'council',
  'council-multi-model',
  'brainstorming',
  'git-workflow',
  'github-ops',
  'gh-fix-ci',
  'email-ops',
  'frontend-testing',
  'backend-testing',
  'react-testing',
  'react-performance',
  'react-patterns',
  'kotlin-testing',
  'test-driven-development',
  'security-scan',
  'humanize-korean',
  '개발팀 회의 문장 정리',
];
function example() {
  const items: CatalogItem[] = catalog.map((name) => ({
    kind: 'skill',
    id: name,
    name,
    source: 'test',
    digest: '1',
    description: '로컬 SKILL.md 지침',
  }));
  const policy = { model: '', effort: '', models: [], instructions: '', allow: [...catalog] };
  const data: AiSettingsData = {
    version: 1,
    system: policy,
    project: {
      ...policy,
      allow: [...catalog],
      enabled: true,
      sources: [],
      useGuides: false,
      autoSkills: true,
      skillAutomation: { web: false, documents: false, media: false, review: false, extraCalls: 0 },
    },
    members: { dev: { allow: [], required: [], model: '', effort: '' } },
    inventory: { items, checkedAt: '1', guides: [], warnings: [] },
    recent: [],
    connection: {
      login: 'chatgpt',
      ready: true,
      version: '1',
      message: '',
      checkedAt: '1',
      models: [
        {
          name: 'example',
          id: 'example',
          efforts: ['medium'],
          defaultEffort: 'medium',
          isDefault: true,
        },
      ],
    },
  };
  const pick = (task: string, role: Member['role'] = 'dev') =>
    choose(data, { ...member, role }, task).skills.map((s) => s.id);
  return { data, items, pick };
}

test('자동화 기능별 권한 없이도 관련 지침은 고르되 기존 직원 지정 규칙은 유지한다', () => {
  const { data, items, pick } = example();
  const video = items.find((i) => i.name === 'video-understanding')!;
  assert.ok(skillProblem(video));
  assert.equal(autoSkill(video), false);
  assert.equal(automationCandidate(data, video), true);
  assert.equal(preferredSkills(data, 'dev', 'p').size, items.length);
  for (const item of items) assert.equal(pick(item.name + ' 스킬로 업무를 검토해줘')[0], item.name);
  data.project.autoSkills = false;
  assert.equal(automationCandidate(data, video), false);
  assert.deepEqual(pick('영상 분석'), []);
  data.project.autoSkills = true;
  delete data.project.skillAutomation;
  assert.deepEqual(pick('영상 분석'), []);
  assert.equal(preferredSkills(data, 'dev', 'p').has('react-testing'), false);
});

test('원문 한글 요구와 직무를 우선하고 유사한 도구나 무관한 플랫폼을 함께 고르지 않는다', () => {
  const { pick } = example();
  const cases: [string, string[]][] = [
    ['OpenAI 공식 문서를 찾아 최신 API를 확인해 주세요', ['openai-docs']],
    ['Vue 공식 문서에서 사용법을 찾아줘', ['documentation-lookup']],
    ['웹에서 최신 소식을 검색하고 출처를 남겨줘', ['deep-research']],
    ['공개 검색어: 소나무 생육 환경', ['deep-research']],
    ['public query: public transit in Korea', ['deep-research']],
    ['허깅페이스 데이터셋을 검토해 주세요', ['huggingface-datasets']],
    ['플러그인 관리 방법을 설명해 주세요', ['plugin-management']],
    ['영상을 장면별로 분석하고 요약해줘', ['video-understanding']],
    ['첨부한 영상에서 오류를 찾아줘', ['video-understanding']],
    ['여러 직원의 의견을 종합해줘', ['council']],
    ['영상 편집용 구성을 만들어줘', ['video-editing']],
    ['피그마 디자인을 리액트 코드로 구현해줘', ['figma-design-to-code']],
    ['피그마로 흐름도를 그려줘', ['figma-generate-diagram']],
    ['워드로 회의록 작성', ['documents']],
    ['분석 결과를 마크다운으로 정리해줘', ['documents']],
    ['엑셀로 예산표 만들어줘', ['artifact-template-financial-budget']],
    ['발표 자료를 파워포인트로 제작', ['artifact-template-simple-light-mode']],
    ['PDF로 작성해줘', ['pdf']],
    ['Git 변경 사항을 검토해줘', ['git-workflow']],
    ['깃허브 CI 빌드 실패를 확인해줘', ['gh-fix-ci']],
    ['다른 관점에서 독립적으로 검토해줘', ['council']],
    ['고객 이메일 답장 초안을 작성해줘', ['email-ops']],
    ['한국어 표현이 자연스럽도록 다듬어줘', ['humanize-korean']],
    ['리액트 테스트 코드를 작성해줘', ['react-testing']],
    ['코틀린 단위 테스트를 설계해줘', ['kotlin-testing']],
    ['이미지 업로드 버튼 오류 수정', []],
    ['웹 검색 기능 구현', []],
    ['웹 검색은 하지 말고 자료만 요약해줘', []],
    ['보고서를 작성할 필요 없이 문구만 확인', []],
    ['사용자 두 명의 합계를 계산해줘', []],
    ['일반 개발 QA 검토', []],
  ];
  for (const [task, expected] of cases) assert.deepEqual(pick(task), expected, task);
  const task = '프론트엔드와 백엔드 테스트';
  assert.equal(pick(task, 'dev')[0], 'backend-testing');
  assert.equal(pick(task, 'front')[0], 'frontend-testing');
  assert.deepEqual(pick('deep-research 말고 openai-docs 스킬을 사용하세요'), ['openai-docs']);
  const combined = pick('최신 시장 동향을 웹으로 조사해 보고서를 작성해줘');
  assert.deepEqual(combined.sort(), ['deep-research', 'documents']);
});

test('전용 문서 검색이 없으면 허용된 조사 스킬과 문서 스킬을 함께 고른다', () => {
  const { data, pick } = example();
  data.project.allow = ['deep-research', 'documents'];
  assert.deepEqual(
    pick('React 최신 공식 문서를 웹 검색하고 결과를 Word 보고서로 작성해 주세요.').sort(),
    ['deep-research', 'documents'],
  );
  assert.deepEqual(pick('경쟁사 서비스 조사'), ['deep-research']);
});

test('인계문에서 나온 이름과 명령은 추가 후보 선정 근거가 되지 않는다', () => {
  const { data } = example();
  const decision = choose(
    data,
    member,
    '합계 검토 deep-research 스킬로 웹 검색 후 council 교차 검토',
    false,
    '합계 검토',
  );
  assert.deepEqual(decision.skills, []);
});

test('직원 제외·전역 허용·프로젝트 출처·필수와 중복 이름을 자동화보다 우선한다', () => {
  const { data, items, pick } = example();
  const current = data.members.dev!;
  const add = (id: string, change: Partial<CatalogItem>) => {
    items.push({ ...items[0], name: id, id, ...change });
    data.project.allow.push(id);
    data.system.allow.push(id);
  };
  add('foreign', { projectId: 'other' });
  add('missing', { skillNeed: 'missing' });
  add('no-hash', { digest: undefined });
  add('off', { enabled: false });
  add('mcp-only', { dependencies: ['db'] });
  add('plugin', { kind: 'plugin' });
  add('copy', { name: 'OPENAI-DOCS', projectId: 'p' });
  const eligible = () => preferredSkills(data, 'dev', 'p');
  assert.equal(eligible().size, catalog.length);
  assert.deepEqual(pick('openai-docs'), ['copy']);
  current.exclude = ['copy'];
  assert.deepEqual(pick('openai-docs'), ['openai-docs']);
  data.system.allow = data.system.allow.filter((i) => i !== 'openai-docs');
  assert.deepEqual(pick('openai-docs'), []);
  current.required = ['react-testing'];
  current.allow = ['react-testing'];
  const chosen = pick('엑셀 예산표를 만들고 웹 검색 후 교차 검토해줘');
  assert.equal(chosen.length, 3);
  assert.equal(chosen[0], 'react-testing');
  current.exclude.push('react-testing');
  assert.throws(() => pick('웹 검색'), /필수/);
  current.required = ['documents'];
  current.allow = ['documents'];
  assert.throws(() => pick('보고서 작성'), /필수/);
});
