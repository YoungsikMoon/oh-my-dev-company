import { constants, lstatSync, readlinkSync, realpathSync } from 'node:fs';
import { copyFile, lstat, mkdir, readdir, statfs, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { checkedPath, localRoot } from './inventory-files.ts';

export class CheckFailure extends Error {}
export class CheckExecutionFailure extends CheckFailure {}

const host = 'x86_64-pc-windows-gnu';
const pythonPackages = [
  'pytest',
  '_pytest',
  'py.py',
  'colorama',
  'iniconfig',
  'packaging',
  'pluggy',
  'pygments',
];
type Tool = 'python' | 'rust';

function inside(parent: string, path: string) {
  const rel = relative(parent, path);
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep);
}

const siteDir = 'Lib/site-packages';
const versions = ['313', '312', '311'];
const gnu = 'lib/rustlib/' + host;
const linker = gnu + '/bin/self-contained/ld.exe';

function candidates(tool: Tool, home: string) {
  if (tool === 'rust')
    return [process.env.RUSTUP_HOME, join(home, '.rustup')]
      .filter((p): p is string => !!p && /^[a-z]:[\\/]/i.test(p))
      .map((p) => join(p, 'toolchains', 'stable-' + host));
  return [
    ...versions.flatMap((v) => [
      join(home, 'AppData', 'Local', 'Programs', 'Python', 'Python' + v),
      join('C:\\Program Files', 'Python' + v),
      join(home, 'scoop', 'apps', 'python' + v, 'current'),
    ]),
    join(home, 'scoop', 'apps', 'python', 'current'),
  ];
}

function distribution(tool: Tool, candidate: string, home: string, exclude: string[]) {
  const blocked = (p: string) => exclude.some((e) => inside(e, p) || inside(p, e));
  // No redirected tools except Scoop's current -> sibling version and
  // matching persist mapping. Validate both targets before following them.
  if (blocked(candidate)) return;
  const app = basename(dirname(candidate));
  const scoop = !relative(candidate, join(home, 'scoop', 'apps', app, 'current'));
  let root = candidate;
  if (scoop) {
    localRoot(dirname(candidate));
    if (lstatSync(candidate).isSymbolicLink()) {
      root = readlinkSync(candidate);
      if (relative(dirname(candidate), dirname(root)) || !/^3\.1[123]\.\d+$/.test(basename(root)))
        return;
    }
  }
  root = localRoot(root);
  if (blocked(root)) return;
  if (tool === 'rust') {
    if (
      ['bin/cargo.exe', 'bin/rustc.exe', 'bin/rustdoc.exe', linker].every((p) =>
        checkedPath(root, p),
      )
    )
      return { root, site: undefined };
    return;
  }
  if (
    !checkedPath(root, 'python.exe') ||
    !checkedPath(root, 'Lib/os.py') ||
    !versions.some((v) => checkedPath(root, 'python' + v + '.dll'))
  )
    return;
  let site = join(root, siteDir);
  if (scoop && lstatSync(site).isSymbolicLink()) {
    const persist = join(home, 'scoop', 'persist', app, siteDir);
    if (relative(persist, readlinkSync(site))) return;
    site = persist;
  }
  site = localRoot(site);
  if (blocked(site)) return;
  if (!pythonPackages.every((p) => checkedPath(site, p === 'py.py' ? p : p + '/__init__.py')))
    return;
  return { root, site };
}

// Probe fixed local SDK layouts. PATH, workspace files and shell config
// never select the executable. Nothing is run by the availability probe.
function find(tool: Tool, exclude: string[] = []) {
  if (process.platform !== 'win32') return;
  for (const path of candidates(tool, homedir())) {
    try {
      const sdk = distribution(tool, path, homedir(), exclude);
      if (sdk) return sdk;
    } catch {
      /* Missing or redirected tools are unavailable. */
    }
  }
}

// Multiple cards can request availability in one refresh. Cache display
// flags briefly, never the selected path or permission to execute it.
let display: { until: number; python: boolean; rust: boolean } | undefined;
export function inspectRuntimes() {
  const now = performance.now();
  if (!display || now >= display.until)
    display = { until: now + 2000, python: !!find('python'), rust: !!find('rust') };
  return { python: display.python, rust: display.rust };
}

// Copy a fixed compiler/stdlib subset into the read-only sandbox. No CARGO_HOME,
// global Python site hooks, user packages, credentials or executable shims.
function allowed(tool: Tool, path: string) {
  const parts = path.split('/');
  if (
    parts.includes('__pycache__') ||
    parts.includes('.git') ||
    parts.includes('test') ||
    parts.some((p) => /^\.env(?:\.|$)/i.test(p))
  )
    return false;
  if (tool === 'python') {
    if (parts[1]?.toLowerCase() === 'site-packages')
      return parts.length === 2 || pythonPackages.includes(parts[2]);
    return (
      ['Lib', 'DLLs'].includes(parts[0]) ||
      /^(python\.exe|python3(?:11|12|13)?\.dll|vcruntime140(?:_1)?\.dll)$/i.test(path)
    );
  }
  const target = gnu;
  if (['bin', 'lib', 'lib/rustlib', target, target + '/bin', target + '/lib'].includes(path))
    return true;
  return (
    path.startsWith(target + '/lib/') ||
    path === target + '/bin/self-contained' ||
    path === linker ||
    /^bin\/(?:cargo\.exe|rustc\.exe|rustdoc\.exe|[\w.-]+\.dll)$/i.test(path)
  );
}

const pythonCheck = `import json, os, sys
runtime = os.path.dirname(sys.executable)
with open(os.path.join(runtime, 'checkedPaths.json'), encoding='utf-8') as paths:
    for path in json.load(paths):
        try:
            with open(path, 'rb') as source:
                compile(source.read(), path, 'exec', dont_inherit=True)
        except (SyntaxError, ValueError):
            sys.exit(91)
sys.path.append(os.path.join(runtime, 'Lib', 'site-packages'))
import pytest
sys.path.extend([os.getcwd(), os.path.join(os.getcwd(),'src')])
class Results:
    def __init__(self):
        self.files = []
    def pytest_runtest_logreport(self, report):
        if report.when == 'call' and report.passed:
            self.files.append(report.nodeid.split('::',1)[0])
collector = Results()
code = pytest.main(['-q', '-p', 'no:cacheprovider', '-o', 'addopts=', '--confcutdir=.', '.'], plugins=[collector])
if not code:
    print('OMDC_PYTEST=' + json.dumps(collector.files))
sys.exit(code)
`;

export async function installRuntime(
  tool: Tool,
  dir: string,
  exclude: string[],
  signal: AbortSignal,
) {
  const source = find(tool, exclude);
  if (!source)
    throw new CheckFailure(
      tool === 'python'
        ? '미검증 · Python 3.11~3.13과 pytest 설치를 확인하세요.'
        : '미검증 · Rust stable Windows GNU 도구 모음을 확인하세요.',
    );
  const locate = (path: string) =>
    source.site && (path === 'Lib/site-packages' || path.startsWith('Lib/site-packages/'))
      ? join(source.site, path.slice('Lib/site-packages/'.length))
      : join(source.root, path);
  const { bavail, bsize } = await statfs(dir);
  let remaining = Math.min(2 * 1024 * 1024 * 1024, bavail * bsize - 256 * 1024 * 1024);
  let count = 0;
  const todo = [''];
  const dest = join(dir, tool);
  await mkdir(dest);
  while (todo.length) {
    const folder = todo.pop()!;
    const files = await readdir(locate(folder));
    for (let i = 0; i < files.length; i += 12) {
      signal.throwIfAborted();
      const batch = await Promise.allSettled(
        files.slice(i, i + 12).map(async (file) => {
          const path = folder ? folder + '/' + file : file;
          if (!allowed(tool, path)) return;
          const src = locate(path);
          const dst = join(dest, path);
          const info = await lstat(src);
          if (tool === 'python' && info.isFile() && !/\.(?:py|pyd|dll|exe)$/i.test(file)) return;
          if (
            (!info.isFile() && !info.isDirectory()) ||
            info.isSymbolicLink() ||
            (info.isFile() && info.nlink !== 1) ||
            relative(src, realpathSync.native(src)) !== ''
          )
            throw new CheckFailure('미검증 · 언어 검사 도구에 지원하지 않는 링크가 있습니다.');
          remaining -= info.size + 4096;
          if (++count > 180000 || remaining < 0)
            throw new CheckFailure('미검증 · 언어 검사 도구 크기와 디스크 여유 공간을 확인하세요.');
          if (info.isDirectory()) {
            await mkdir(dst);
            todo.push(path);
          } else await copyFile(src, dst, constants.COPYFILE_EXCL);
        }),
      );
      const failed = batch.find((r) => r.status === 'rejected');
      if (failed) throw failed.reason;
    }
  }
  if (tool === 'python') await writeFile(join(dest, 'check.py'), pythonCheck, { flag: 'wx' });
}

// Test output is untrusted. Only aggregate, bounded counts leave this module.
export function pytestPasses(raw: string, required: string[]) {
  let files: unknown;
  try {
    files = JSON.parse(raw);
  } catch {}
  if (
    !Array.isArray(files) ||
    !files.length ||
    files.some(
      (f) =>
        typeof f !== 'string' ||
        !f ||
        f.split('/').some((p: string) => !p || p === '.' || p === '..' || /[\\:\r\n]/.test(p)),
    ) ||
    required.some((f) => !files.includes(f))
  )
    throw new CheckExecutionFailure('pytest 검사 미실행 또는 선택한 테스트 누락입니다.');
  return files.length;
}

export function cargoPasses(
  raw: string,
  cwd = '',
  required: string[] = [],
  inlineTests: string[] = [],
) {
  const pending = new Map<string, number>();
  for (const name of inlineTests) pending.set(name, (pending.get(name) ?? 0) + 1);
  // Cargo can exclude integration tests via autotests or default-members.
  // Only direct test crates have independent executable artifacts. Modules
  // such as tests/common/mod.rs are not standalone test binaries.
  const suites = new Set(
    required
      .filter((file) => /^tests\/[^/]+(?:\.rs|\/main\.rs)$/i.test(file))
      .map((file) => join(cwd, file).toLowerCase()),
  );
  let passed = 0,
    built = false;
  for (const line of raw.split(/\r?\n/)) {
    if (line.startsWith('{')) {
      try {
        const message = JSON.parse(line);
        if (message?.reason === 'build-finished') built = message.success === true;
        if (
          message?.reason === 'compiler-artifact' &&
          message.profile?.test === true &&
          typeof message.executable === 'string' &&
          !!message.executable &&
          Array.isArray(message.target?.kind) &&
          message.target.kind.includes('test') &&
          typeof message.target.src_path === 'string' &&
          isAbsolute(message.target.src_path)
        )
          suites.delete(join(message.target.src_path).toLowerCase());
      } catch {}
    }
    const matched = /^test (\S+)(?: - should panic)? \.\.\. ok$/.exec(line);
    const name = matched?.[1].split('::').at(-1);
    if (name && pending.has(name)) {
      const remaining = pending.get(name)! - 1;
      if (remaining) pending.set(name, remaining);
      else pending.delete(name);
    }
    const result = /^test result: ok\. (\d+) passed; (\d+) failed;/.exec(line);
    if (!result) continue;
    if (result[2] !== '0') throw new CheckExecutionFailure('Cargo 테스트 실패입니다.');
    passed += Number(result[1]);
  }
  if (pending.size)
    throw new CheckExecutionFailure(
      'Cargo 검사에서 기존 Rust 테스트의 통과를 확인하지 못했습니다.',
    );
  if (suites.size)
    throw new CheckExecutionFailure('Cargo 검사에서 선택한 통합 테스트가 빠졌습니다.');
  if (!built || passed < 1 || passed < inlineTests.length || !Number.isSafeInteger(passed))
    throw new CheckExecutionFailure('Cargo 빌드 또는 통과한 테스트가 확인되지 않습니다.');
  return passed;
}
