import assert from 'node:assert/strict';
import test from 'node:test';
import type { CatalogItem } from '../packages/contracts/ai.ts';
import type { Member } from '../packages/contracts/index.ts';
import { skillScorer } from '../apps/server/skillRelevance.ts';

function rank(
  name: string,
  task: string,
  role: Member['role'],
  description = '로컬 SKILL.md 지침',
) {
  const skill: CatalogItem = { id: 's', kind: 'skill', name, description, source: 'test' };
  const member: Member = {
    id: 'm',
    projectId: 'p',
    role,
    name: '담당자',
    position: '',
    specialty: '',
    responsibility: '',
    instructions: '',
    skills: [],
    active: true,
    manager: null,
  };
  return skillScorer(task, member)(skill);
}

test('한글 조사와 영문 스킬명, 설명을 대조하고 직접 일치하는 이름을 우선한다', () => {
  const task = '인증 보안을 감사해주세요';
  const exact = rank('security-audit', task, 'security');
  assert.ok(exact > rank('security-review', task, 'security'));
  assert.ok(exact > rank('other', task, 'security', '인증 처리'));
  assert.ok(rank('합계', '합계를 수정해줘', 'dev') > 0);
  assert.ok(rank('feature-planning', '기획을 작성해줘', 'pm') > 0);
  assert.ok(rank('other', '접근성을 확인', 'front', 'Accessibility for buttons') > 0);
});

test('같은 업무도 직무에 맞게 순위를 정하고 무관한 플랫폼의 테스트는 제외한다', () => {
  const task = '프런트엔드와 백엔드의 테스트를 작성해줘';
  assert.ok(rank('frontend-testing', task, 'front') > rank('backend-testing', task, 'front'));
  assert.ok(rank('backend-testing', task, 'dev') > rank('frontend-testing', task, 'dev'));
  assert.ok(rank('frontend-testing', '프론트 테스트', 'qa') > 0);
  assert.equal(rank('android-testing', '테스트 추가', 'qa'), 0);
  assert.equal(rank('desktop', '데이터 집계', 'dev', 'Use this for testing'), 0);
});

test('직무나 기본 설명, 일반 표현만으로는 자동 선택하지 않는다', () => {
  assert.equal(rank('qa-review', '개발 QA 검토', 'qa'), 0);
  assert.equal(rank('backend-patterns', '일반 업무 development', 'dev'), 0);
  assert.equal(rank('security-audit', '합계를 수정', 'security'), 0);
  assert.equal(rank('other', '로컬 SKILL.md 지침을 확인해줘', 'qa'), 0);
  assert.equal(rank('test', 'contest testsuite', 'qa'), 0);
});
