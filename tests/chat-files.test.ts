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
