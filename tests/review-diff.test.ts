import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempDisposableSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkTone, parseReviewDiff, splitHunk } from '../apps/web/src/reviewDiff.ts';

test('Git 원문의 한글·공백 경로, 추가·삭제 줄 번호, 여러 변경 구간과 마지막 줄바꿈을 보존한다', (t) => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'office-review-'));
  t.after(() => temp.remove());
  function git(...args: string[]) {
    return execFileSync(
      'git',
      ['-c', 'core.quotePath=false', '-c', 'core.autocrlf=false', ...args],
      {
        cwd: temp.path,
        windowsHide: true,
        encoding: 'utf8',
        env: {
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
          LC_ALL: 'C',
        },
      },
    );
  }
  git('init', '--quiet', '--template=');
  const name = '정산 계산.ts';
  const middle = Array.from({ length: 12 }, (_, i) => 'line ' + i).join('\n');
  writeFileSync(join(temp.path, name), 'old\n' + middle + '\n마지막');
  writeFileSync(join(temp.path, 'labels.ts'), 'one\nremove\ntwo\n');
  git('add', '--', name, 'labels.ts');
  writeFileSync(join(temp.path, name), 'new\n  <img src=x>\t\n' + middle + '\n종료');
  writeFileSync(join(temp.path, 'labels.ts'), 'one\ntwo\n');
  const diff = () =>
    git(
      'diff',
      '--no-color',
      '--no-renames',
      '--no-ext-diff',
      '--no-textconv',
      '--text',
      '--full-index',
      '--',
    );
  const result = parseReviewDiff(diff());
  assert.ok(result);
  assert.deepEqual([result.files.length, result.added, result.removed], [2, 3, 3]);
  const [labels, change] = result.files;
  assert.equal(labels.path, 'labels.ts');
  assert.deepEqual(labels.hunks[0].lines[2], {
    kind: 'context',
    before: 3,
    after: 2,
    text: ' two',
  });
  assert.equal(change.path, name);
  assert.deepEqual([change.added, change.removed, change.hunks.length], [3, 2, 2]);
  const [first, last] = change.hunks;
  assert.deepEqual(first.lines.slice(0, 3), [
    { kind: 'removed', before: 1, text: '-old' },
    { kind: 'added', after: 1, text: '+new' },
    { kind: 'added', after: 2, text: '+  <img src=x>\t' },
  ]);
  assert.equal(last.lines.filter((l) => l.kind === 'notice').length, 2);
  assert.equal(last.lines.find((l) => l.kind === 'added')?.after, 15);
  assert.equal(last.lines.find((l) => l.kind === 'removed')?.before, 14);

  const added = '새 파일.test.ts';
  writeFileSync(join(temp.path, added), 'one\ntwo\n');
  git('add', '--intent-to-add', '--', added);
  const patch = diff();
  const mixed = parseReviewDiff(patch);
  assert.ok(mixed);
  assert.deepEqual([mixed.files.length, mixed.added, mixed.removed], [3, 5, 3]);
  const created = mixed.files.filter((f) => f.created);
  assert.deepEqual(
    created.map((f) => f.path),
    [added],
  );
  assert.deepEqual(created[0].hunks[0].lines, [
    { kind: 'added', after: 1, text: '+one' },
    { kind: 'added', after: 2, text: '+two' },
  ]);
  assert.equal(parseReviewDiff(patch.replace('--- /dev/null', '--- a/' + added)), null);
  assert.equal(
    parseReviewDiff(patch.replace('new file mode 100644', 'new file mode 100755')),
    null,
  );
  assert.equal(parseReviewDiff(patch.replace('@@ -0,0 +1,2 @@', '@@ -0,0 +2,2 @@')), null);
});

const header =
  'diff --git a/x.ts b/x.ts\nindex ' +
  'a'.repeat(40) +
  '..' +
  'b'.repeat(40) +
  ' 100644\n--- a/x.ts\n+++ b/x.ts\n';

test('파일 삭제는 원본 경로와 삭제 표식, 전체 삭제 범위를 모두 확인한다', () => {
  const patch =
    'diff --git a/파일 이름.ts b/파일 이름.ts\ndeleted file mode 100644\nindex ' +
    'a'.repeat(40) +
    '..' +
    '0'.repeat(40) +
    '\n--- a/파일 이름.ts\t\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-one\n-two\n';
  const file = parseReviewDiff(patch)?.files[0];
  assert.ok(file?.deleted);
  assert.deepEqual(
    [file.path, file.created, file.added, file.removed],
    ['파일 이름.ts', false, 0, 2],
  );
  assert.equal(parseReviewDiff(patch.replace('--- a/파일 이름.ts', '--- a/다른 파일.ts')), null);
  assert.equal(parseReviewDiff(patch.replace('+++ /dev/null', '+++ b/파일 이름.ts')), null);
  assert.equal(parseReviewDiff(patch.replace('-1,2', '-2,2')), null);
  assert.equal(parseReviewDiff(patch.replace('0'.repeat(40), 'b'.repeat(40))), null);
});

test('나란히 비교할 때 길이가 다른 변경과 줄바꿈 안내 뒤의 원본 줄을 정렬한다', () => {
  const patch =
    header + '@@ -1,4 +1,3 @@\n-a\n-b\n+c\n same\n-old\n\\ No newline at end of file\n+new\n';
  const file = parseReviewDiff(patch)?.files[0];
  assert.ok(file);
  const rows = splitHunk(file.hunks[0].lines);
  assert.deepEqual(
    rows.map(({ left, right }) => [left?.text, right?.text]),
    [
      ['-a', '+c'],
      ['-b', undefined],
      [' same', ' same'],
      ['-old', '+new'],
      ['파일 끝에 줄바꿈이 없습니다.', undefined],
    ],
  );
});

test('파일 표식처럼 보이는 코드도 줄 단위로 읽고 빈 범위와 생략된 줄 수를 구분한다', () => {
  const single = parseReviewDiff(header + '@@ -1 +1 @@\n--- before\n+++ after\n');
  assert.deepEqual(single?.files[0].hunks[0].lines, [
    { kind: 'removed', text: '--- before', before: 1 },
    { kind: 'added', text: '+++ after', after: 1 },
  ]);
  assert.equal(parseReviewDiff(header + '@@ -0,0 +1 @@\n+only\n')?.added, 1);
  assert.equal(parseReviewDiff(header + '@@ -1 +0,0 @@\n-only\n')?.removed, 1);
});

test('불완전하거나 지원하지 않는 변경은 일부 파일 통계를 노출하지 않고 전체 원문 보기로 돌린다', () => {
  const ok = header + '@@ -1 +1 @@\n-old\n+new\n';
  for (const invalid of [
    '',
    header,
    ok.trimEnd(),
    ok + 'extra\n',
    ok + 'diff --git a/y b/y\nBinary files differ\n',
    ok + header + '@@ -1 +1,2 @@\n-old\n+new\n',
    ok.replace('+++ b/x.ts', '+++ b/y.ts'),
    ok.replace('-old', '+wrong'),
    ok.replace('@@ -1', '@@ -99999999999999999999'),
    header + '@@ -1 +1,5000 @@\n-old\n' + '+new\n'.repeat(5000),
  ])
    assert.equal(parseReviewDiff(invalid), null);
});

test('실패 0건·변경 전 실패와 실제 실패, 미실행·비교 불가를 서로 구별한다', () => {
  assert.equal(checkTone('통과 · 격리 테스트 util.test.ts · 통과 3건 · 실패 0건'), 'passed');
  assert.equal(checkTone('통과 · 합계 (변경 전 실패)'), 'passed');
  assert.equal(checkTone('실패 · 총액'), 'failed');
  for (const message of [
    '통과 · 총액 (변경 전 구문 오류로 비교 불가)',
    '미검증 · 총액',
    '일부 미검증 · 통과 1건 · 미실행 1건',
    '기타 결과',
  ])
    assert.equal(checkTone(message), 'partial');
});
