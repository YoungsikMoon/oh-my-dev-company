import {
  codexLoginRequired,
  codexIsolationError,
  codexReviewPrefix,
} from '../../packages/contracts/codexDiagnostics.ts';
import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  createReadStream,
  lstatSync,
  mkdirSync,
  mkdtempDisposableSync,
  realpathSync,
  readdirSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { runtime } from './runtimePaths.ts';
import { lookupReviewedCli, supportedVersions } from './codexBuilds.ts';

export { supportedVersions };

export function reviewedVersion(digest: string, release: string) {
  const version = lookupReviewedCli(digest);
  if (!version)
    throw new CodexInstallError(
      codexReviewPrefix +
        release +
        '의 실행 파일은 아직 호환성 검토를 마치지 않아 연결을 중단했습니다. 전역 설정 → 앱 정보에서 OMDC 업데이트를 확인해 주세요.',
      release,
    );
  return version;
}
const data = runtime.data;
const home = join(data, 'codex-home');
const windows = 'C:\\Windows';

export const login = codexLoginRequired;

export class CodexError extends Error {
  unknown = false;
}

export class CodexHelperError extends CodexError {}

// No package was found, or a known Store package has an unreviewed binary.
// Keep verification errors (access, path, timeout) distinct from both.
export class CodexInstallError extends CodexError {
  release?: string;
  constructor(message: string, release?: string) {
    super(message);
    this.release = release;
  }
}

export const isolationError = codexIsolationError;
export const disabledFeatures = [
  'apps',
  'plugins',
  'plugin_sharing',
  'remote_plugin',
  'hooks',
  'memories',
  'skill_mcp_dependency_install',
  'workspace_dependencies',
  'mcp_connection_sharing',
  'shell_tool',
  'shell_snapshot',
  'unified_exec',
  'code_mode',
  'code_mode_host',
  'multi_agent',
  'multi_agent_v2',
  'view_image',
  'image_generation',
  'browser_use',
  'browser_use_external',
  'computer_use',
  'in_app_browser',
  'in_app_local_automation',
  'auth_elicitation',
  'daemon_auto_start',
  'daemon_updates',
  'goals',
  'tool_suggest',
  'unbounded_connection_retries',
];

export function startup(homePath: string, root: string, webSearch = false) {
  const args = [
    'app-server',
    '--stdio',
    '--strict-config',
    '--enable',
    'skip_host_skill_discovery',
    ...disabledFeatures.flatMap((f) => ['--disable', f]),
    ...[
      'sandbox_mode="read-only"',
      'approval_policy="never"',
      webSearch === true ? 'web_search="live"' : 'web_search="disabled"',
      'model_provider="openai"',
      'project_doc_max_bytes=0',
      'analytics.enabled=false',
      'check_for_update_on_startup=false',
      'mcp_servers={}',
      'plugins={}',
    ].flatMap((value) => ['-c', value]),
  ];
  // Do not inherit API keys, shell startup overrides, proxies or PATH.
  const env = {
    SystemRoot: windows,
    WINDIR: windows,
    PATH: join(windows, 'System32'),
    CODEX_HOME: homePath,
    HOME: root,
    USERPROFILE: root,
    APPDATA: root,
    LOCALAPPDATA: root,
    TMP: root,
    TEMP: root,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: 'NUL',
  };
  return { args, env };
}

function absent(folder: string, files: string[]) {
  for (const file of files) {
    if (lstatSync(join(folder, file), { throwIfNoEntry: false }))
      throw new CodexError(
        '전용 Codex 홈 또는 상위 폴더에 허용하지 않은 설정이나 지침이 있습니다.',
      );
  }
}

export function checkHome(path: string) {
  if (
    !lstatSync(path, { throwIfNoEntry: false })?.isDirectory() ||
    realpathSync.native(path).toLowerCase() !== path.toLowerCase()
  ) {
    throw new CodexError(login);
  }
  // Never inspect or copy credentials. Only Codex deals with its login data.
  absent(path, [
    '.env',
    'config.toml',
    'managed_config.toml',
    'requirements.toml',
    'hooks.json',
    'AGENTS.md',
    'AGENTS.override.md',
    'agents',
    'config.d',
    '.agents',
    '.codex',
  ]);
  for (const name of ['rules', 'hooks', 'skills']) {
    const sub = join(path, name);
    const dir = lstatSync(sub, { throwIfNoEntry: false });
    if (!dir) continue;
    if (
      !dir.isDirectory() ||
      readdirSync(sub).some(
        (entry) =>
          name !== 'skills' || entry !== '.system' || !lstatSync(join(sub, entry)).isDirectory(),
      )
    )
      throw new CodexError(isolationError);
  }
}

export function bundledExe(location: string) {
  const match =
    /^C:\\Program Files\\WindowsApps\\OpenAI\.Codex_(\d+\.\d+\.\d+\.\d+)_x64__2p2nqsd0c76g0$/i.exec(
      location,
    );
  if (!match)
    throw new CodexError('Microsoft Store에서 설치한 Windows용 Codex 앱을 확인해 주세요.');
  return { path: join(location, 'app', 'resources', 'codex.exe'), release: match[1] };
}

export const codexHelper = runtime.helper;

export async function verifyBinary(signal: AbortSignal) {
  if (process.platform !== 'win32') throw new CodexError('Windows용 Codex 앱이 필요합니다.');
  const system = join(windows, 'System32');
  if (
    !lstatSync(codexHelper, { throwIfNoEntry: false })?.isFile() ||
    realpathSync.native(codexHelper).toLowerCase() !== codexHelper.toLowerCase()
  )
    throw new CodexHelperError('대표실의 Windows 검사 실행기를 다시 빌드해 주세요.');
  const { stdout } = await promisify(execFile)(codexHelper, ['codex-location'], {
    windowsHide: true,
    shell: false,
    signal,
    timeout: 8000,
    maxBuffer: 4096,
    encoding: 'utf8',
    cwd: system,
    env: { SystemRoot: windows, WINDIR: windows, PATH: system },
  });
  if (!stdout.trim())
    throw new CodexInstallError('Microsoft Store에서 Windows용 Codex 앱을 설치해 주세요.');
  const { path: exe, release } = bundledExe(stdout.trim());
  if (
    !lstatSync(exe, { throwIfNoEntry: false })?.isFile() ||
    realpathSync.native(exe).toLowerCase() !== exe.toLowerCase()
  )
    throw new CodexError('설치된 Windows용 Codex 실행 파일 경로를 확인할 수 없습니다.');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(exe, { signal, highWaterMark: 1024 * 1024 }))
    hash.update(chunk);
  return { exe, release, version: reviewedVersion(hash.digest('hex'), release) };
}

export interface CodexPipe {
  version: string;
  cwd: string;
  home: string;
  stdout: AsyncIterable<Uint8Array>;
  write: (line: string) => void;
  close: () => Promise<void>;
}

const fallbackParent = 'C:\\ProgramData';
const sessionProblem =
  'Codex 전용 임시 폴더의 권한을 확인할 수 없습니다. Windows 앱 폴더와 ProgramData 사용 권한을 확인하세요.';

function cleanAncestors(root: string) {
  for (let dir = root; ; dir = dirname(dir)) {
    absent(dir, ['.git', '.codex', '.agents', 'AGENTS.md', 'AGENTS.override.md']);
    if (dirname(dir) === dir) break;
  }
}

// Preserve the original ancestor checks for the actual AI working directory.
// A profile with its own Codex settings can use a private temporary workspace
// outside the profile. Login files always stay in the app's per-user home.
export function sessionParent(directory: string, portable: boolean, check = cleanAncestors) {
  try {
    check(directory);
    return directory;
  } catch (error) {
    if (!portable || !(error instanceof CodexError)) throw error;
    for (const local of [directory, dirname(directory)])
      absent(local, ['.git', '.codex', '.agents', 'AGENTS.md', 'AGENTS.override.md']);
    check(fallbackParent);
    return fallbackParent;
  }
}

export function checkCodexFolders() {
  sessionParent(data, runtime.portable);
  for (const location of ['C:\\ProgramData\\OpenAI\\Codex', 'C:\\ProgramData\\codex']) {
    absent(location, [
      'config.toml',
      'managed_config.toml',
      'requirements.toml',
      'hooks.json',
      'skills',
      'rules',
    ]);
  }
  const parent = lstatSync(data, { throwIfNoEntry: false });
  if (
    parent &&
    (!parent.isDirectory() || realpathSync.native(data).toLowerCase() !== data.toLowerCase())
  )
    throw new CodexError(isolationError);
  if (!lstatSync(home, { throwIfNoEntry: false })) return 'missing-home';
  checkHome(home);
  return 'ready';
}

export function checkCodexEnvironment() {
  if (checkCodexFolders() !== 'ready') throw new CodexError(login);
}

// Only an explicit request to sign in may create the app's private home.
export function prepareLoginHome() {
  if (checkCodexFolders() === 'missing-home') mkdirSync(home, { recursive: true });
  checkCodexEnvironment();
  return { data, home };
}

async function privateSession() {
  const parent = sessionParent(data, runtime.portable);
  if (parent === data) return mkdtempDisposableSync(join(data, 'codex-session-'));
  const system = join(windows, 'System32');
  const guard = spawn(codexHelper, ['codex-session'], {
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true,
    shell: false,
    cwd: system,
    env: { SystemRoot: windows, WINDIR: windows, PATH: system },
  });
  guard.stdin.on('error', () => {});
  try {
    const folder = await new Promise<string>((resolve, reject) => {
      const fail = () => {
        clearTimeout(timer);
        reject(new CodexError(sessionProblem));
      };
      const timer = setTimeout(fail, 8000);
      guard.once('error', fail);
      guard.once('close', fail);
      guard.stdout.once('error', fail);
      guard.stdout.setEncoding('utf8');
      let line = '';
      guard.stdout.on('data', (chunk: string) => {
        line += chunk;
        if (line.length > 128) return fail();
        if (line.endsWith('\n')) {
          clearTimeout(timer);
          resolve(line.trimEnd());
        }
      });
    });
    if (
      !/^C:\\ProgramData\\omdc-session-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(folder) ||
      realpathSync.native(folder).toLowerCase() !== folder.toLowerCase() ||
      guard.exitCode !== null
    )
      throw new CodexError(sessionProblem);
    cleanAncestors(folder);
    const tmp = mkdtempDisposableSync(join(folder, 'codex-session-'));
    return {
      path: tmp.path,
      remove() {
        try {
          tmp.remove();
        } finally {
          guard.stdin.end();
        }
      },
    };
  } catch {
    guard.stdin.end();
    throw new CodexError(sessionProblem);
  }
}

// Register at spawn, before a short-lived child can exit. A descendant can
// keep stdio open after exit, delaying 'close' even though Codex is gone.
export function codexCloser(child: ChildProcess, cleanup: () => void, timeoutMs = 5000) {
  const exited = new Promise<void>((resolve) => {
    child.once('exit', () => resolve());
    child.once('close', () => resolve()); // also covers failure to spawn
  });
  let closing: Promise<void> | undefined;
  async function stop() {
    // Even a late exit must release the guarded session, exactly once.
    const cleaned = exited.then(cleanup);
    child.stdin?.end();
    child.stdout?.destroy();
    if (child.pid && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        cleaned,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new CodexError('Codex 프로세스 종료를 확인하지 못했습니다.')),
            timeoutMs,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
  return () => (closing ??= stop());
}

export async function launchCodex(
  signal: AbortSignal,
  signIn = false,
  webSearch = false,
): Promise<CodexPipe> {
  const { exe, version } = await verifyBinary(signal);
  signal.throwIfAborted();
  if (signIn) prepareLoginHome();
  else checkCodexEnvironment();
  signal.throwIfAborted();
  const tmp = await privateSession();
  try {
    signal.throwIfAborted();
    const cwd = join(tmp.path, 'workspace');
    mkdirSync(cwd);
    const { args, env } = startup(home, tmp.path, !signIn && webSearch);
    const child = spawn(exe, args, {
      cwd,
      env,
      stdio: ['pipe', 'pipe', 'ignore'],
      shell: false,
      windowsHide: true,
    });
    const close = codexCloser(child, () => tmp.remove());
    const stop = () => child.stdout.destroy();
    child.on('error', stop);
    child.stdin.on('error', stop);
    return {
      version,
      cwd,
      home,
      stdout: child.stdout,
      write(line) {
        child.stdin.write(line);
      },
      close,
    };
  } catch (error) {
    tmp.remove();
    throw error;
  }
}
