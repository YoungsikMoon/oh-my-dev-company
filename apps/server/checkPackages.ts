import { posix } from 'node:path';
import type { Source } from './analysisPolicy.ts';
import { checkedPath, textFile } from './inventory-files.ts';
import { CheckFailure, type CheckPermission } from './localSandbox.ts';
import { testPath } from './testPaths.ts';

const markers = {
  js: ['package.json'],
  python: ['pytest.ini', 'pyproject.toml', 'setup.cfg', 'setup.py', 'requirements.txt', 'tox.ini'],
  rust: ['Cargo.toml'],
};

type Kind = keyof typeof markers;
export type CheckPackage = {
  kind: Kind;
  pkg: string;
  code: Source[];
  tests: Source[];
  deleted: boolean;
};

function language(path: string): Kind | undefined {
  if (/\.[cm]?[jt]sx?$/i.test(path)) return 'js';
  if (/\.pyi?$/i.test(path)) return 'python';
  if (/\.rs$/i.test(path)) return 'rust';
}
function suite(path: string) {
  return (
    testPath.test(path) ||
    /(?:^|\/)(?:test_[^/]*|[^/]+_test)\.py$/i.test(path) ||
    /(?:^|\/)tests\/.+\.rs$/i.test(path)
  );
}

// A Rust inline suite shares its source file with production code. Replacing
// the whole file would test old logic, so retain the original test section
// verbatim and defer interleaved edits to a human review.
function protectInlineTests(before: Source[], after: Source[]) {
  for (const file of before) {
    if (!/\.rs$/i.test(file.path)) continue;
    const text = file.text.replaceAll('\r\n', '\n');
    const start = text.search(/#\s*\[\s*(?:(?:\w+::)*test\b|cfg\s*\(\s*test\b)/);
    if (start < 0) continue;
    const next = after.find((f) => f.path === file.path)?.text.replaceAll('\r\n', '\n');
    if (!next?.includes(text.slice(start).trimEnd()))
      throw new CheckFailure(
        '기존 Rust 인라인 테스트부터 파일 끝까지 보존하세요. 테스트 추가는 그 뒤에 할 수 있습니다.',
      );
  }
}

// Retaining text alone is insufficient: a comment or #[ignore] can suppress
// a previously active test without removing its body. Require the harness to
// report each selected name, including duplicates in different modules.
export function rustTestNames(files: Source[]) {
  const names: string[] = [];
  for (const file of files) {
    for (const marker of file.text.matchAll(/#\s*\[\s*(?:\w+::)*test\b[^\]]*\]/g)) {
      const tail = file.text.slice(marker.index + marker[0].length);
      const name =
        /^\s*(?:#\[[^\]]*\]\s*)*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+(?:r#)?([\p{L}_][\p{L}\p{M}\p{N}_]*)\s*\(/u.exec(
          tail,
        )?.[1];
      if (!name) throw new CheckFailure('미검증 · Rust 테스트 이름을 확인할 수 없습니다.');
      names.push(name);
    }
  }
  return names;
}

export function checkChanges(original: Source[], current: Source[], permission: CheckPermission) {
  const before = new Map(original.map((file) => [file.path, file.text]));
  const changed = current.filter((file) => file.text !== before.get(file.path));
  const removed = original.filter((file) => !current.some((other) => other.path === file.path));
  const kinds = new Set([...changed, ...removed].map((file) => language(file.path)));
  kinds.delete(undefined);
  if ((kinds.has('python') || kinds.has('rust')) && permission.languageChecks !== true)
    throw new CheckFailure(
      '미검증 · Python·Rust 변경을 검사하려면 프로젝트에서 언어 검사를 허용하세요.',
    );
  if (kinds.has('rust')) protectInlineTests(original, current);
  if (permission.localChecks === false) kinds.delete('js');
  if (!kinds.size && permission.localChecks !== false)
    throw new CheckFailure('자동 검사할 JS·TS 변경 파일이 없습니다.');
  return { changed, removed, kinds };
}

function packageFor(project: string, file: string, kind: Kind) {
  for (let dir = posix.dirname(file); ; dir = posix.dirname(dir)) {
    if (markers[kind].some((marker) => checkedPath(project, posix.join(dir, marker)))) {
      if (
        kind === 'rust' &&
        !/^\s*\[\s*package\s*\]/m.test(
          textFile(project, posix.join(dir, 'Cargo.toml'), 512 * 1024) ?? '',
        )
      )
        throw new CheckFailure('가상 작업공간이 아닌 Cargo 패키지의 소스가 필요합니다.');
      return dir;
    }
    if (dir === '.') {
      // pytest also supports a standalone package without configuration.
      if (kind === 'python') return dir;
      throw new CheckFailure('변경 파일의 상위 ' + markers[kind][0] + '을 찾지 못했습니다.');
    }
  }
}

// Resolve packages only from the verified, disposable Git tree. The working
// directory can contain unrelated, uncommitted configs or extra test files.
export function checkPackages(
  project: string,
  current: Source[],
  changes: ReturnType<typeof checkChanges>,
) {
  for (const file of current) {
    if (textFile(project, file.path, 48 * 1024)?.replace(/^\uFEFF/, '') !== file.text)
      throw new CheckFailure('검토본과 검사 대상이 다릅니다.');
  }
  for (const file of changes.removed) {
    if (checkedPath(project, file.path) || suite(file.path))
      throw new CheckFailure('삭제 대상이 남아 있거나 기존 테스트가 삭제됐습니다.');
  }
  const groups = new Map<string, CheckPackage>();
  function include(file: Source, forTest: boolean, deleted: boolean) {
    const kind = language(file.path);
    if (!kind || !changes.kinds.has(kind)) return;
    const pkg = packageFor(project, file.path, kind);
    const key = kind + ':' + pkg;
    const group: CheckPackage = groups.get(key) ?? {
      kind,
      pkg,
      code: [],
      tests: [],
      deleted: false,
    };
    if (deleted) group.deleted = true;
    else if (forTest) group.tests.push(file);
    else group.code.push(file);
    groups.set(key, group);
  }
  for (const file of changes.changed) include(file, false, false);
  for (const file of changes.removed) include(file, false, true);
  for (const file of current.filter((f) => suite(f.path))) include(file, true, false);
  if (!groups.size || groups.size > 8)
    throw new CheckFailure('검사 대상은 한 번에 1~8개 패키지로 나눠 주세요.');
  return [...groups.values()];
}

export function testFilters(pkg: string, files: Source[]) {
  const filters = files.map((f) => posix.relative(pkg, f.path));
  if (filters.some((f) => !f || f.startsWith('-') || f.startsWith('../') || /[:\r\n]/.test(f)))
    throw new CheckFailure('검사할 파일 경로를 확인하세요.');
  return filters;
}
