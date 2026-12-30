import { test } from 'node:test';
import assert from 'node:assert/strict';
import { focusMaterials, numberedSources, materialHints } from '../apps/server/teamMaterials.ts';
import { promptFor, verifyResult } from '../apps/server/analysisPolicy.ts';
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

test('작은 독립 모듈도 순절감이 있으면 제외하고 동적 경로나 명시된 검토 자료는 보존한다', () => {
  const source = { path: 'due.ts', text: 'export const due = (n:number) => n;' };
  const peer = { path: 'today.ts', text: 'export const day=1;\n' + '// 날짜 계산\n'.repeat(65) };
  const files = [source, peer];
  const select = (input = files) => focusMaterials(input, 'due.ts 수정', [source.path], []);
  assert.deepEqual(select(), [source]);
  assert.equal(focusMaterials(files, 'due.ts 수정', [source.path], ['today.ts']), files);
  assert.equal(focusMaterials(files, 'due.ts 수정', [source.path], [], 'today.ts 대조'), files);
  for (const task of ['overdue.ts 수정', 'src/due.ts 검토', 'due.tsx 수정', 'due.ts.map 수정'])
    assert.equal(focusMaterials(files, task, [source.path], []), files);
  for (const text of [
    'export const now = import /* 경로 */ ("./today");',
    'export {day} from /* 경로 */ "./today";',
    '/// <reference path="./today.ts" />\nexport const due = 1;',
    'import {day} from "./today";',
    'export {day} from "./today.jsx";',
    'export {day} from "./today.js?raw";',
  ]) {
    const input = [{ ...source, text }, peer];
    assert.equal(select(input), input);
  }
});

test('긴 파일명의 일부로 등장한 독립 모듈은 대조 대상으로 오인하지 않는다', () => {
  const target = { path: 'src/overdue.ts', text: 'export const due = true;' };
  const peer = {
    path: 'lib/due.ts',
    text: 'export const day=1;\n' + '// 무관한 모듈\n'.repeat(500),
  };
  const sources = [target, peer];
  const project = (hint: string) =>
    focusMaterials(sources, 'src/overdue.ts를 수정', [target.path], [], hint);
  for (const hint of ['', 'overdue.ts 검토', 'old-due.ts 검토', 'due.tsx와 due.ts.map 검토'])
    assert.deepEqual(project(hint), [target]);
  for (const hint of ['due.ts도 검토', 'lib\\due.ts 검토', 'overdue.ts와 due.ts 대조'])
    assert.deepEqual(project(hint), sources);
  assert.deepEqual(
    focusMaterials(sources, 'src/overdue.ts 수정', [target.path], [peer.path]),
    sources,
  );
});

test('다른 경로의 접미사 뒤에도 정확한 수정 파일명이 나오면 독립 자료를 줄인다', () => {
  const sources = ['due.ts', 'overdue.ts', 'extra.ts'].map((path, i) => ({
    path,
    text: 'export const value=' + i + ';\n' + '// 독립 모듈\n'.repeat(100),
  }));
  assert.deepEqual(
    focusMaterials(sources, 'overdue.ts와 due.ts를 대조하고 due.ts 수정', ['due.ts'], []),
    sources.slice(0, 2),
  );
  assert.equal(focusMaterials(sources, 'overdue.ts 수정', ['due.ts'], []), sources);
  const peers = ['first/due.ts', 'second/due.ts'].map((path, i) => ({ ...sources[i], path }));
  assert.deepEqual(
    focusMaterials([...peers, sources[2]], 'extra.ts 수정', ['extra.ts'], [], 'due.ts 대조'),
    [...peers, sources[2]],
  );
});

test('경로 중복·디렉터리 인덱스·번들러 구문은 큰 자료에서도 가능한 참조를 유지한다', () => {
  for (const [request, ...paths] of [
    ['./math', 'math/index.jsx'],
    ['./math', 'math.js', 'math.ts', 'math/index.ts'],
    ['./math.js', 'math.js', 'math.ts'],
    ['./math.jsx', 'math.tsx'],
    ['./math.ts?raw', 'math.ts'],
    ['./math.js#module', 'math.ts'],
  ]) {
    const files = [
      { path: 'due.ts', text: 'export {day} from "' + request + '";' },
      ...paths.map((path) => ({
        path,
        text: 'export const day=1;\n' + '// 날짜 계산\n'.repeat(500) + '// ' + path,
      })),
    ];
    assert.deepEqual(focusMaterials(files, 'due.ts 수정', ['due.ts'], []), files, request);
  }
});

test('파일 목록만 있는 읽기 전용 제약을 근거 요청과 구분한다', () => {
  for (const pure of [
    'src/math.js, lib/index.tsx는 읽기 전용입니다.',
    'a.ts와 b.ts는 읽기 전용.',
    'read-only: docs/ui.ts',
    'core/a.js is read only',
  ])
    assert.equal(materialHints(pure).trim(), '');
  for (const check of [
    'a.ts를 읽기 전용으로 대조',
    'a.ts 검증 후 b.ts는 읽기 전용입니다.',
    'a.ts는 읽기 전용. a.ts 값 대조 필수',
    'read-only: a.ts (check math)',
    'a.ts와 b.ts를 참고하여 분석',
  ])
    assert.ok(materialHints(check).includes('a.ts'));
});

test('동일 호출의 같은 본문은 한 번 전송해도 두 파일 모두 원래 경로와 행으로 검증한다', () => {
  const quote = 'export const total = 13;';
  const text = '// 가격 비교\n' + quote + '\n' + '// 확인\n'.repeat(80);
  const files = ['a/price.ts', 'b/price.ts'].map((path) => ({ path, text }));
  const meter = contextUse(files, 0, [], 1);
  const prompt = promptFor('qa', {}, files, [], false, false, meter);
  assert.equal(prompt.split(quote).length, 2);
  assert.match(prompt, /자료 b\/price\.ts\n.*a\/price\.ts/);
  assert.match(prompt, /2 \| export const total/);
  const separate = files.map((file) => promptFor('qa', {}, [file], [])).join('\n');
  const deleted = numberedSources(files, undefined, ['a/price.ts']);
  assert.match(deleted[0], /^삭제 전 자료 a\/price.ts/);
  assert.ok(deleted.every((row) => row.includes(quote)));
  assert.equal(
    meter.savedBytes,
    Buffer.byteLength(separate) - Buffer.byteLength(promptFor('qa', {}, [], []) + '\n' + prompt),
  );
  assert.equal(meter.sourceCount, 2);
  assert.equal(meter.sourceBytes, Buffer.byteLength(text));
  const result = {
    status: 'done',
    summary: '두 모듈 비교',
    role: '',
    citations: files.map(({ path }) => ({ path, line: 2, quote })),
  };
  const check = () => verifyResult(JSON.stringify(result), 'qa', files, []);
  assert.equal(check().references.length, 2);
  files[1].text = text.replace('13', '14');
  assert.throws(check);
  const next = promptFor('qa', {}, files, []);
  assert.ok(next.includes(quote) && next.includes('total = 14;'));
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
