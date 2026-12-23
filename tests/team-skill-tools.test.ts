import assert from 'node:assert/strict';
import test from 'node:test';
import type { CatalogItem, SkillAutomation } from '../packages/contracts/ai.ts';
import { planTools, consult, reportFormat } from '../apps/server/teamSkillTools.ts';
import type { Runner } from '../apps/server/team.ts';

const enabled: SkillAutomation = {
  web: true,
  git: true,
  documents: true,
  media: true,
  review: true,
  extraCalls: 2,
};
function skill(name: string): CatalogItem {
  return { name, id: name, kind: 'skill', source: 'test', description: '', digest: '1' };
}
const items = ['deep-research', 'council', 'documents', 'git-workflow'].map(skill);
const request = '웹 검색하고 교차 검토한 뒤 Git 변경 요약을 포함해 문서로 작성하세요.';
const plan = (instruction = request, restrictions = '', spare = 2, settings = enabled) =>
  planTools(settings, items, 'React 최신 기능', instruction, restrictions, spare);

test('선택된 스킬·허용된 도구·원문 요구가 일치할 때만 추가 실행한다', () => {
  const expected = { git: false, review: false, reserved: 0, skipped: [] };
  assert.deepEqual(planTools(undefined, items, 'React', request, '', 2), expected);
  assert.deepEqual(planTools(enabled, [], 'React', request, '', 2), expected);
  assert.deepEqual(
    planTools(
      enabled,
      items.map((i) => ({ ...i, enabled: false })),
      'React',
      request,
      '',
      2,
    ),
    expected,
  );
  assert.deepEqual(planTools(enabled, items, '업무', '자료를 확인하세요.', '', 2), expected);
  const all = plan();
  assert.ok(all.search);
  assert.equal(all.reserved, 2);
  assert.equal(all.git, true);
  assert.equal(all.review, true);
  assert.equal(all.document, 'docx');
  const off = plan(request, '', 2, {
    ...enabled,
    git: false,
    web: false,
    review: false,
    documents: false,
  });
  assert.equal(off.search, undefined);
  assert.equal(off.reserved, 0);
  assert.equal(off.git, false);
  assert.equal(off.review, false);
  assert.equal(off.document, undefined);
  assert.equal(off.skipped.length, 4);
});

test('추가 회수와 남은 호출 한도 모두 준수하고 웹 검색 불가 시 독립 검토 기회를 유지한다', () => {
  for (const spare of [0, 1, 2, 4])
    for (const extraCalls of [0, 1, 2]) {
      const result = plan(request, '', spare, { ...enabled, extraCalls });
      assert.equal(result.reserved, Math.min(spare, extraCalls));
      assert.equal(result.reserved, Number(!!result.search) + Number(result.review));
      assert.equal(result.git, true);
      assert.equal(result.document, 'docx');
    }
  const noWeb = plan(request, '웹 검색은 하지 마', 1);
  assert.equal(noWeb.review, true);
  assert.equal(noWeb.search, undefined);
  assert.equal(noWeb.reserved, 1);
});

test('전송되는 검색 주제는 공개 키워드 또는 한 줄로 지정한 검색어로 제한한다', () => {
  const search = (title: string, instruction: string) =>
    planTools(enabled, items, title, instruction, '', 1).search;
  const query = search('엄지팀 황가람 개발계획 React 성능', '웹 검색으로 최신 자료 확인');
  assert.ok(query?.includes('react'));
  assert.doesNotMatch(query!, /황가람|엄지팀|개발계획/);
  assert.equal(
    search('지역 연구', '웹 검색\n공개 검색어: 소나무 생육 환경\n다른 작업 지시'),
    '소나무 생육 환경',
  );
  assert.equal(search('연구', 'public query: public transport policy'), 'public transport policy');
  assert.equal(search('모르는 인명', '웹 검색해줘'), undefined);
  assert.equal(search('React', '웹 검색\n공개 검색어: 하나\n공개 검색어: 둘'), undefined);
  for (const value of [
    '개인정보',
    '인증 토큰',
    '사내 문서',
    '010-1123-4567',
    '02 123 4567',
    'secret@example.org',
    'C:\\office\\src',
    '/home/user',
    '긴문자'.repeat(70),
    'password: test',
    '고객 이름',
    'localhost:1234',
  ]) {
    assert.equal(search('React', '웹 검색\n공개 검색어: ' + value), undefined, value);
  }
});

test('반말·금지·제한 사항을 실제 실행 대상별로 존중한다', () => {
  for (const restriction of [
    '외부 검색 금지',
    '외부 조회 없이',
    '웹 검색하지 마',
    '사내 자료',
    '비공개',
    'no internet',
    'Do not search',
    'offline',
  ])
    assert.equal(plan(request, restriction).search, undefined, restriction);
  for (const restriction of [
    '단일 검토',
    '추가 호출 금지',
    '교차 검토하지 마',
    '독립 검토는 하지 않음',
    'no second opinion',
  ])
    assert.equal(plan(request, restriction).review, false, restriction);
  for (const restriction of ['저장하지 마', '파일 생성 금지', '답변만', 'do not save'])
    assert.equal(plan(request, restriction).document, undefined, restriction);
  for (const restriction of ['Git 조회하지 마', '깃 제외', 'no git'])
    assert.equal(plan(request, restriction).git, false, restriction);
  assert.equal(plan('기존 보고서의 오류를 검토해줘').document, undefined);
  assert.equal(plan('GitHub 계정 설정 확인').git, false);
  assert.equal(plan('엑셀 예산표를 만들어 주세요.', '웹 조사 금지').document, 'xlsx');
});

test('문서 형식과 독립 검토 요건을 구분하고 키워드나 password를 Word로 해석하지 않는다', () => {
  const doc = skill('documents');
  for (const [task, format] of [
    ['키워드를 PDF 보고서로 인쇄', 'html'],
    ['password 안내를 마크다운으로', 'md'],
    ['워드 파일', 'docx'],
    ['발표 자료로 정리', 'pptx'],
    ['엑셀로 저장', 'xlsx'],
    ['PPTX 파일 작성', 'pptx'],
  ])
    assert.equal(reportFormat(task, doc), format);
  assert.equal(plan('다른 관점에서 독립적으로 검토해줘').review, true);
  assert.equal(plan('자료를 검토해줘').review, false);
});

test('웹 검색 완료와 출처가 모두 필요하고 검토 세션으로 검색 권한을 넘기지 않는다', async () => {
  const input = { model: 'mock', effort: 'low', signal: new AbortController().signal };
  let checks = 0;
  const verify = () => {
    checks++;
  };
  const runner =
    (web: boolean, observed: boolean, result: string): Runner =>
    async (call) => {
      assert.equal(!!call.webSearch, web);
      assert.equal(call.inbox, undefined);
      assert.equal(call.images, undefined);
      call.onEvent({ kind: 'thread', id: 't' });
      if (observed) call.onEvent({ kind: 'tool', name: 'web_search', state: 'completed', id: 'w' });
      return { text: JSON.stringify({ result }), tokens: 23 };
    };
  const source = '검증한 내용 https://example.org/article';
  assert.deepEqual(await consult('search', 'React', runner(true, true, source), input, verify), {
    text: source,
    tokens: 23,
  });
  assert.equal(checks, 3);
  for (const [observed, result] of [
    [true, '출처 없음'],
    [false, source],
    [true, 'x'.repeat(4096)],
    [true, 'Bearer abcd123456789 ' + source],
  ] as const)
    assert.equal(
      await consult('search', 'React', runner(true, observed, result), input, verify),
      undefined,
    );
  assert.equal(
    await consult('search', 'user@example.org', async () => assert.fail(), input, verify),
    undefined,
  );
  assert.equal(
    (await consult('review', '자료', runner(false, false, '검토 완료'), input, verify))?.text,
    '검토 완료',
  );
  await assert.rejects(
    consult(
      'review',
      '자료',
      async () => assert.fail(),
      input,
      () => {
        throw Error('변경');
      },
    ),
    /변경/,
  );
});
