import { test } from 'node:test';
import assert from 'node:assert/strict';
import { focusMaterials } from '../apps/server/teamMaterials.ts';
import {
  advisoryForLead,
  distinctBodies,
  contextUse,
  otherCriteria,
} from '../apps/server/teamContext.ts';

test('명시한 수정 파일·호출 관계·시험·선행 검토를 유지하며 검토에 필요 없는 독립 모듈만 줄인다', () => {
  const sources = [
    { path: 'src/index.ts', text: 'export {due} from "./due.js";' },
    { path: 'src/due.ts', text: 'import {tax} from "./tax"; export const due = tax;' },
    { path: 'src/tax.ts', text: 'export const tax = 1;' },
    { path: 'src/caller.ts', text: 'import {due} from "./index";' },
    { path: 'src/filter.test.ts', text: 'export const tests = [];' },
    { path: 'src/contracts.d.ts', text: 'export type T = number;' },
    { path: 'src/peer.ts', text: 'export const rate = 0;' },
    { path: 'src/detail.tsx', text: 'export const choice = 1;' },
    {
      path: 'src/other.ts',
      text: 'export const key=42;\n' + '// 신뢰하지 않는 업무 자료'.repeat(300),
    },
  ];
  const request = 'src/due.ts로 계산하고 detail.tsx 대조';
  const targets = ['src/due.ts'];
  assert.deepEqual(
    focusMaterials(sources, request, targets, ['src/peer.ts']),
    sources.slice(0, -1),
  );
  assert.equal(focusMaterials(sources, '전체 계산 검토', targets, []), sources);
  assert.equal(focusMaterials(sources, request, [...targets, 'new.ts'], []), sources);
  assert.equal(focusMaterials(sources, request, targets, ['src/other.ts']), sources);
  assert.equal(focusMaterials(sources, request, targets, [], 'other.ts도 검토'), sources);
  assert.equal(focusMaterials(sources, '전체 검토', targets, [], request), sources);
  sources[0].text = 'const fn = () => import(key);';
  assert.equal(focusMaterials(sources, request, targets, []), sources);
  sources[0].text = 'import {key} from "@/other";';
  assert.equal(focusMaterials(sources, request, targets, []), sources);
});

test('중복 본문은 출처별로 한 번만 포함하고 UTF-8 차이를 센다', () => {
  const meter = contextUse([{ path: 'app.ts', text: '가나다' }], 0, [], 2);
  assert.equal(meter.sourceBytes, 9);
  const text = '대표의 지시와 소스 인용 근거를 함께 확인하세요.\n'.repeat(20);
  const rows = [
    { name: 'A', text },
    { name: 'B', text },
    { name: 'C', text: text + '다른 보완 조건' },
  ];
  const compact = distinctBodies(rows, meter);
  assert.equal(compact[0].text, text);
  assert.equal(compact[1].name, 'B');
  assert.match(compact[1].text, /1번째/);
  assert.equal(compact[2].text, rows[2].text);
  assert.equal(
    meter.savedBytes,
    Buffer.byteLength(JSON.stringify(rows)) - Buffer.byteLength(JSON.stringify(compact)),
  );
  assert.deepEqual(distinctBodies([{ name: '승인 문서', text }], meter), [
    { name: '승인 문서', text },
  ]);
  const original = '보완\n테스트';
  assert.deepEqual(
    otherCriteria(original, { objective: '개발', criteria: ['테스트', '보완'] }, meter),
    { criteria: original },
  );
});
test('기억의 출처만 남기고 중복·과다·민감 기억을 배제한다', () => {
  const item = {
    scope: 'domain' as const,
    source: 'inferred' as const,
    id: '비공개',
    text: '검증 순서',
  };
  const sorted = [
    item,
    { ...item, text: '가'.repeat(800) },
    { ...item, text: 'token=' + 'sample'.repeat(2) },
    { ...item, text: '참고1' },
    { ...item, text: '참고1' },
    { ...item, text: '참고2' },
    { ...item, text: '참고3' },
    { ...item, text: '참고4' },
  ];
  const notes = advisoryForLead(sorted, [item]);
  assert.deepEqual(
    notes.map((n) => n.text),
    ['참고1', '참고2', '참고3'],
  );
  assert.ok(!JSON.stringify(notes).includes('비공개'));
  assert.deepEqual(contextUse([], 1, notes, 0).memorySources, {
    owner: 0,
    verified: 0,
    inferred: 3,
    domain: 1,
  });
});
