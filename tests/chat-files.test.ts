import assert from 'node:assert/strict';
import test from 'node:test';
import {
  fileParts,
  previewRows,
  reportFiles,
  reportOutline,
} from '../apps/web/src/chatFileLinks.ts';

test('읽기 모드에서 참고 행을 모두 표시하고 선택한 행 하나로 이동한다', () => {
  const file = { path: 'index.ts', line: 2, hash: 'a012345678' };
  const source = {
    path: file.path,
    text: 'a\r\nb\r\nc\r\nd',
    relatedLines: [1, 3],
    lineHash: file.hash,
  };
  const original = previewRows(file, source);
  assert.equal(original.focus, 2);
  assert.deepEqual(original.highlights, new Set([1, 2, 3]));
  const moved = previewRows(file, {
    ...source,
    lineHash: 'b123456789',
    locations: { [file.hash]: 4 },
  });
  assert.equal(moved.focus, 4);
  assert.deepEqual(moved.highlights, new Set([1, 3, 4]));
  const stale = previewRows(file, { ...source, lineHash: 'b123456789' });
  assert.equal(stale.changed, true);
  assert.equal(stale.focus, 2);
  assert.deepEqual(stale.highlights, new Set([1, 3]));
  assert.equal(previewRows({ ...file, line: 9 }, source).focus, 1);
  assert.deepEqual(previewRows({ path: file.path }, source).highlights, new Set([1, 3]));
});

test('성공 보고의 품질 검토를 분리하면서 검사 범위와 미통과 사유는 숨기지 않는다', () => {
  const report =
    '[Codex 읽기 전용 · 검토 완료] 사례\n담당 · 분석 결과\n검토자 · QA 결과\n선택한 소스 1개 정적 분석 · 3턴 · 사용량 미확인\n실행 테스트·원본 수정 없음';
  const parts = reportOutline(report, '사례', '검토자');
  assert.equal(parts.details, '검토자 · QA 결과');
  assert.match(parts.main, /실행 테스트·원본 수정 없음/);
  const failed = report.replace('검토 완료', '보완 필요');
  assert.equal(reportOutline(failed, '사례', '검토자').main, failed);
});

test('과거 보고의 배정과 QA는 해당 실행의 기록과 일치할 때만 분리하고 경고는 남긴다', () => {
  const plan = '운영과 개발에 맡깁니다.\n서로 다른 조건을 비교합니다.';
  const review = '검토했습니다.\n추가 근거도 확인했습니다.';
  const header = '[Codex 읽기 전용 · 검토 완료] 예시';
  const report = [
    header,
    '실장 · ' + plan,
    '담당 · 사용 시간이 줄었습니다.',
    '검토자 · ' + review,
    '파일을 저장하지 못했습니다.',
    '선택한 소스 2개 정적 분석 · 4턴 · 사용량 미확인',
    '실행 테스트·원본 수정 없음',
  ].join('\n');
  const context = { lead: '실장', plan, review };
  const parts = reportOutline(report, '예시', '검토자', context);
  assert.equal(parts.assignment, '실장 · ' + plan);
  assert.equal(parts.details, '검토자 · ' + review);
  assert.ok(parts.main.startsWith('담당 · 사용 시간이 줄었습니다.'));
  assert.match(parts.main, /파일을 저장하지 못했습니다/);
  assert.match(parts.main, /실행 테스트·원본 수정 없음/);
  const other = reportOutline(report, '예시', '검토자', {
    ...context,
    plan: '다른 배정',
    review: '다른 검토',
  });
  assert.equal(other.main, report.slice(header.length + 1));
  assert.equal(reportOutline(report, '다른 업무', '검토자', context).main, report);
  const failed = report.replace('검토 완료', '보완 필요');
  assert.deepEqual(reportOutline(failed, '예시', '검토자', context), { main: failed });
});

test('새 보고는 검증 범위와 승인 조건을 먼저 보여 주고 실행 기록은 따로 표시한다', () => {
  const text = [
    '[Codex 격리 개발 · 검토 완료] 예시',
    '수정했습니다.',
    '',
    '### 검증 범위',
    '통합 테스트 미실행',
    '작업본 커밋 ' + '1'.repeat(40) + ' · 대표 승인 전까지 원본 변경 없음',
    '',
    '검토자 · 검토 통과',
    'src/code.ts:3 · 0123456789',
    '',
    '### 실행 기록',
    '담당 · 개발자',
    '3턴 · 150 토큰',
    '총 작업 시간 120초 · AI 요금은 산정하지 않았습니다.',
  ].join('\n');
  const { body, files } = reportFiles(text);
  const parts = reportOutline(body, '예시', '검토자', { review: '검토 통과' });
  assert.ok(parts.main.startsWith('수정했습니다.'));
  assert.match(parts.main, /통합 테스트 미실행\n작업본에 저장했습니다. 대표 승인/);
  assert.doesNotMatch(parts.main, /검토자|실행 기록|150 토큰/);
  assert.equal(parts.details, '검토자 · 검토 통과');
  assert.ok(parts.activity?.includes('3턴 · 150 토큰'));
  assert.equal(files[0][0].line, 3);
  assert.equal(
    reportOutline(text.replace('총 작업 시간', '문서 내용'), '예시').activity,
    undefined,
  );
});

test('같은 보고의 근거는 파일별로 묶고 중복 줄을 제거하되 원문 해시를 보존한다', () => {
  const one = 'sample/src/parser.rs:31 · a1b2c3d4e5';
  const report = reportFiles(
    [
      '결과',
      'sample/src/parser.rs:103 · f6e5d4c3b2',
      one,
      '추가 내용',
      one,
      'README.md:4 · f6e5d4c3b2',
    ].join('\n'),
  );
  assert.equal(report.body, '결과\n추가 내용');
  assert.deepEqual(
    report.files.map((g) => g.map((f) => f.line)),
    [[31, 103], [4]],
  );
  assert.equal(report.files[0][0].hash, 'a1b2c3d4e5');
  const ordinary = '해시 a1b2c3d4e5\n~~~\n' + one + '\n~~~\n일반 문장';
  assert.equal(reportFiles(ordinary).body, ordinary);
});
test('상대 경로, 현재 폴더 아래의 절대 경로, 한글, 마크다운 줄 번호를 해석한다', () => {
  const path = '앱/src/input.rs';
  assert.deepEqual(fileParts('참고 ' + path + ':31과 a.ts:12:1'), [
    '참고 ',
    { path, line: 31 },
    '과 ',
    { path: 'a.ts', line: 12 },
  ]);
  assert.deepEqual(fileParts('[구현](./src/hello.ts#L7)'), [{ path: 'src/hello.ts', line: 7 }]);
  assert.deepEqual(fileParts('D:\\업무\\앱\\src\\input.rs:31', 'D:\\업무'), [{ path, line: 31 }]);
  assert.deepEqual(fileParts('src/module with space.ts', undefined, true), [
    { path: 'src/module with space.ts' },
  ]);
});
test('외부 주소, 프로젝트 밖의 경로, 민감 자료, 실행 파일은 링크로 만들지 않는다', () => {
  for (const text of [
    '../x.ts',
    '/tmp/root.py',
    'D:\\work2\\a.ts',
    'file:///x.ts',
    '[sample](https://example.org/a.ts)',
    'https://example.org/sample.ts',
    '.env.json',
    'id_rsa.txt',
    'secret.json',
    'node_modules/a.ts',
    'run.exe',
    'index.log',
  ]) {
    assert.deepEqual(fileParts(text, 'D:\\work'), [text], text);
  }
});
