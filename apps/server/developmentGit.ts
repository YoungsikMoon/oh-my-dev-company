import { productName } from '../../packages/contracts/product.ts';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  copyFileSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  mkdtempDisposableSync,
  openSync,
  readdirSync,
  statfsSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import {
  checkedPath,
  localRoot,
  readSources,
  reserved,
  sensitive,
  textFile,
} from './inventory-files.ts';
import { reject } from './projects.ts';

const windows = process.platform === 'win32';
const devNull = windows ? 'NUL' : '/dev/null';
const gitExe = windows ? 'C:\\Program Files\\Git\\cmd\\git.exe' : '/usr/bin/git';
const env = {
  SystemRoot: process.env.SystemRoot,
  PATH: windows ? 'C:\\Windows\\System32' : '/usr/bin:/bin',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: devNull,
  GIT_ATTR_NOSYSTEM: '1',
  GIT_OPTIONAL_LOCKS: '0',
  GIT_LITERAL_PATHSPECS: '1',
  GIT_TERMINAL_PROMPT: '0',
  GIT_NO_REPLACE_OBJECTS: '1',
  GIT_NO_LAZY_FETCH: '1',
  GIT_ALLOW_PROTOCOL: '',
  GIT_AUTHOR_NAME: productName,
  GIT_AUTHOR_EMAIL: 'office@localhost',
  GIT_COMMITTER_NAME: productName,
  GIT_COMMITTER_EMAIL: 'office@localhost',
};
const mib = 1024 * 1024;
const maxSnapshot = 256 * mib;
const heavyGit = new Set([
  'ls-tree',
  'rev-list',
  'pack-objects',
  'index-pack',
  'checkout',
  'checkout-index',
  'status',
  'diff-files',
]);
const changed = '저장소 또는 검토한 변경 내용이 달라졌습니다. 다시 확인해 주세요.';
const unsupported = '일반 로컬 Git 저장소와 안전한 추적 파일만 사용할 수 있습니다.';

type GitIO = {
  input?: Buffer;
  stdin?: number;
  stdout?: number;
  maxBuffer?: number;
  index?: string;
};
function git(cwd: string, args: string[], io: GitIO = {}) {
  const result = spawnSync(
    gitExe,
    [
      '-c',
      'core.hooksPath=' + devNull,
      '-c',
      'core.fsmonitor=false',
      '-c',
      'gc.auto=0',
      '-c',
      'maintenance.auto=false',
      '-c',
      'submodule.recurse=false',
      '-c',
      'core.protectNTFS=true',
      ...(windows ? ['-c', 'core.longpaths=true'] : []),
      '-c',
      'core.quotePath=false',
      ...args,
    ],
    {
      cwd,
      env: io.index ? { ...env, GIT_INDEX_FILE: io.index } : env,
      input: io.input,
      stdio: [io.stdin ?? 'pipe', io.stdout ?? 'pipe', 'pipe'],
      maxBuffer: io.maxBuffer ?? 16 * mib,
      windowsHide: true,
      timeout: heavyGit.has(args[0]) ? 120_000 : 15_000,
    },
  );
  if (result.error || result.status !== 0)
    reject(
      '로컬 Git 작업을 완료할 수 없습니다. Git 설치, 잠금과 저장소 상태를 확인해 주세요.',
      409,
    );
  return result.stdout;
}
function query(dir: string, ...args: string[]) {
  return git(dir, args).toString('utf8').trimEnd();
}
function oid(value: string) {
  if (!/^[0-9a-f]{40}$/.test(value)) reject(unsupported);
  return value;
}
function guarded<T>(operation: () => T) {
  try {
    return operation();
  } catch (error) {
    if (error instanceof Error && 'statusCode' in error) throw error;
    reject('작업 공간의 경로, 용량과 접근 권한을 확인해 주세요.', 409);
  }
}
function repository(dir: string) {
  const cwd = localRoot(dir);
  for (const path of ['.git', '.git/objects', '.git/refs', '.git/refs/heads']) {
    if (!checkedPath(cwd, path, true)) reject(unsupported);
  }
  for (const path of [
    '.git/objects/info',
    '.git/objects/pack',
    '.git/info',
    '.git/logs',
    '.git/logs/refs',
    '.git/logs/refs/heads',
  ])
    checkedPath(cwd, path, true);
  for (const path of ['.git/config', '.git/HEAD']) if (!checkedPath(cwd, path)) reject(unsupported);
  for (const path of [
    'index',
    'packed-refs',
    'objects/info/alternates',
    'info/grafts',
    'commondir',
    // The worktreeConfig flag alone is inert. Never load a second, unchecked config.
    'config.worktree',
    'MERGE_HEAD',
    'rebase-merge',
    'rebase-apply',
    'CHERRY_PICK_HEAD',
    'REVERT_HEAD',
    'sequencer',
  ]) {
    const file = join(cwd, '.git', path);
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (stat && (!['index', 'packed-refs'].includes(path) || !stat.isFile() || stat.nlink !== 1))
      reject(unsupported);
  }
  // Project-local filters and config includes can start commands even during status.
  const names = query(
    cwd,
    'config',
    '--file',
    '.git/config',
    '--no-includes',
    '--name-only',
    '--list',
  );
  if (
    /^(?:include(?:if)?\.|extensions\.(?!worktreeconfig$)|filter\.|core\.(?:worktree|sparsecheckout|alternateRefsCommand|excludesFile|attributesFile)|branch\..*\.mergeoptions|remote\..*\.promisor)/im.test(
      names,
    )
  )
    reject(unsupported);
  return cwd;
}
// Fixed metadata projection for an explicit preview. Never enumerate the rest of
// the repository, follow renames, or expose author, subject, raw diff or branch.
export function skillGitSummary(root: string, paths: string[]) {
  return guarded(() => {
    if (!paths.length || paths.length > 8) reject(unsupported);
    const dir = repository(root);
    for (const path of paths) {
      if (
        path.length > 512 ||
        /[:*?"<>|\x00-\x1f\x7f\\]/.test(path) ||
        sensitive(path) ||
        path.split('/').some((part) => !part || part.startsWith('.') || reserved.test(part))
      )
        reject(unsupported);
      // A missing registered file can be a tracked deletion.
      checkedPath(dir, path);
    }
    const head = oid(query(dir, 'rev-parse', '--verify', 'HEAD'));
    const parts = git(
      dir,
      [
        'diff',
        '--raw',
        '--numstat',
        '-z',
        '--no-color',
        '--no-renames',
        '--no-ext-diff',
        '--no-textconv',
        '--ignore-submodules=all',
        head,
        '--',
        ...paths,
      ],
      { maxBuffer: 64 * 1024 },
    )
      .toString('utf8')
      .split('\0')
      .filter(Boolean);
    const statuses = new Map<string, string>();
    const labels: Record<string, string> = { A: '추가', M: '수정', D: '삭제', T: '형식 변경' };
    while (parts[0]?.startsWith(':')) {
      const status = / ([AMDT])$/.exec(parts.shift()!)?.[1];
      const path = parts.shift();
      if (!status || !path || !paths.includes(path) || statuses.has(path)) reject(unsupported);
      statuses.set(path, labels[status]);
    }
    const rows = parts.map((part) => {
      const match = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(part);
      if (!match || !statuses.has(match[3])) reject(unsupported);
      const [, plus, minus, path] = match;
      const label = statuses.get(path);
      statuses.delete(path);
      return (
        label + ' · ' + path + (plus === '-' ? ' (바이너리)' : ' (+' + plus + ' −' + minus + ')')
      );
    });
    if (statuses.size) reject(unsupported);
    return [
      'Git HEAD ' + head.slice(0, 12) + ' 대비 지정 파일 변경',
      ...(rows.length ? rows : ['추적 파일 변경 없음']),
    ].join('\n');
  });
}

export function lastCommitPaths(root: string) {
  return guarded(
    () =>
      new Set(
        query(
          repository(root),
          'diff-tree',
          '--root',
          '--diff-merges=first-parent',
          '--no-commit-id',
          '-r',
          '--no-renames',
          '--name-only',
          '--no-ext-diff',
          '--no-textconv',
          '--diff-filter=AM',
          '-z',
          'HEAD',
        )
          .split('\0')
          .filter(Boolean),
      ),
  );
}

// Bind automatic delivery to the physical repository and checked-out branch at submission.
export function originalTarget(root: string) {
  return guarded(() => {
    const dir = repository(root);
    const repo = lstatSync(join(dir, '.git'), { bigint: true });
    const branch = query(dir, 'symbolic-ref', '--quiet', '--short', 'HEAD').trim();
    if (!branch || !repo.isDirectory() || !repo.ino) reject(unsupported);
    return {
      branch,
      head: oid(query(dir, 'rev-parse', '--verify', 'HEAD').trim()),
      identity: [repo.dev, repo.ino, repo.birthtimeNs].join(':'),
    };
  });
}
export function sourceCommit(root: string) {
  return guarded(() => oid(query(repository(root), 'rev-parse', '--verify', 'HEAD').trim()));
}
export function trackedSources(root: string): string[] {
  return guarded(() => {
    const entries = query(repository(root), 'ls-tree', '-r', '-z', 'HEAD');
    return entries.split('\0').flatMap((line) => {
      const path = /^100(?:644|755) blob [0-9a-f]{40}\t([^\u0000-\u001f\u007f\ufffd\\]+)$/.exec(
        line,
      )?.[1];
      return path ? [path] : [];
    });
  });
}

function clean(
  dir: string,
  paths: string[],
  scope: 'selected' | 'review' | 'all' = 'all',
  allowEmpty = false,
) {
  const files = readSources(dir, paths, true).map((f) => f.path);
  if (!files.length && !allowEmpty) reject('개발할 파일을 선택해 주세요.');
  const index = query(dir, 'ls-files', '-v', '-z').split('\0').filter(Boolean);
  if (
    index.some((line) => !line.startsWith('H ')) ||
    files.some((path) => !index.includes('H ' + path))
  )
    reject(unsupported);
  const status = query(
    dir,
    'status',
    '--porcelain=v2',
    '--branch',
    '--no-ahead-behind',
    '--ignore-submodules=all',
    '--untracked-files=all',
    ...(scope === 'review' ? ['--ignored=matching'] : []),
    '-z',
    // Only committed files are copied. The original must still be clean at approval.
    ...(scope === 'selected' ? ['--no-renames', '--', ...files] : []),
  )
    .split('\0')
    .filter(Boolean);
  if (status.some((line) => !line.startsWith('# ')))
    reject(
      scope === 'selected'
        ? '선택한 파일에 커밋하지 않은 변경이 있습니다. 먼저 해당 파일을 정리해 주세요.'
        : '커밋하지 않은 변경이 있습니다. 먼저 저장소 상태를 정리해 주세요.',
      409,
    );
  const base = oid(status.find((s) => s.startsWith('# branch.oid '))?.slice(13) ?? '');
  const branch = status.find((s) => s.startsWith('# branch.head '))?.slice(14);
  if (!branch || branch === '(detached)') reject('현재 작업할 Git 브랜치를 확인해 주세요.', 409);
  return { base, branch };
}

// Read only the local, verified repository. A branch switch is significant even
// if the selected files and HEAD still happen to match.
export function assertRepairBase(root: string, paths: string[], commit: string, branch: string) {
  guarded(() => {
    const current = clean(repository(root), paths, 'selected');
    if (current.base !== commit || current.branch !== branch) reject(changed, 409);
  });
}

// Transfer objects by value. Neither side runs a transport, shares objects or creates a remote.
function transfer(from: string, to: string, commit: string, parent?: string) {
  const revisions = parent ? [commit, '^' + parent] : ['--no-walk', commit];
  const ids = git(from, ['rev-list', '--objects', '--no-object-names', ...revisions]);
  // Even on approval, spool in the private copy. Pack bytes never enter Node's buffers.
  const spool = mkdtempDisposableSync(join(parent ? from : to, '.git', 'transfer-'));
  try {
    const path = join(spool.path, 'transfer.pack');
    const output = openSync(path, 'wx', 0o600);
    try {
      git(from, ['pack-objects', '--stdout', '--threads=1'], { input: ids, stdout: output });
      const before = fstatSync(output);
      if (!before.size || before.size > maxSnapshot + 4 * mib) reject(unsupported);
      const input = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      try {
        const file = fstatSync(input);
        if (
          !file.isFile() ||
          file.nlink !== 1 ||
          file.dev !== before.dev ||
          file.ino !== before.ino
        )
          reject(unsupported);
        git(to, ['index-pack', '--stdin', '--fsck-objects'], { stdin: input });
      } finally {
        closeSync(input);
      }
    } finally {
      closeSync(output);
    }
  } finally {
    spool.remove();
  }
}
function identity(root: string, base: string, branch: string, paths: string[]) {
  return createHash('sha256')
    .update(JSON.stringify([root, base, branch, paths]))
    .digest('hex');
}
function checkSnapshot(dir: string, revision: string, volume: string, includePack: boolean) {
  const tree = query(dir, 'ls-tree', '-r', '-l', '-z', oid(revision)).split('\0').filter(Boolean);
  let bytes = 0;
  for (const entry of tree) {
    const match = /^100(?:644|755) blob [0-9a-f]{40} +(\d+)\t/.exec(entry);
    if (!match) reject(unsupported);
    bytes += Number(match[1]);
  }
  if (bytes > maxSnapshot || tree.length > 20_000)
    reject('저장소가 개발 작업 공간 한도(256 MiB, 2만 파일)를 초과했습니다.');
  // Reserve for pack + index-pack or checkout + pack, plus per-file allocation.
  const { bavail, bsize } = statfsSync(volume);
  if (bavail * bsize < bytes * (includePack ? 2 : 1) + 4096 * tree.length + 8 * mib)
    reject('격리 작업 공간을 만들 디스크의 여유 공간이 부족합니다.', 409);
}

export function prepareWorkspace(root: string, dir: string, paths: string[]) {
  return guarded(() => {
    root = repository(root);
    const target = join(localRoot(dirname(dir)), basename(dir));
    const rel = relative(root, target);
    if (
      !isAbsolute(dir) ||
      !rel ||
      (!isAbsolute(rel) && !rel.startsWith('..' + sep)) ||
      lstatSync(target, { throwIfNoEntry: false })
    )
      reject(unsupported);
    const { base, branch } = clean(root, paths, 'selected');
    checkSnapshot(root, base, dirname(target), true);
    mkdirSync(target, { mode: 0o700 });
    dir = localRoot(target);
    git(dir, ['init', '--quiet', '--template=', '--initial-branch=office', '.']);
    transfer(root, dir, base);
    writeFileSync(join(dir, '.git', 'shallow'), base + '\n', { flag: 'wx' });
    writeFileSync(join(dir, '.git', 'office-source'), identity(root, base, branch, paths), {
      flag: 'wx',
    });
    git(dir, ['checkout', '--quiet', '-b', 'review', base]);
    if (clean(dir, paths, 'review').base !== base) reject(changed, 409);
    return { base, branch };
  });
}

// A misplaced path must never let inspection stage changes in the user's index.
function reviewCopy(dir: string, base: string) {
  const copy = repository(dir);
  if (
    textFile(copy, '.git/shallow', 64) !== oid(base) + '\n' ||
    !/^[0-9a-f]{64}$/.test(textFile(copy, '.git/office-source', 128) ?? '')
  )
    reject(changed, 409);
  return copy;
}

// Run project checks on the inspected index, never on the editable worktree or the original.
export function checkoutCheckTree(
  dir: string,
  base: string,
  tree: string,
  destination: string,
): void {
  checkoutCheckCopy(dir, base, destination, { kind: 'candidate', tree });
}

// Diagnose a failed suite against the exact base in a separate sandbox.
// Reconstruct its index locally, without changing the review index or HEAD.
export function checkoutCheckBase(dir: string, base: string, destination: string): void {
  checkoutCheckCopy(dir, base, destination, { kind: 'base' });
}

function checkoutCheckCopy(
  dir: string,
  base: string,
  destination: string,
  request: { kind: 'base' } | { kind: 'candidate'; tree: string },
) {
  guarded(() => {
    dir = reviewCopy(dir, base);
    const tree =
      request.kind === 'base'
        ? oid(query(dir, 'rev-parse', '--verify', base + '^{tree}'))
        : oid(request.tree);
    const target = localRoot(destination);
    const rel = relative(dir, target);
    if (!rel || (!isAbsolute(rel) && !rel.startsWith('..' + sep)) || readdirSync(target).length)
      reject(unsupported);
    const inspected = checkedPath(dir, '.git/index');
    if (!inspected) reject(changed, 409);
    // Keep checkout-index bound to one snapshot even if the review index changes concurrently.
    const temp = mkdtempDisposableSync(join(target, '.office-index-'));
    try {
      const index = join(temp.path, 'index');
      if (request.kind === 'base') git(dir, ['read-tree', tree], { index });
      else copyFileSync(inspected, index, constants.COPYFILE_EXCL);
      if (git(dir, ['write-tree'], { index }).toString('ascii').trim() !== oid(tree))
        reject(changed, 409);
      checkSnapshot(dir, tree, target, false);
      const prefix = (windows ? target.replaceAll('\\', '/') : target) + '/';
      git(dir, ['checkout-index', '--all', '--ignore-skip-worktree-bits', '--prefix=' + prefix], {
        index,
      });
    } finally {
      temp.remove();
    }
  });
}

// Do not feed missing paths back into readSources. A deletion must still
// correspond to an exact tracked path in both the selection and the base tree.
function surviving(dir: string, paths: string[], added: string[], removed: string[]) {
  const selected = paths.map((p) => p.replaceAll('\\', '/'));
  if (
    removed.length > 4 ||
    added.length > 4 ||
    new Set(removed).size !== removed.length ||
    new Set(added).size !== added.length ||
    removed.some((p) => !selected.includes(p) || checkedPath(dir, p)) ||
    added.some((p) => selected.includes(p))
  )
    reject(changed, 409);
  return [...selected.filter((p) => !removed.includes(p)), ...added];
}

function difference(
  dir: string,
  base: string,
  tree: string,
  paths: string[],
  added: string[],
  removed: string[],
) {
  const args = ['diff', '--no-renames', '--no-ext-diff', '--no-textconv'];
  const raw = query(dir, ...args, '--raw', '-z', '--no-abbrev', oid(base), oid(tree), '--').split(
    '\0',
  );
  const allowed = paths.map((p) => p.replaceAll('\\', '/'));
  const pending = new Set(added);
  const deletions = new Set(removed);
  for (let i = 0; i < raw.length - 1; i += 2) {
    if (/^:100644 000000 [a-f0-9]{40} 0{40} D$/.test(raw[i]) && deletions.delete(raw[i + 1]))
      continue;
    if (/^:000000 100644 0{40} [a-f0-9]{40} A$/.test(raw[i]) && pending.delete(raw[i + 1]))
      continue;
    if (
      !/^:(100(?:644|755)) \1 [a-f0-9]{40} [a-f0-9]{40} M$/.test(raw[i]) ||
      !allowed.includes(raw[i + 1])
    )
      reject('선택한 기존 파일의 내용만 수정할 수 있습니다.', 409);
  }
  if (pending.size || deletions.size) reject(changed, 409);
  if (!raw[0]) reject('검토할 변경 내용이 없습니다.', 409);
  const diff = git(dir, [...args, '--no-color', '--text', '--full-index', base, tree, '--'], {
    maxBuffer: 256 * 1024,
  });
  return new TextDecoder('utf-8', { fatal: true }).decode(diff);
}
export function inspectWorkspace(
  dir: string,
  base: string,
  paths: string[],
  expectedHead = base,
  added: string[] = [],
  removed: string[] = [],
) {
  return guarded(() => {
    dir = reviewCopy(dir, base);
    const selected = readSources(dir, surviving(dir, paths, added, removed), true).map(
      (f) => f.path,
    );
    if (
      (!selected.length && !removed.length) ||
      query(dir, 'rev-parse', 'HEAD') !== oid(expectedHead)
    )
      reject(changed, 409);
    if (selected.length) git(dir, ['add', '--', ...selected]);
    if (removed.length) git(dir, ['update-index', '--remove', '--', ...removed]);
    const tree = oid(query(dir, 'write-tree'));
    const diff = difference(dir, base, tree, paths, added, removed);
    // All tracked changes must be staged and there must be no extra files.
    if (query(dir, 'diff-files', '--name-only', '-z') || query(dir, 'ls-files', '--others', '-z'))
      reject(changed, 409);
    return { tree, diff };
  });
}
// QA rework replaces only the private candidate. The reviewed commit always has one original parent.
export function commitWorkspace(
  dir: string,
  base: string,
  tree: string,
  paths: string[],
  expectedHead = base,
  message = 'omdc: 검토용 변경 기록',
  added: string[] = [],
  removed: string[] = [],
) {
  return guarded(() => {
    if (inspectWorkspace(dir, base, paths, expectedHead, added, removed).tree !== oid(tree))
      reject(changed, 409);
    const commit = oid(query(dir, 'commit-tree', tree, '-p', base, '-m', message));
    git(dir, ['update-ref', 'HEAD', commit, expectedHead]);
    return commit;
  });
}
export function verifyWorkspace(
  dir: string,
  base: string,
  commit: string,
  tree: string,
  paths: string[],
  added: string[] = [],
  removed: string[] = [],
) {
  return verifiedChange(dir, base, commit, tree, paths, added, removed).diff;
}
export function verifiedChange(
  dir: string,
  base: string,
  commit: string,
  tree: string,
  paths: string[],
  added: string[] = [],
  removed: string[] = [],
) {
  return guarded(() => {
    dir = reviewCopy(dir, base);
    const current = clean(dir, surviving(dir, paths, added, removed), 'review', !!removed.length);
    const record = query(dir, 'cat-file', 'commit', oid(commit));
    if (
      current.base !== oid(commit) ||
      current.branch !== 'review' ||
      !record.startsWith('tree ' + oid(tree) + '\nparent ' + oid(base) + '\nauthor ')
    )
      reject(changed, 409);
    const separator = record.indexOf('\n\n');
    return {
      diff: difference(dir, base, tree, paths, added, removed),
      commitMessage: separator < 0 ? undefined : record.slice(separator + 2),
    };
  });
}
export function applyWorkspace(
  root: string,
  dir: string,
  base: string,
  branch: string,
  commit: string,
  tree: string,
  paths: string[],
  added: string[] = [],
  removed: string[] = [],
  confirmOnly = false,
) {
  guarded(() => {
    root = repository(root);
    dir = localRoot(dir);
    verifyWorkspace(dir, base, commit, tree, paths, added, removed);
    if (textFile(dir, '.git/office-source', 128) !== identity(root, base, branch, paths))
      reject(changed, 409);
    // A successful merge may have preceded a lost acknowledgement. Confirm
    // the reviewed survivor set instead of trying to read deleted files.
    const applied = query(root, 'rev-parse', 'HEAD') === commit;
    const current = applied
      ? clean(root, surviving(root, paths, added, removed), 'all', !!removed.length)
      : clean(root, paths);
    if (current.branch !== branch || current.base !== (applied ? commit : base))
      reject(changed, 409);
    if (applied) return;
    if (confirmOnly) reject(changed, 409);
    // An ignored file may have appeared after QA. Never let Git replace it.
    for (const path of added)
      if (checkedPath(root, path))
        reject('원본에 같은 경로의 파일이 있습니다. 다시 검토하세요.', 409);
    transfer(dir, root, commit, base);
    const latest = clean(root, paths);
    if (latest.base !== base || latest.branch !== branch || added.some((p) => checkedPath(root, p)))
      reject(changed, 409);
    git(root, [
      'merge',
      '--ff-only',
      '--no-autostash',
      '--no-overwrite-ignore',
      '--no-edit',
      '--no-stat',
      '--no-verify-signatures',
      '--no-gpg-sign',
      commit,
    ]);
    const final = clean(root, surviving(root, paths, added, removed), 'all', !!removed.length);
    if (final.base !== commit || final.branch !== branch)
      reject(
        '반영 후 커밋과 브랜치가 승인 범위와 달라졌습니다. 다시 시도하기 전에 원본을 확인하세요.',
        409,
      );
  });
}
