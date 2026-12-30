import { execFile, execFileSync } from 'node:child_process';
import { lstatSync, opendirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { runtime } from './runtimePaths.ts';
import { promisify } from 'node:util';
import { productName } from '../../packages/contracts/product.ts';
import type { FolderInfo, Project } from '../../packages/contracts/index.ts';
import { normalizeSourcePath, readSources } from './inventory-files.ts';

const windows = process.platform === 'win32';
const dataDir = runtime.data;
const system = process.env.SystemRoot ?? 'C:\\Windows';
const powershell = join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const flags = ['-NoLogo', '-NoProfile', '-NonInteractive'];
const invalid = '읽을 수 있는 로컬 프로젝트 폴더를 선택해 주세요.';
const protectedFolder = '시스템, 인증 정보, 앱 데이터와 Git 내부 폴더는 선택할 수 없습니다.';

function reject(message: string, statusCode = 422): never {
  throw Object.assign(new Error(message), { statusCode });
}

// Windows may supply the OS temporary root in 8.3 form, even when a
// caller uses its full path. Only this OS-provided prefix is interchangeable.
const tempRoot = resolve(tmpdir()).toLowerCase();
const actualTemp = windows ? realpathSync.native(tmpdir()).toLowerCase() : '';
function key(path: string) {
  if (!windows) return resolve(path);
  const absolute = resolve(path).toLowerCase();
  return absolute === tempRoot || absolute.startsWith(tempRoot + sep)
    ? actualTemp + absolute.slice(tempRoot.length)
    : absolute;
}

function overlaps(a: string, b: string) {
  const left = key(a);
  const right = key(b);
  return left === right || left.startsWith(right + sep) || right.startsWith(left + sep);
}

export function assertDistinct(info: FolderInfo, others: FolderInfo[]) {
  const roots = (item: FolderInfo) =>
    [item.path, item.gitRoot, item.gitCommon].filter((p): p is string => !!p);
  const existing = others.flatMap(roots);
  if (roots(info).some((a) => existing.some((b) => overlaps(a, b)))) {
    reject('등록한 프로젝트와 폴더가 겹치거나 같은 Git 저장소를 사용합니다.', 409);
  }
}

// Reject mapped network volumes before touching a path. The PowerShell text is
// fixed and receives neither the project path nor values from repository files.
function checkDrive(root: string) {
  if (!windows || key(root) === key(parse(system).root)) return;
  const volumes = execFileSync(
    powershell,
    [
      ...flags,
      '-Command',
      "foreach ($d in [IO.DriveInfo]::GetDrives()) { if ($d.DriveType -in 'Fixed','Removable','Ram') { [Console]::WriteLine($d.Name) } }",
    ],
    { windowsHide: true, encoding: 'utf8', timeout: 5000, maxBuffer: 4096 },
  );
  if (!volumes.split(/\r?\n/).some((d) => d && key(d) === key(root))) reject(invalid);
}

function entry(path: string) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat?.isSymbolicLink())
    reject('바로가기, 심볼릭 링크 또는 정션을 거치지 않는 폴더를 선택해 주세요.');
  return stat;
}

function directory(raw: string, metadata = false) {
  if (!raw || raw !== raw.trim() || !isAbsolute(raw) || (windows && !/^[a-z]:[\\/]/i.test(raw)))
    reject(invalid);
  const { root } = parse(raw);
  const parts = raw.slice(root.length).split(/[\\/]/).filter(Boolean);
  if (
    !parts.length ||
    parts.some(
      (p) =>
        p === '.' ||
        p === '..' ||
        /[\x00-\x1f<>:"|?*]|[ .]$/.test(p) ||
        /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p),
    )
  )
    reject(invalid);
  const path = resolve(raw);
  const sensitive = parts.some((p) =>
    /^(\.ssh|\.aws|\.azure|\.kube|\.gnupg|\.docker|\.config|\.codex|\.claude|\.agents|\.git-credentials)$/i.test(
      p,
    ),
  );
  if (
    sensitive ||
    (!metadata && parts.some((p) => p.toLowerCase() === '.git')) ||
    overlaps(path, dataDir) ||
    key(path) === key(homedir()) ||
    key(path) === key(tmpdir())
  )
    reject(protectedFolder);
  if (windows) {
    const systemDir =
      /^(windows|program files( \(x86\))?|programdata|system volume information|\$recycle\.bin|recovery|documents and settings)$/i;
    if (
      systemDir.test(parts[0]) ||
      overlaps(path, system) ||
      (/^users$/i.test(parts[0]) && parts.length <= 2) ||
      (parts.some((p) => p.toLowerCase() === 'appdata') &&
        !key(path).startsWith(key(tmpdir()) + sep))
    )
      reject(protectedFolder);
  }
  checkDrive(root);
  let current = root;
  for (const part of parts) {
    current = join(current, part);
    if (!entry(current)?.isDirectory()) reject(invalid);
  }
  const canonical = realpathSync.native(path);
  if (key(canonical) !== key(path)) reject('별칭을 사용하지 말고 실제 폴더를 선택해 주세요.');
  return canonical;
}

function metadataLine(path: string) {
  const file = entry(path);
  if (!file?.isFile() || file.nlink !== 1 || file.size > 4096)
    reject('Git 메타데이터를 확인할 수 없습니다.');
  const text = readFileSync(path, 'utf8').replace(/\r?\n$/, '');
  if (!text || /[\x00-\x1f\ufffd]/.test(text)) reject('Git 메타데이터 형식을 확인해 주세요.');
  return text;
}

function pointer(base: string, target: string) {
  if (
    !target ||
    (windows && !/^[a-z]:[\\/]/i.test(target) && (/^[\\/]/.test(target) || target.includes(':')))
  )
    reject(invalid);
  return directory(resolve(base, target), true);
}

function repository(path: string) {
  for (let root = path; root !== dirname(root); root = dirname(root)) {
    if (key(root) === key(homedir()) || key(root) === key(tmpdir())) break;
    const marker = join(root, '.git');
    const stat = entry(marker);
    if (!stat) continue;
    let gitDir = marker;
    if (!stat.isDirectory()) {
      const match = /^gitdir: (.+)$/.exec(metadataLine(marker));
      if (!match) reject('Git 작업 폴더 정보를 확인해 주세요.');
      gitDir = pointer(root, match[1]);
    }
    const common = join(gitDir, 'commondir');
    const gitCommon = entry(common) ? pointer(gitDir, metadataLine(common)) : gitDir;
    const head = metadataLine(join(gitDir, 'HEAD'));
    const branch = /^ref: refs\/heads\/([^\s~^:?*\\[\]]+)$/.exec(head)?.[1] ?? null;
    if (
      (!branch && !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(head)) ||
      (branch && /(\.\.|@\{|\/\/|\/$)/.test(branch))
    )
      reject('Git 브랜치 정보를 확인할 수 없습니다.');
    return { gitRoot: root, gitCommon, branch };
  }
  return { gitRoot: null, gitCommon: null, branch: null };
}

function discoverSkills(path: string) {
  const skills: string[] = [];
  for (const base of ['.agents', '.codex']) {
    if (!entry(join(path, base))?.isDirectory()) continue;
    const parent = join(path, base, 'skills');
    if (!entry(parent)?.isDirectory()) continue;
    const dir = opendirSync(parent);
    try {
      let count = 0;
      for (let item = dir.readSync(); item; item = dir.readSync()) {
        if (++count > 1000) reject('프로젝트 스킬 폴더의 항목이 너무 많습니다.');
        const child = join(parent, item.name);
        if (entry(child)?.isDirectory() && entry(join(child, 'SKILL.md'))?.isFile()) {
          skills.push(base + '/skills/' + item.name + '/SKILL.md');
        }
      }
    } finally {
      dir.closeSync();
    }
  }
  return skills.sort();
}

export function inspectFolder(raw: string): FolderInfo {
  try {
    const path = directory(raw);
    const git = repository(path);
    const guides = ['AGENTS.override.md', 'AGENTS.md'].filter((file) =>
      entry(join(path, file))?.isFile(),
    );
    // Only fixed marker names at registration. Deeper analysis requires an explicit scope.
    const markers = [
      'package.json',
      'tsconfig.json',
      'pnpm-workspace.yaml',
      'pyproject.toml',
      'requirements.txt',
      'Cargo.toml',
    ].filter((file) => entry(join(path, file))?.isFile());
    return {
      path,
      ...git,
      guides,
      skills: discoverSkills(path),
      ...(markers.length && { markers }),
    };
  } catch (error) {
    if (error instanceof Error && 'statusCode' in error && error.statusCode === 422) throw error;
    reject(invalid);
  }
}

const picker = `
  $ErrorActionPreference = 'Stop'
  [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
  Add-Type -AssemblyName System.Windows.Forms
  [Windows.Forms.Application]::EnableVisualStyles()
  $dialog = [Windows.Forms.FolderBrowserDialog]::new()
  try {
    $dialog.Description = '${productName} 프로젝트 폴더 선택'
    $dialog.ShowNewFolderButton = $false
    if ($dialog.ShowDialog() -eq [Windows.Forms.DialogResult]::OK) {
      [Console]::Write($dialog.SelectedPath)
    }
  } finally {
    $dialog.Dispose()
  }
`;

let choosing = false;
const sourcePicker = `
  $ErrorActionPreference = 'Stop'
  [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
  Add-Type -AssemblyName System.Windows.Forms
  [Windows.Forms.Application]::EnableVisualStyles()
  $dialog = [Windows.Forms.OpenFileDialog]::new()
  try {
    $dialog.InitialDirectory = $env:OMDC_SOURCE_ROOT
    $dialog.Title = '프로젝트에서 공유할 문서 또는 소스 한 개 선택'
    $dialog.DereferenceLinks = $false
    $dialog.RestoreDirectory = $true
    if ($dialog.ShowDialog() -eq [Windows.Forms.DialogResult]::OK) {
      [Console]::Write($dialog.FileName)
    }
  } finally { $dialog.Dispose() }
`;

// Never return file content or an absolute path from the picker. The worker
// checks the contents again when the user actually starts the analysis.
export function selectedSource(root: string, chosen: string | null) {
  if (!chosen) return { path: null };
  const path = normalizeSourcePath(relative(root, chosen));
  if (
    !isAbsolute(chosen) ||
    isAbsolute(path) ||
    path.length > 300 ||
    path.split('/').includes('..')
  )
    reject('등록된 프로젝트 폴더 안에서 문서를 선택해 주세요.');
  readSources(root, [path]);
  return { path };
}

export async function chooseSource(project: Project | undefined) {
  if (!project?.folder || project.archived) reject('활성 프로젝트의 폴더를 확인해 주세요.');
  if (!windows) reject('파일의 프로젝트 상대 경로를 직접 입력해 주세요.');
  if (choosing) reject('열려 있는 선택 창을 먼저 닫아 주세요.', 409);
  const root = directory(project.folder.path);
  choosing = true;
  let selection: string;
  try {
    const { stdout } = await promisify(execFile)(
      powershell,
      [...flags, '-STA', '-Command', sourcePicker],
      {
        windowsHide: true,
        encoding: 'utf8',
        timeout: 100000,
        maxBuffer: 64 * 1024,
        env: { ...process.env, OMDC_SOURCE_ROOT: root },
      },
    );
    selection = stdout;
  } catch {
    reject('파일 선택 창이 종료되었습니다. 다시 선택하거나 상대 경로를 입력해 주세요.');
  } finally {
    choosing = false;
  }
  return selectedSource(root, selection);
}

export async function chooseFolder(): Promise<string | null> {
  if (!windows) reject('Windows에서 폴더를 선택하거나 경로를 직접 입력해 주세요.');
  if (choosing) reject('열려 있는 폴더 선택 창을 먼저 닫아 주세요.', 409);
  choosing = true;
  try {
    const { stdout } = await promisify(execFile)(
      powershell,
      [...flags, '-STA', '-Command', picker],
      { windowsHide: true, encoding: 'utf8', timeout: 120_000, maxBuffer: 64 * 1024 },
    );
    return stdout || null;
  } catch {
    reject('폴더 선택 창이 종료되었습니다. 다시 선택하거나 경로를 직접 입력해 주세요.');
  } finally {
    choosing = false;
  }
}
