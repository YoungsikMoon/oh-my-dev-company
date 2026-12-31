import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { copyFile, lstat, mkdir, readdir, rm, statfs } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkedPath, localRoot } from './inventory-files.ts';
import { runtime } from './runtimePaths.ts';
import {
  CheckFailure,
  CheckExecutionFailure,
  installRuntime,
  cargoPasses,
  pytestPasses,
} from './languageRuntimes.ts';
export { CheckFailure };
export type { CheckBox };

const helper = runtime.helper;
const system = 'C:\\Windows';
const system32 = join(system, 'System32');
const minFree = 256 * 1024 * 1024;
const maxOutput = 8 * 1024 * 1024;
const maxTime = 5 * 60_000;

export interface CheckPermission {
  localChecks?: boolean;
  fullVitest?: import('../../packages/contracts/checkEnvironment.ts').VitestGrant;
  languageChecks?: boolean;
  signal: AbortSignal;
  exclude?: string[];
  check: () => void;
}

function setup(file: string, args: string[], cwd: string) {
  const p = spawnSync(file, args, {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 15000,
    maxBuffer: 16384,
    env: { SystemRoot: system, PATH: system32 },
  });
  if (p.error || p.status !== 0)
    throw new CheckFailure('Windows 검사 실행기 또는 격리 권한을 확인하세요.');
  return p.stdout.trim();
}

// Installed packages are copied by value. A junction into the real checkout would
// let tools leave caches there or load a workspace package from the wrong version.
async function dependencies(source: string, target: string, signal: AbortSignal) {
  const { bavail, bsize } = await statfs(target);
  let remaining = Math.min(2048 * 1024 * 1024, bavail * bsize - minFree);
  let count = 0;
  const dirs = [''];
  const skip = new Set(['.git', '.bin', '.cache', '.tmp', '.vite', '.vite-temp', '.pnpm-store']);
  while (dirs.length) {
    signal.throwIfAborted();
    const dir = dirs.pop()!;
    const files = await readdir(join(source, dir), { withFileTypes: true });
    for (let i = 0; i < files.length; i += 16) {
      signal.throwIfAborted();
      const batch = await Promise.allSettled(
        files.slice(i, i + 16).map(async (entry) => {
          if (skip.has(entry.name) || /^\.env(?:\.|$)/i.test(entry.name)) return;
          const name = join(dir, entry.name);
          const from = join(source, name);
          const to = join(target, name);
          const st = await lstat(from);
          if (st.isSymbolicLink() || (!st.isFile() && !st.isDirectory()))
            throw new CheckFailure(
              '설치 패키지에 지원하지 않는 링크가 있습니다. 일반 node_modules 설치가 필요합니다.',
            );
          remaining -= st.size + 4096;
          if (++count > 180000 || remaining < 0)
            throw new CheckFailure('설치 패키지 크기 또는 검사 디스크 여유 공간을 확인하세요.');
          if (st.isDirectory()) {
            await mkdir(to);
            dirs.push(name);
          } else {
            await copyFile(from, to, constants.COPYFILE_EXCL);
          }
        }),
      );
      const failed = batch.find((r) => r.status === 'rejected');
      if (failed) throw failed.reason;
    }
  }
}

export async function withSandbox<T>(
  permission: CheckPermission,
  task: (box: CheckBox) => Promise<T>,
) {
  permission.check();
  permission.signal.throwIfAborted();
  if (process.platform !== 'win32')
    throw new CheckFailure('프로젝트 검사는 Windows에서만 지원합니다.');
  const temp = localRoot(tmpdir());
  for (const parent of permission.exclude ?? []) {
    const rel = relative(parent, temp);
    if (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep))
      throw new CheckFailure('임시 폴더를 원본과 검토 작업본 밖에 지정하세요.');
  }
  const dir = mkdtempSync(join(temp, 'omdc-check-'));
  try {
    const box = new CheckBox(dir, permission);
    return await task(box);
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 180 });
  }
}

class CheckBox {
  private readonly id = randomUUID();
  private readonly permission: CheckPermission;
  private readonly root: string;
  private readonly sid: string;
  readonly project: string;
  readonly scratch: string;

  constructor(root: string, permission: CheckPermission) {
    this.root = root;
    this.permission = permission;
    this.sid = setup(helper, ['sid', this.id], root);
    if (!/^S-1-15-2-(?:\d+-){6}\d+$/.test(this.sid))
      throw new CheckFailure('Windows 격리 식별자를 확인할 수 없습니다.');
    // Grant only the unique capability-free container, before files are populated.
    setup(join(system32, 'icacls.exe'), [root, '/grant', '*' + this.sid + ':(OI)(CI)RX'], root);
    // Stop upward config discovery at the disposable boundary, never in
    // another checkout that happens to contain the system temp directory.
    writeFileSync(join(root, 'package.json'), '{"private":true}', { flag: 'wx' });
    writeFileSync(join(root, 'tsconfig.json'), '{}', { flag: 'wx' });
    this.project = join(root, 'project');
    mkdirSync(this.project);
    this.scratch = this.writable(root, 'scratch');
    mkdirSync(join(this.scratch, 'Packages', 'omdc-' + this.id, 'AC', 'Temp'), { recursive: true });
    copyFileSync(
      fileURLToPath(new URL('./checkedVitest.cjs', import.meta.url)),
      join(root, 'checkedVitest.cjs'),
      constants.COPYFILE_EXCL,
    );
    copyFileSync(process.execPath, join(root, 'node.exe'), constants.COPYFILE_EXCL);
  }

  private writable(parent: string, name: string) {
    const path = join(parent, name);
    mkdirSync(path);
    const tool = join(system32, 'icacls.exe');
    setup(tool, [path, '/grant', '*' + this.sid + ':(OI)(CI)M'], this.root);
    return path;
  }

  async installCopy(source: string, cwd: string) {
    if (this.permission.localChecks === false)
      throw new CheckFailure('미검증 · JavaScript·TypeScript 검사를 별도로 허용해 주세요.');
    const target = join(cwd, 'node_modules');
    mkdirSync(target);
    await dependencies(source, target, this.permission.signal);
    for (const cache of ['.vite', '.vite-temp', '.tmp']) this.writable(target, cache);
  }

  private readonly installed = new Set<'python' | 'rust'>();

  private async prepare(tool: 'python' | 'rust') {
    const { check, signal, exclude, languageChecks } = this.permission;
    check();
    signal.throwIfAborted();
    if (languageChecks !== true) throw new CheckFailure('Python·Rust 검사를 별도로 허용해 주세요.');
    if (!this.installed.has(tool)) {
      await installRuntime(tool, this.root, exclude ?? [], signal);
      if (tool === 'rust')
        await copyFile(
          helper,
          join(this.root, 'rust', 'bin', 'omdc-rust-ld.exe'),
          constants.COPYFILE_EXCL,
        );
      this.installed.add(tool);
    }
  }

  private checkedDirectory(cwd: string) {
    const rel = relative(this.root, cwd);
    if (rel !== 'project' && !rel.startsWith('project' + sep))
      throw new CheckFailure('잘못된 검사 폴더입니다.');
    if (!checkedPath(this.root, rel.split(sep).join('/'), true))
      throw new CheckFailure('검사 폴더가 없습니다.');
    return rel;
  }

  async pytest(cwd: string, tests: string[] = [], changed: string[] = []) {
    await this.prepare('python');
    this.checkedDirectory(cwd);
    if (changed.some((file) => !/\.pyi?$/i.test(file) || !checkedPath(cwd, file)))
      throw new CheckFailure('변경된 Python 파일을 확인할 수 없습니다.');
    // The launcher only reads this host-written list from its read-only SDK.
    writeFileSync(join(this.root, 'python', 'checkedPaths.json'), JSON.stringify(changed));
    const { code, stdout } = await this.launch(cwd, 'pytest', [], {
      PYTEST_DISABLE_PLUGIN_AUTOLOAD: '1',
    });
    const result = stdout.trimEnd().split(/\r?\n/).at(-1);
    if (code === 91)
      throw new CheckExecutionFailure(
        'pytest 실행 전 변경된 Python 파일의 구문 검사에 실패했습니다.',
      );
    if (code !== 0 || !result?.startsWith('OMDC_PYTEST='))
      throw new CheckExecutionFailure('pytest 검사 실패 또는 미실행입니다.');
    return pytestPasses(result.slice('OMDC_PYTEST='.length), tests);
  }

  async cargoTest(cwd: string, tests: string[] = [], inlineTests: string[] = []) {
    await this.prepare('rust');
    // Reject Cargo config overrides for runners, credential helpers and wrappers
    // anywhere between the verified package and its Git snapshot root.
    const rel = this.checkedDirectory(cwd);
    for (let dir = join(this.root, rel); ; dir = dirname(dir)) {
      if (checkedPath(dir, '.cargo/config.toml') || checkedPath(dir, '.cargo/config'))
        throw new CheckFailure('미검증 · 사용자 지정 Cargo 실행 설정은 지원하지 않습니다.');
      if (dir === this.project) break;
    }
    // Never reuse a previous test's build products, wrappers or package cache.
    const bin = join(this.root, 'rust', 'bin');
    const dir = join(this.scratch, randomUUID());
    const flags = [
      '-C',
      'link-self-contained=yes',
      '-C',
      'linker=' + join(bin, 'omdc-rust-ld.exe'),
      '-C',
      'linker-flavor=ld',
    ].join('\x1f');
    const { code, stdout } = await this.launch(cwd, 'cargo-test', [], {
      PATH: bin + ';' + system32,
      CARGO_HOME: join(dir, 'home'),
      CARGO_TARGET_DIR: join(dir, 't'),
      CARGO_NET_OFFLINE: 'true',
      CARGO_INCREMENTAL: '0',
      RUSTC: join(bin, 'rustc.exe'),
      RUSTDOC: join(bin, 'rustdoc.exe'),
      CARGO_ENCODED_RUSTFLAGS: flags,
      CARGO_ENCODED_RUSTDOCFLAGS: flags,
    });
    if (code !== 0) {
      if (stdout.includes('"reason":"build-finished"'))
        throw new CheckExecutionFailure('Cargo 빌드 또는 테스트 실패입니다.');
      throw new CheckFailure('미검증 · Cargo.lock과 오프라인 의존성을 확인하세요.');
    }
    return cargoPasses(stdout, cwd, tests, inlineTests);
  }

  async run(cwd: string, args: string[]) {
    if (this.permission.localChecks === false)
      throw new CheckFailure('미검증 · JavaScript·TypeScript 검사를 별도로 허용해 주세요.');
    return this.launch(
      cwd,
      'run',
      ['--preserve-symlinks', '--preserve-symlinks-main', ...args],
      {},
    );
  }

  private async launch(
    cwd: string,
    operation: 'run' | 'pytest' | 'cargo-test',
    args: string[],
    toolEnv: Record<string, string>,
  ) {
    const { signal, check } = this.permission;
    check();
    signal.throwIfAborted();
    const rel = this.checkedDirectory(cwd);
    const env = {
      SystemRoot: system,
      windir: system,
      PATH: this.root + ';' + system32,
      HOME: this.scratch,
      USERPROFILE: this.scratch,
      APPDATA: this.scratch,
      LOCALAPPDATA: this.scratch,
      TEMP: this.scratch,
      TMP: this.scratch,
      CI: 'true',
      NODE_ENV: 'test',
      NO_COLOR: '1',
      ...toolEnv,
    };
    const result = await new Promise<{ code: number | null; stdout: string }>((resolve, reject) => {
      const p = spawn(helper, [operation, this.id, rel, ...args], {
        cwd: this.root,
        env,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let problem = '',
        size = 0;
      const output: Buffer[] = [];
      let hardStop: NodeJS.Timeout | undefined;
      const kill = (message: string) => {
        if (problem) return;
        problem = message;
        p.stdin.end();
        hardStop = setTimeout(() => p.kill(), 10000);
      };
      p.stdin.on('error', () => kill('검사 프로세스 연결 실패'));
      const cancel = () => kill('검사 취소');
      const timer = setTimeout(() => kill('검사 제한 시간(5분)을 초과했습니다.'), maxTime);
      signal.addEventListener('abort', cancel, { once: true });
      const count = (b: Buffer) => {
        size += b.length;
        if (size > maxOutput && !problem) kill('검사 출력 한도를 초과했습니다.');
      };
      p.stdout.on('data', (b: Buffer) => {
        count(b);
        if (!problem) output.push(b);
      });
      p.stderr.on('data', count);
      p.once('error', () => {
        problem = 'Windows 격리 실행기를 시작하지 못했습니다.';
      });
      p.stdout.on('error', () => kill('검사 결과 수신 실패'));
      p.stderr.on('error', () => kill('검사 진단 수신 실패'));
      p.once('close', (code) => {
        clearTimeout(timer);
        clearTimeout(hardStop);
        signal.removeEventListener('abort', cancel);
        if (problem || code === 125)
          reject(new CheckFailure(problem || 'Windows 격리 프로세스를 실행하지 못했습니다.'));
        else resolve({ code, stdout: Buffer.concat(output).toString('utf8') });
      });
    });
    signal.throwIfAborted();
    check();
    return result;
  }
}
