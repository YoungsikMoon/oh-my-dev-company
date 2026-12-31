// npm.cmd run qa -- scripts/portable-smoke.mjs [--check-isolation]
// Exercise only a previously built, trusted local release. Its checksum detects
// damage, not the provenance of a replacement ZIP + checksum pair. No rebuild,
// download, CLI, external browser, real office or fixed-port connection.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, inflateRawSync } from 'node:zlib';
import { productVersion } from '../packages/contracts/product.ts';
import { cleanVerifiedBuilds } from './release-cleanup.mjs';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const runtime = join(root, '.runtime');
const name = 'OMDC-' + productVersion + '-windows-x64';
const qa = process.env.OMDC_QA_DIR;
const isolation = process.argv.length === 3 && process.argv[2] === '--check-isolation';
const base = process.cwd();
const install = join(base, name);
class SmokeError extends Error {}
const check = (ok, reason) => {
  if (!ok) throw new SmokeError(reason);
};
const ordinary = (path, dir = false) => {
  const info = lstatSync(path);
  check(
    realpathSync.native(path) === path &&
      (dir ? info.isDirectory() : info.isFile() && info.nlink === 1),
    'unexpected link or path',
  );
  return info;
};
function isolatedDirectory(path) {
  mkdirSync(path);
  ordinary(path, true);
  return path;
}

function load() {
  check(
    process.platform === 'win32' &&
      process.arch === 'x64' &&
      (process.argv.length === 2 || isolation),
    'Windows x64 QA runner only',
  );
  check(
    qa &&
      dirname(qa) === runtime &&
      /^qa-[a-zA-Z0-9]{6}$/.test(basename(qa)) &&
      base === join(qa, 'project'),
    'invalid QA directory',
  );
  check(
    /^\d+\.\d+\.\d+(?:-(?:alpha|beta|rc)\.\d+)?$/.test(productVersion),
    'unexpected release version',
  );
  for (const path of [runtime, qa, base, join(runtime, 'releases')]) ordinary(path, true);
  check(!readdirSync(base).length, 'fresh disposable directory required');
  const filename = name + '.zip';
  const path = join(runtime, 'releases', filename);
  const archive = ordinary(path);
  check(archive.size <= 256 * 1024 * 1024 && ordinary(path + '.sha256').size < 256, 'package size');
  const zip = readFileSync(path);
  const signature = readFileSync(path + '.sha256', 'ascii');
  check(
    signature === createHash('sha256').update(zip).digest('hex') + '  ' + filename + '\n',
    'package checksum',
  );
  return { zip, packagedAt: archive.mtimeMs };
}

// Restricted to the single-disk, no-comment, stored/deflated ZIP produced by
// portable-package.mjs. Use only the normalized central name for writes, never
// a second extractor that might interpret a local header or extra path differently.
function unpack(zip) {
  const end = zip.length - 22;
  const u32 = (i) => zip.readUInt32LE(i),
    u16 = (i) => zip.readUInt16LE(i);
  check(u32(end) === 0x06054b50 && !u32(end + 4) && !u16(end + 20), 'unsupported archive');
  let pos = u32(end + 16);
  const count = u16(end + 10);
  check(
    count > 0 && count < 10000 && u16(end + 8) === count && pos + u32(end + 12) === end,
    'invalid directory',
  );
  const boundary = pos;
  const names = new Set();
  const files = new Set();
  const privatePaths = [root, dirname(root), homedir()].flatMap((p) =>
    [p, p.replaceAll('\\', '/'), p.replaceAll('\\', '\\\\')].flatMap((s) => [
      Buffer.from(s),
      Buffer.from(s, 'utf16le'),
    ]),
  );
  let bytes = 0;
  for (let i = 0; i < count; i++) {
    check(u32(pos) === 0x02014b50, 'invalid entry');
    const flags = u16(pos + 8),
      method = u16(pos + 10),
      expected = u32(pos + 16);
    const packed = u32(pos + 20),
      size = u32(pos + 24),
      length = u16(pos + 28);
    const attributes = u32(pos + 38),
      type = attributes >>> 28,
      offset = u32(pos + 42);
    const raw = zip.subarray(pos + 46, pos + 46 + length);
    const entry = raw.toString('utf8');
    pos += 46 + length + u16(pos + 30) + u16(pos + 32);
    const directory = entry.endsWith('/');
    const parts = (directory ? entry.slice(0, -1) : entry).split('/');
    check(
      parts[0] === name &&
        (directory || parts.length > 1) &&
        parts.every(
          (p) =>
            /^[\w@+ .-]+$/.test(p) &&
            !/[. ]$/.test(p) &&
            !p.startsWith('.') &&
            !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(p),
        ),
      'unsafe package path',
    );
    const key = parts.join('/').toLowerCase();
    check(
      !names.has(key) && (!type || type === (directory ? 4 : 8)) && !(attributes & 0x400),
      'duplicate or special file',
    );
    names.add(key);
    const data = offset + 30 + u16(offset + 26) + u16(offset + 28);
    check(
      !(flags & 1) &&
        [0, 8].includes(method) &&
        u32(offset) === 0x04034b50 &&
        u16(offset + 8) === method &&
        data + packed <= boundary &&
        raw.equals(zip.subarray(offset + 30, offset + 30 + u16(offset + 26))),
      'invalid content header',
    );
    if (directory) {
      check(!size, 'invalid folder');
      continue;
    }
    const file = parts.slice(1).join('/');
    check(
      !/\.(?:exe|dll)$/i.test(file) ||
        [
          'omdc.exe',
          'omdc-cli.exe',
          'omdc-check.exe',
          'runtime/node.exe',
          'WebView2Loader.dll',
        ].includes(file),
      'unexpected executable',
    );
    check(
      !/(\.sqlite(?:-.+)?|\.zip|\.map|\.pem|\.key)$/i.test(file),
      'private or nested package file',
    );
    bytes += size;
    check(size <= 150 * 1024 * 1024 && bytes <= 512 * 1024 * 1024, 'expansion limit');
    const block = zip.subarray(data, data + packed);
    const content =
      method === 0 ? block : inflateRawSync(block, { maxOutputLength: Math.max(size, 1) });
    check(content.length === size && crc32(content) === expected, 'member checksum');
    check(!privatePaths.some((p) => content.includes(p)), 'local path in package');
    const target = join(base, ...parts);
    mkdirSync(dirname(target), { recursive: true });
    ordinary(dirname(target), true);
    writeFileSync(target, content, { flag: 'wx' });
    files.add(file);
  }
  check(pos === end, 'unexpected directory data');
  for (const file of [
    'omdc.exe',
    'omdc-check.exe',
    'omdc-cli.exe',
    'WebView2Loader.dll',
    'runtime/node.exe',
    'runtime/LICENSE',
    'omdc-portable.json',
    'package.json',
    'dist/index.html',
    'apps/server/native-worker.ts',
    'packages/contracts/team-usage.sql',
    'packages/contracts/team-usage-read.sql',
    'packages/contracts/product.ts',
    'packages/contracts/external-report.schema.json',
    'LICENSE',
    'THIRD_PARTY_NOTICES.md',
    'CHANGELOG.md',
    'skills/omdc/SKILL.md',
  ]) {
    check(files.has(file), 'missing release component');
  }
  const manifest = (file) => JSON.parse(readFileSync(join(install, file), 'utf8'));
  check(
    manifest('omdc-portable.json').format === 1 &&
      manifest('omdc-portable.json').version === productVersion &&
      manifest('package.json').version === productVersion,
    'release manifest',
  );
  check(
    createHash('sha256')
      .update(readFileSync(join(install, 'runtime', 'node.exe')))
      .digest('hex') === '48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e',
    'unexpected bundled runtime',
  );
  // Compare every local executable and source asset, not only the ZIP's
  // transport checksum. A stale candidate must be rebuilt, never installed.
  let compared = 0;
  const same = (file, from = root) => {
    const local = join(from, file);
    // Cargo may hard-link its own binary in the build directory.
    // No such sharing is allowed for extracted executable files.
    check(
      realpathSync.native(local) === local && lstatSync(local).isFile(),
      'unexpected build input',
    );
    check(
      files.has(file) && readFileSync(local).equals(readFileSync(join(install, file))),
      'build and package differ',
    );
    compared++;
  };
  for (const file of ['omdc.exe', 'omdc-check.exe', 'omdc-cli.exe', 'WebView2Loader.dll'])
    same(file, join(runtime, 'portable-target', 'release'));
  for (const file of [
    'LICENSE',
    'THIRD_PARTY_NOTICES.md',
    'CHANGELOG.md',
    'SECURITY.md',
    'dist/index.html',
    'examples/order-flow.json',
    'packages/contracts/external-report.schema.json',
    'apps/web/src/thirdParty.json',
    'scripts/notices/webview2.txt',
    'scripts/icon.mjs',
    'skills/omdc/SKILL.md',
    'skills/omdc/agents/openai.yaml',
    'skills/omdc/references/commands.md',
  ])
    same(file);
  for (const dir of ['dist/assets', 'apps/server', 'packages/contracts']) {
    for (const file of readdirSync(join(root, dir))) {
      if (
        dir !== 'dist/assets' &&
        (!/^[\w-]+\.(ts|sql|cjs)$/.test(file) || file === 'main.ts' || file === 'server.ts')
      )
        continue;
      same(dir + '/' + file);
    }
  }
  check(
    readFileSync(join(install, 'START-HERE.txt'), 'utf8').includes(productVersion),
    'wrong startup guide',
  );
  return { total: files.size, compared };
}

// A per-launch PowerShell process retains the original child Process handle.
// Never locate a running OMDC instance by name or use a fixed HTTP port.
const probe = String.raw`
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$child=$null
$ui='unavailable'
$chosen=$false
$version=$false
$board=$false
$task=$false
$about=$false
$notices=$false
$openedAbout=$false
$openedNotices=$false
$started=$false
$closed=$false
$phase='window-helper'
try {
  # A hidden GUI can have no Process.MainWindowHandle. Only look on
  # this retained child's threads and accept its own titled window.
  Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Text;
using System.Runtime.InteropServices;
public static class DemoWindow {
  private delegate bool Callback(IntPtr window, IntPtr data);
  [DllImport("user32.dll")] private static extern bool EnumThreadWindows(uint thread, Callback visit, IntPtr data);
  [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window,out uint pid);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] private static extern int GetWindowText(IntPtr window,StringBuilder title,int n);
  [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr window,uint message,IntPtr w,IntPtr l);
  [DllImport("user32.dll")] private static extern IntPtr SendMessageTimeout(IntPtr window,uint message,IntPtr w,IntPtr l,uint flags,uint ms,out IntPtr result);
  static bool Owned(Process child,IntPtr window) {
    uint id;
    GetWindowThreadProcessId(window,out id);
    var text = new StringBuilder(128);
    GetWindowText(window,text,128);
    // Before the user has chosen a language the native title follows Windows.
    return !child.HasExited && id == child.Id &&
      (text.ToString()=="Oh My Dev Company · Demo" || text.ToString()=="Oh My Dev Company · 예시");
  }
  public static IntPtr Find(Process child) {
    if (child.HasExited) return IntPtr.Zero;
    IntPtr result=IntPtr.Zero;
    foreach (ProcessThread thread in child.Threads) {
      EnumThreadWindows((uint)thread.Id,delegate(IntPtr w,IntPtr ignored) {
        if(!Owned(child,w)) return true;
        result=w;
        return false;
      },IntPtr.Zero);
      if(result!=IntPtr.Zero) break;
    }
    return result;
  }
  public static bool Responsive(Process child,IntPtr window) {
    IntPtr result;
    return Owned(child,window) && SendMessageTimeout(window,0,IntPtr.Zero,IntPtr.Zero,2,1000,out result)!=IntPtr.Zero;
  }
  public static bool Close(Process child) {
    var window=Find(child);
    return window!=IntPtr.Zero && Owned(child,window) && PostMessage(window,16,IntPtr.Zero,IntPtr.Zero);
  }
}
'@
  $automation=$false
  try {
    Add-Type -AssemblyName UIAutomationClient
    Add-Type -AssemblyName UIAutomationTypes
    $automation=$true
  } catch {}
  $phase='launch'
  $timer=[Diagnostics.Stopwatch]::StartNew()
  $uiMs=$null
  $child=Start-Process -FilePath $env:SMOKE_BINARY -ArgumentList '--demo' -WorkingDirectory $env:SMOKE_INSTALL -WindowStyle Hidden -PassThru
  $phase='startup'
  $deadline=[DateTime]::UtcNow.AddSeconds(30)
  do {
    Start-Sleep -Milliseconds 250
    $child.Refresh()
    if ($child.HasExited) {throw 'premature exit'}
    $window=[DemoWindow]::Find($child)
    $demo=@(Get-ChildItem -LiteralPath $env:TEMP -Directory -Filter 'office-demo-*')
    $profile=@(Get-ChildItem -LiteralPath $env:WEBVIEW2_USER_DATA_FOLDER -Force).Count -gt 0
    $started=$window -ne [IntPtr]::Zero -and [DemoWindow]::Responsive($child,$window) -and $demo.Count -eq 1 -and $profile
  } until ($started -or [DateTime]::UtcNow -ge $deadline)
  if (!$started) {
    if (!$profile) {$phase='webview-profile'} elseif ($demo.Count -ne 1) {$phase='demo-directory'} else {$phase='window-response'}
    throw 'startup timeout'
  }
  $readyMs=$timer.ElapsedMilliseconds
  $phase='demo-database'
  $db=Join-Path $demo[0].FullName 'office.sqlite'
  if (!(Test-Path -LiteralPath $db -PathType Leaf)) {throw 'missing demo DB'}
  $phase='shutdown'
  if ($automation) {
    $deadline=[DateTime]::UtcNow.AddSeconds(18)
    do {
      Start-Sleep -Milliseconds 250
      try {
        $child.Refresh()
        if ($child.HasExited -or [DemoWindow]::Find($child) -ne $window) {break}
        $view=[System.Windows.Automation.AutomationElement]::FromHandle($window)
        if ($view.Current.ProcessId -ne $child.Id) {break}
        $nodes=$view.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
        $next=$null
        $ko=$null
        $en=$null
        foreach($node in $nodes) {
          $label=$node.Current.Name
          if ($label -like ('*' + $env:SMOKE_LABEL + '*')) {$version=$true}
          if ($label -like ('*' + $env:SMOKE_BOARD + '*')) {$board=$true}
          if ($label -like ('*' + $env:SMOKE_TASK + '*')) {$task=$true}
          if ($label -eq $env:SMOKE_HISTORY) {$about=$true}
          if ($label -eq $env:SMOKE_SEARCH) {$notices=$true}
          if ($node.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button) {
            if ($label -eq '한국어') {$ko=$node}
            if ($label -eq 'English') {$en=$node}
            if (!$openedAbout -and $label.StartsWith($env:SMOKE_LABEL)) {$next=$node}
            if ($openedAbout -and !$openedNotices -and $label -eq $env:SMOKE_NOTICES) {$next=$node}
          }
        }
        # Both choices must appear before the office and belong to this fresh demo.
        if (!$chosen -and !$version -and !$board -and !$task -and $null -ne $ko -and $null -ne $en -and [DemoWindow]::Find($child) -eq $window) {
          $select=if ($env:SMOKE_LANGUAGE -eq 'en') {$en} else {$ko}
          $invoke=$null
          if ($select.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern,[ref]$invoke)) {
            $invoke.Invoke()
            $chosen=$true
          }
        }
        if ($chosen -and $version -and $board -and $task -and $null -eq $uiMs) {$uiMs=$timer.ElapsedMilliseconds}
        # Invoke only the two reading controls on this child's current window.
        if ($null -ne $next -and $null -ne $uiMs -and [DemoWindow]::Find($child) -eq $window) {
          $invoke=$null
          $expand=$null
          $toggle=$null
          $canInvoke=$next.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern,[ref]$invoke)
          $canToggle=$next.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern,[ref]$toggle)
          $canExpand=$next.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern,[ref]$expand)
          if (!$openedAbout -and $next.Current.Name.StartsWith($env:SMOKE_LABEL)) {
            if ($canInvoke) {$invoke.Invoke(); $openedAbout=$true}
            elseif ($canExpand) {$expand.Expand(); $openedAbout=$true}
          } elseif ($openedAbout -and $about -and !$openedNotices -and $next.Current.Name -eq $env:SMOKE_NOTICES) {
            if ($canInvoke) {$invoke.Invoke(); $openedNotices=$true}
            elseif ($canToggle) {$toggle.Toggle(); $openedNotices=$true}
          }
        }
        if ($openedNotices -and $notices) {$ui='verified'}
        elseif ($nodes.Count -gt 0) {$ui='labels-not-verified'}
      } catch {} # The WebView may rebuild the accessibility tree while loading.
    } until ($ui -eq 'verified' -or [DateTime]::UtcNow -ge $deadline)
  }
} catch {
  Write-Output $phase
  throw 'isolated demo failed'
} finally {
  if ($null -ne $child) {
    $child.Refresh()
    if (!$child.HasExited -and [DemoWindow]::Close($child)) {
      if ($child.WaitForExit(15000)) {$closed=($child.ExitCode -eq 0)}
    }
    $child.Dispose()
    # The browser subprocesses may still be releasing the temporary profile.
    if ($closed) {Start-Sleep -Milliseconds 2800}
  }
}
if (!$closed) {Write-Output 'shutdown'; throw 'normal shutdown failed'}
@{windowMs=$readyMs; uiMs=$uiMs; window=$started; demoDatabase=$true; webViewProfile=$profile; uiAutomation=$ui; languageChoice=$chosen; versionLabel=$version; sampleProject=$board; sampleTask=$task; history=$about; licenses=$notices; normalExit=$closed} | ConvertTo-Json -Compress
`;

function launch(index) {
  const system = process.env.SystemRoot;
  const system32 = join(system, 'System32');
  const shell = join(system32, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const box = isolatedDirectory(join(qa, 'desktop-' + index));
  const folder = (name) => isolatedDirectory(join(box, name));
  const profile = folder('user');
  const local = folder('local');
  const temp = folder('temp');
  const webview = folder('webview2');
  const exe = join(install, 'omdc.exe');
  ordinary(exe);
  // Allowlist only. Don't carry agent credentials, developer homes, debugger
  // switches, proxy configuration or a WebView profile from another office.
  const env = {
    SystemRoot: system,
    windir: system,
    SystemDrive: system.slice(0, 2),
    ComSpec: join(system32, 'cmd.exe'),
    PATH: [system32, system, dirname(shell)].join(';'),
    USERPROFILE: profile,
    HOME: profile,
    APPDATA: folder('roaming'),
    LOCALAPPDATA: local,
    CODEX_HOME: folder('codex'),
    TEMP: temp,
    TMP: temp,
    TMPDIR: temp,
    WEBVIEW2_USER_DATA_FOLDER: webview,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
      '--disable-background-networking --disable-component-update --disable-sync --no-first-run',
    SMOKE_BINARY: exe,
    SMOKE_INSTALL: install,
    SMOKE_LANGUAGE: index === 1 ? 'ko' : 'en',
    SMOKE_LABEL:
      (index === 1 ? '앱 정보 및 업데이트 · 현재 버전 v' : 'About and updates · Current v') +
      productVersion,
    SMOKE_BOARD: index === 1 ? '주문 관리' : 'Orders',
    SMOKE_TASK:
      index === 1 ? '주문 목록 검색 조건 유지' : 'Keep order filters when returning to the list',
    SMOKE_HISTORY: index === 1 ? '변경 이력' : 'Release notes',
    SMOKE_SEARCH: index === 1 ? '오픈소스 검색' : 'Search open source',
    SMOKE_NOTICES: index === 1 ? '오픈소스 고지' : 'Open source notices',
  };
  for (const key of [
    'ProgramFiles',
    'ProgramFiles(x86)',
    'ProgramW6432',
    'PROCESSOR_ARCHITECTURE',
    'NUMBER_OF_PROCESSORS',
  ]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  if (index === 1 && isolation) checkPortableFolders(env);
  const run = spawnSync(
    shell,
    [
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand',
      Buffer.from(probe, 'utf16le').toString('base64'),
    ],
    { cwd: box, env, windowsHide: true, encoding: 'utf8', maxBuffer: 65536 },
  );
  if (run.error || run.status !== 0) {
    const step = run.stdout?.trim();
    const known = [
      'window-helper',
      'launch',
      'startup',
      'webview-profile',
      'demo-directory',
      'window-response',
      'demo-database',
      'shutdown',
    ];
    throw new SmokeError(known.includes(step) ? step : 'desktop probe failed');
  }
  const result = JSON.parse(run.stdout.trim());
  check(
    result.window && result.webViewProfile && result.demoDatabase && result.normalExit,
    'demo window or shutdown failed',
  );
  check(
    !existsSync(join(local, 'Oh My Dev Company', 'ai-office-os-data')),
    'unexpected regular office',
  );
  check(readdirSync(env.CODEX_HOME).length === 0, 'unexpected Codex state');
  return result;
}

// Exercise the shipped worker with a new LOCALAPPDATA. Read only the
// installation status. Never prepare a login, start Codex or open an office.
function checkPortableFolders(env) {
  const main = String.raw`
    import assert from 'node:assert/strict';
    import { existsSync, mkdirSync } from 'node:fs';
    import { join } from 'node:path';
    import { runtime } from './apps/server/runtimePaths.ts';
    import { checkCodexFolders, CodexError } from './apps/server/codex-process.ts';
    const parent = join(process.env.LOCALAPPDATA, 'Oh My Dev Company');
    assert(runtime.portable);
    assert.equal(runtime.data,join(parent,'ai-office-os-data'));
    assert.equal(existsSync(parent),false);
    assert.equal(checkCodexFolders(),'missing-home');
    assert.equal(existsSync(parent),false);
    mkdirSync(parent);
    mkdirSync(join(parent,'.codex'));
    assert.throws(checkCodexFolders,CodexError);
    assert.equal(existsSync(runtime.data),false);
  `;
  const isolated = isolatedDirectory(join(env.TEMP, 'probe'));
  const probe = spawnSync(
    join(install, 'runtime', 'node.exe'),
    [
      '--no-global-search-paths',
      '--no-warnings',
      '--experimental-strip-types',
      '--input-type=module',
      '-e',
      main,
    ],
    {
      cwd: install,
      env: { ...env, LOCALAPPDATA: isolated },
      windowsHide: true,
      timeout: 15000,
      maxBuffer: 65536,
    },
  );
  check(!probe.error && probe.status === 0, 'bundled worker folder isolation');
  console.log(
    'Portable worker confirmed missing login home and rejected an inherited config directory',
  );
}

let phase = 'checksum';
try {
  const { zip, packagedAt } = load();
  phase = 'archive validation and extraction';
  const files = unpack(zip);
  console.log('Portable ZIP verified', JSON.stringify({ productVersion, files }));
  for (const attempt of [1, 2]) {
    phase = 'isolated desktop launch ' + attempt;
    const result = launch(attempt);
    console.log('Demo', attempt, JSON.stringify(result));
    check(result.languageChoice, 'first launch did not offer both languages');
    check(result.uiAutomation === 'verified', 'screen contents not confirmed by UI Automation');
  }
  console.log('Two fresh demos. Persistent office upgrade and account access were not tested.');
  cleanVerifiedBuilds(packagedAt);
} catch (error) {
  // Never print local paths, application contents, command lines or environment details.
  console.error(
    'Portable smoke failed during ' + phase + '.',
    error instanceof SmokeError ? error.message : '',
  );
  process.exitCode = 1;
}
