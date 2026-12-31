import { realpathSync } from 'node:fs';
import { posix, relative, sep } from 'node:path';
import { testPath } from './testPaths.ts';
import { trackedSources, lastCommitPaths } from './developmentGit.ts';
import {
  checkedPath,
  invalidFile,
  localRoot,
  readSources,
  reserved,
  sensitive,
} from './inventory-files.ts';

type Source = { path: string; text: string };
type Selection = { path: string; bytes: number; reason: string };
export const normalize = (path: string) =>
  process.platform === 'win32' ? path.toLowerCase() : path;
// Compare already approved Git paths. A domain hint is never passed to the filesystem.
export function matchesDomainPath(path: string, hints: string[]) {
  const key = normalize(path);
  return hints.some((hint) => {
    const base = normalize(hint.replaceAll('\\', '/').replace(/\/+$/, ''));
    return !!base && (key === base || key.startsWith(base + '/'));
  });
}
const code =
  /\.(?:[cm]?[jt]sx?|pyi?|java|kt|kts|go|rs|rb|swift|php|cs|[ch](?:pp|xx)?|hpp|scala|vue|svelte|html?|scss|sass|css|less|dart|lua|r)$/i;
const skip =
  /^(?:dist|build|target|coverage|vendor|generated|out)$|^(?:logs?|uploads?|backups?|private|certs?|keys?|data|cache|tmp|temp|config|settings|개인정보|비밀)(?:[._-]|$)|(?:^|[._-])(?:min|generated|bundle|config|비밀번호|토큰)(?:[._-]|$)/i;

export function discoveryAllowed(path: string, folders: string[]) {
  return (
    folders.some((folder) => folder === '.' || path.startsWith(folder + '/')) &&
    code.test(path) &&
    safeName(path)
  );
}

// Structural edits have their own opt-in. Never widen the list of files
// automatically discovered and sent to the model.
export function permittedOperation(path: string, folders: string[], remove = false) {
  if (
    typeof path !== 'string' ||
    !safeName(path) ||
    !folders.some((folder) => folder === '.' || path.startsWith(folder + '/')) ||
    /(?:^|\/)(?:build\.rs|(?:conftest|sitecustomize|usercustomize|setup)\.py)$/i.test(path)
  )
    return false;
  if (remove && isCheckFile(path)) return false;
  if (/\.(?:[cm]?[jt]sx?|py|rs)$/i.test(path)) return true;
  // Data-only configuration and migrations can be drafted, never executed.
  return (
    !remove &&
    (/\.(?:defaults|schema)\.json$/i.test(path) || /(?:^|\/)migrations\/[^/]+\.sql$/i.test(path))
  );
}

export function isCheckFile(path: string) {
  return (
    testPath.test(path) ||
    /(?:^|\/)(?:tests?|[^/]+_tests?)\.rs$/i.test(path) ||
    /(?:^|\/)(?:__tests__|tests?|specs?)(?:\/|$)|(?:^|\/)(?:test_[^/]+|[^/]+_test|test|conftest)\.py$|(?:^|\/)(?:package|tsconfig[^/]*?)\.json$|(?:^|\/)(?:vite|vitest|jest|playwright)\.config\./i.test(
      path,
    )
  );
}

export function permittedAddition(
  path: string,
  selected: string[],
  folders: string[],
  fileOperations = false,
) {
  if (fileOperations) return permittedOperation(path, folders);
  return (
    discoveryAllowed(path, folders) &&
    /\.[cm]?[jt]sx?$/i.test(path) &&
    selected.some((p) => posix.dirname(p) === posix.dirname(path))
  );
}

function safeName(path: string) {
  return (
    path.length <= 300 &&
    !sensitive(path) &&
    path
      .split('/')
      .every(
        (part) =>
          /^[\p{L}\p{M}\p{N}_@+() -][\p{L}\p{M}\p{N}_.@+() -]*$/u.test(part) &&
          part.trim() === part &&
          !reserved.test(part) &&
          !skip.test(part),
      )
  );
}

export function validateDiscoveryFolders(root: string, folders: string[]): string[] {
  if (!Array.isArray(folders) || folders.length > 8)
    invalidFile('자동 탐색 폴더는 최대 8개까지 선택해 주세요.');
  if (!folders.length) return [];
  try {
    const dir = localRoot(root);
    return [
      ...new Set(
        folders.map((raw) => {
          const path = raw.replaceAll('\\', '/');
          if (path === '.') return path;
          const target = safeName(path) && checkedPath(dir, path, true);
          if (!target) invalidFile();
          const canonical = relative(dir, realpathSync.native(target)).split(sep).join('/');
          if (normalize(canonical) !== normalize(path)) invalidFile();
          return canonical;
        }),
      ),
    ];
  } catch {
    invalidFile(
      '프로젝트 안에 있는 일반 소스 폴더의 상대 경로를 확인해 주세요. 숨김·민감 폴더와 링크는 제외합니다.',
    );
  }
}

const ignored = new Set(
  (
    '코드 개발 기능 업무 검토 분석 테스트 회귀 검증 확인 작업 파일 개선 변경 수정 오류 추가 구현 해줘 주세요 해주세요 보고 작성 관련 대한 찾아 찾아서 문제 확인해 버그 있습니다 ' +
    'bug fix please and the with for that this from test tests spec code file check review src js ts tsx jsx css py'
  ).split(' '),
);

// Translate only common exact terms. Match English aliases on identifier boundaries so
// 합계 finds orderTotal and sum_items without matching consumer or summary.
const aliases = new Map(
  Object.entries({
    합계: ['sum', 'total'],
    총액: ['total'],
    금액: ['amount'],
    반올림: ['round', 'rounding'],
    취소: ['cancel', 'cancellation', 'cancelled', 'canceled'],
    검색: ['search'],
    권한: ['permission', 'permissions'],
    결제: ['payment', 'payments'],
    승인: ['approval', 'approve'],
    지급: ['payment', 'payout'],
    정산: ['settlement', 'settlements'],
    주문: ['order', 'orders'],
    댓글: ['comment', 'comments'],
    채널: ['channel', 'channels'],
    알림: ['notification', 'notifications'],
    정렬: ['sort', 'sorting'],
    필터: ['filter', 'filters'],
    즐겨찾기: ['favorites', 'favorite'],
    재고: ['stock', 'inventory'],
    할인: ['discount'],
    수량: ['quantity'],
    로그인: ['login'],
  }),
);

function keywords(task: string) {
  const tokens =
    task
      .slice(0, 8192)
      .toLowerCase()
      .match(/[가-힣]{2,}|[a-z][a-z0-9]+/g) ?? [];
  const result = new Set<string>();
  for (const word of tokens) {
    const token = word.replace(
      /^([가-힣]{2,}?)(?:에서|으로|하고|해주세요|해줘|[을를이가과와의에도은는로])$/,
      '$1',
    );
    if (!ignored.has(token) && token.length <= 80) result.add(token);
    if (result.size >= 32) break;
  }
  return [...result];
}

const stem = (path: string) =>
  posix
    .basename(path)
    .replace(code, '')
    .replace(/(?:[._-](?:spec|test)|^test_)/gi, '');
export const isTest = (path: string) =>
  /(?:^|\/)(?:tests?\/|__tests__\/|test_)|[._-](?:spec|test)\./i.test(path);
const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// Import text is only a lookup key into the approved Git file list. Never open a path from source.
export function imports(
  file: Source,
  available: Map<string, string>,
  mode: 'select' | 'review' = 'select',
) {
  const paths = new Set<string>();
  const dir = posix.dirname(file.path);
  function known(base: string, suffixes: string[]) {
    for (const suffix of suffixes) {
      const candidate = available.get(normalize(base + suffix));
      if (candidate && candidate !== file.path) {
        paths.add(candidate);
        return true;
      }
    }
    return false;
  }
  if (/\.pyi?$/i.test(file.path)) {
    let n = 0;
    for (const [, dots, name, from, direct] of file.text.matchAll(
      /^[\t ]*(?:from +(\.*)([\w.]{0,200}) +import +(\w+)|import +([\w.]{1,200}))/gm,
    )) {
      if (++n > 80) break;
      const parts = (direct || name || from).split('.');
      if (parts.some((p: string) => !p) || parts.length > 32) continue;
      const module = parts.join('/');
      const folders = dots ? [posix.join(dir, '../'.repeat(dots.length - 1))] : [dir, '.'];
      for (const base of folders) {
        if (base.startsWith('..')) continue;
        const path = posix.join(base, module);
        if (known(path, ['.py', '.pyi', '/__init__.py'])) break;
      }
    }
    return paths;
  }
  if (/\.rs$/i.test(file.path)) {
    const parents = dir.split('/');
    const src = parents.lastIndexOf('src');
    const crate = src < 0 ? dir : parents.slice(0, src + 1).join('/');
    const here = /^(lib|main|mod)\.rs$/.test(posix.basename(file.path))
      ? dir
      : posix.join(dir, posix.basename(file.path, '.rs'));
    let n = 0;
    for (const [, mod, use] of file.text.matchAll(
      /^[\t ]*(?:pub(?:\(crate\))? +)?(?:mod +(\w+)\s*;|use +((?:crate|self|super)::[\w:]{1,200}))/gm,
    )) {
      if (++n > 80) break;
      if (mod) {
        known(posix.join(here, mod), ['.rs', '/mod.rs']);
        continue;
      }
      const [prefix, ...parts] = use.split('::');
      const base = prefix === 'crate' ? crate : prefix === 'super' ? posix.dirname(here) : here;
      if (parts.length > 32) continue;
      while (parts.length && !known(posix.join(base, ...parts), ['.rs', '/mod.rs'])) parts.pop();
    }
    return paths;
  }
  const re =
    /\b(?:from\s*|import\s*(?:\(\s*)?|require\s*\(\s*)["'](\.\.?\/[^"'\r\n\\]{1,300})["']/g;
  let count = 0;
  for (const [, request] of file.text.matchAll(re)) {
    if (++count > 80) break;
    const target = posix.join(posix.dirname(file.path), request);
    // Discovery keeps its original first match and never broadens consent.
    // Inside a validated assignment, review must retain all plausible callers
    // and implementations, including JSX entry points and TS substitutions.
    const base = target.replace(mode === 'review' ? /\.jsx?$/i : /\.js$/i, '');
    for (const guess of [
      target,
      ...['.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.tsx', '/index.js'].map(
        (ext) => base + ext,
      ),
      ...(mode === 'review' ? [base + '/index.jsx'] : []),
    ]) {
      const path = available.get(normalize(guess));
      if (path) {
        paths.add(path);
        if (mode === 'select') break;
      }
    }
  }
  return paths;
}

// Discovery reads locally; only path, size and selection rationale leave this function.
// Keep the original pinned-file allowance separate from automatic selection.
export function discoverSources(
  root: string,
  folders: string[],
  task: string,
  pinned: string[] = [],
  domainPaths: string[] = [],
  index: import('../../packages/contracts/knowledge.ts').KnowledgeFile[] = [],
  fresh?: ReadonlyMap<string, Source>,
) {
  const scopes = validateDiscoveryFolders(root, folders);
  const direct = readSources(root, pinned);
  const files: Selection[] = direct.map(({ path, text }) => ({
    path,
    bytes: Buffer.byteLength(text),
    reason: '직접 지정',
  }));
  let bytes = files.reduce((n, f) => n + f.bytes, 0);
  if (files.length > 8 || bytes > 48 * 1024)
    invalidFile('직접 지정은 8개, 합계 48 KiB까지 가능합니다.');
  let scanned = 0;
  let truncated = false;
  const result = () => ({ paths: files.map((f) => f.path), files, scanned, truncated });
  if (!scopes.length) return result();
  if (typeof task !== 'string') invalidFile('업무 내용을 확인해 주세요.');

  const recent =
    /(?:최근|직전|마지막|최신)\s*(?:커밋|변경)|\b(?:last|latest|recent)\s+commit\b/i.test(task)
      ? lastCommitPaths(root)
      : undefined;
  const terms = keywords(task);
  if (!terms.length && !direct.length && !domainPaths.length) return result();
  // A path in the task is only a ranking hint, never a filesystem argument.
  const mentioned = new Set(
    (
      task
        .slice(0, 8192)
        .replaceAll('\\', '/')
        .match(/[\p{L}\p{M}\p{N}_@+./-]+/gu) ?? []
    )
      .filter((word) => code.test(word))
      .map((word) => normalize(word.replace(/^\.\//, ''))),
  );
  const exact = new Set<string>();
  const selected = new Set(files.map((f) => normalize(f.path)));
  const available = new Map<string, string>();
  const tests = new Map<string, string[]>();
  const entries: { path: string; score: number; domain: boolean }[] = [];
  const translations = terms.flatMap((word) => (aliases.has(word) ? [aliases.get(word)!] : []));
  function hits(text: string) {
    const lower = text.toLowerCase();
    const direct = terms.filter((word) => lower.includes(word)).length;
    if (!translations.length) return direct;
    const identifiers = new Set(
      text
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .toLowerCase()
        .match(/[a-z]+/g),
    );
    return (
      direct + translations.filter((words) => words.some((word) => identifiers.has(word))).length
    );
  }
  for (const path of trackedSources(root)) {
    const key = normalize(path);
    if (!discoveryAllowed(path, scopes)) continue;
    available.set(key, path);
    if (mentioned.has(key)) exact.add(path);
    if (selected.has(key)) continue;
    const name = stem(path);
    if (isTest(path) && name.toLowerCase() !== 'index') {
      const related = tests.get(name.toLowerCase()) ?? [];
      related.push(path);
      tests.set(name.toLowerCase(), related);
    }
    const score = (isTest(path) ? 8 : 12) * hits(name) + 2 * hits(posix.dirname(path));
    const domain = matchesDomainPath(path, domainPaths);
    entries.push({
      path,
      domain,
      score: score + (exact.has(path) ? 2000 : recent?.has(path) ? 1000 : 0),
    });
  }
  // Index data is only a ranking hint. Re-open every candidate under today's allowlist.
  const indexed = new Map(index.map((file) => [file.path, file]));
  const bySymbol = new Set<string>();
  for (const e of entries) {
    const symbols = indexed.get(e.path)?.symbols;
    if (!symbols) continue;
    const found = hits(symbols.join(' '));
    if (found) {
      e.score += found * 9;
      bySymbol.add(e.path);
    }
  }
  const pending = new Map<string, { score: number; reason: string; depth: number }>();
  function offer(path: string, score: number, reason: string, depth: number) {
    if (selected.has(normalize(path)) || score <= (pending.get(path)?.score ?? 0)) return;
    pending.set(path, { score, reason, depth });
  }
  const seen = new Map<string, Source | null>();
  let budget = 6 * 1024 * 1024;
  function read(path: string) {
    if (seen.has(path)) return seen.get(path);
    if (seen.size >= 384 || budget <= 0) {
      truncated = true;
      return null;
    }
    let file: Source | null = null;
    try {
      file = fresh?.get(path) ?? readSources(root, [path])[0];
      budget -= Buffer.byteLength(file.text);
      scanned++;
    } catch {
      // Excluded, unreadable or unsafe candidates are never exposed, even by name.
    }
    seen.set(path, file);
    return file;
  }
  const callers = new Map<string, string[]>();
  function related(file: Source, depth: number) {
    if (depth > 2) return;
    // Keep direct dependencies and relevant tests ahead of broad keyword hits.
    const boost = exact.has(file.path) ? 1500 : 0;
    for (const path of imports(file, available))
      offer(path, boost + 10 - depth, '참조 파일', depth);
    if (!isTest(file.path)) {
      for (const path of (tests.get(stem(file.path).toLowerCase()) ?? []).slice(0, 3))
        offer(path, boost + 12 - depth, '관련 테스트', depth);
    }
    for (const path of (callers.get(file.path) ?? []).slice(0, 4))
      offer(
        path,
        boost + (isTest(path) ? 12 : 7) - depth,
        isTest(path) ? '관련 테스트' : '호출 파일',
        depth,
      );
  }
  // Prefer filename hits even in large repositories. Reserve part of the read budget for
  // dependencies and tests that would otherwise fall outside the first scan.
  const priority = (e: (typeof entries)[number]) => e.score + (e.domain ? 15 : 0);
  entries.sort((x, y) => priority(y) - priority(x) || order(x.path, y.path));
  const fallback: string[] = [];
  const maxFiles = 24;
  // With a precise file reference, spend one selection window on unrelated
  // candidates in large trees. Indexed callers and direct imports still qualify.
  const focused = exact.size > 0 && entries.length > 256 && !recent;
  for (const { path, score, domain } of entries) {
    if (
      seen.size >= 256 ||
      budget <= 2 * 1024 * 1024 ||
      (focused && seen.size >= maxFiles && !score && !domain)
    ) {
      truncated = true;
      break;
    }
    const file = read(path);
    if (!file) continue;
    const count = hits(file.text);
    if (domain && !score && !count && fallback.length < 3) fallback.push(path);
    if (score || count)
      offer(
        path,
        score + count * 3 + (domain ? 15 : 0),
        recent?.has(path)
          ? '최근 커밋에서 변경'
          : bySymbol.has(path)
            ? '선언 심볼 일치'
            : domain
              ? '도메인·업무 일치'
              : score
                ? count
                  ? '경로·본문 일치'
                  : '경로 일치'
                : '본문 일치',
        0,
      );
    for (const target of imports(file, available)) {
      const linked = callers.get(target) ?? [];
      linked.push(path);
      callers.set(target, linked);
    }
  }
  // Include likely affected callers and tests even when the normal text scan
  // ran out of its per-request read budget. No new file permissions are granted.
  for (const file of index) {
    if (!available.has(normalize(file.path))) continue;
    for (const target of file.imports) {
      if (!available.has(normalize(target))) continue;
      const linked = callers.get(target) ?? [];
      if (!linked.includes(file.path)) linked.push(file.path);
      callers.set(target, linked);
    }
  }
  if (!pending.size && !direct.length)
    for (const path of fallback) offer(path, 1, '도메인 경로 일치', 0);
  for (const file of direct) related(file, 1);
  while (pending.size && files.length < maxFiles) {
    const [path, { reason, depth }] = [...pending.entries()].sort(
      ([a, x], [b, y]) => y.score - x.score || order(a, b),
    )[0];
    pending.delete(path);
    const file = read(path);
    if (!file) continue;
    const size = Buffer.byteLength(file.text);
    if (bytes + size > 96 * 1024) {
      truncated = true;
      continue;
    }
    files.push({ path, bytes: size, reason });
    bytes += size;
    selected.add(normalize(path));
    related(file, depth + 1);
  }
  if (pending.size) truncated = true;
  return result();
}
