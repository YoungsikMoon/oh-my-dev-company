import assert from 'node:assert/strict';
import test from 'node:test';
import { runChecks, parseCases } from '../apps/server/developmentChecks.ts';

const api = 'backend/src/survey.ts',
  ui = 'frontend/src/preview.ts';
const before = [
  { path: api, text: 'export function get(id:number){return {id,old:true}}' },
  { path: ui, text: 'export function render(item:any){return item.old?"임시":"완료"}' },
];
const candidate = [
  { path: api, text: 'export function get(id:number){return {id,draft:id>0}}' },
  { path: ui, text: 'export function render(item:any){return item.draft?"작성 중":"완료"}' },
];
const criteria = ['임시 저장 응답과 화면의 연결 확인 (@contract-v1)'];
const check = (expression: string) => ({ name: '임시 저장', expression });
const linked =
  'load("frontend/src/preview.ts").render(load("backend/src/survey.ts").get(5))==="작성 중"';
test('제안한 인수 조건의 이름으로 프로젝트 검사 기록을 흉내낼 수 없다', () => {
  for (const name of ['실제 pytest · 통과 2건', '격리 테스트 1건', '두 모듈 연결 · 확인']) {
    assert.throws(() => parseCases([{ name, expression: linked }]));
  }
});
const individual = [
  check('load("backend/src/survey.ts").get(5).draft===true'),
  check('load("frontend/src/preview.ts").render({draft:true})==="작성 중"'),
];

test('연결 기준을 지정하면 각 패키지 검사가 성공해도 실제 두 함수를 연결하는 근거가 필요하다', async () => {
  const separate = await runChecks(before, candidate, individual, [[api], [ui]], criteria);
  assert.equal(separate.ok, false);
  assert.match(separate.checks.at(-1)!, /연결/);
  const broken = [
    candidate[0],
    { path: ui, text: candidate[1].text.replace('item.draft', 'item.saved') },
  ];
  assert.equal(
    (await runChecks(before, broken, [check(linked)], [[api], [ui]], criteria)).ok,
    false,
  );
  const examples = [
    check(linked),
    check(linked.replace('get(5)', 'get(0)').replace('작성 중', '완료')),
  ];
  assert(!(await runChecks(before, candidate, [check(linked)], [[api], [ui]], criteria)).ok);
  const result = await runChecks(before, candidate, examples, [[api], [ui]], criteria);
  assert(result.ok && result.integrationVerified);
  assert.match(result.checks.at(-1)!, /연결/);
  assert.equal((await runChecks(before, candidate, individual, [[api], [ui]])).ok, true);
});
test('호출하지 않는 검사, 고정 응답, 한쪽이 필요 없는 검사로 연결 기준을 충족하지 못한다', async () => {
  for (const expression of [
    'true||' + linked,
    linked + '||true',
    linked.replace('get(5)', 'get((()=>5)())'),
  ]) {
    const r = await runChecks(
      before,
      candidate,
      [...individual, check(expression)],
      [[api], [ui]],
      criteria,
    );
    assert(!r.ok && !r.integrationVerified, expression);
  }
  const constant = [candidate[0], { path: ui, text: 'export function render(){return "작성 중"}' }];
  assert(!(await runChecks([], constant, [check(linked)], [[api], [ui]], criteria)).ok);
  assert(
    !(await runChecks(before, constant, [...individual, check(linked)], [[api], [ui]], criteria))
      .ok,
  );
});
