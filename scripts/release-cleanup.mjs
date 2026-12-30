// Only the verified Windows ZIP path calls this. The QA runner's cwd is a
// disposable project, so derive the checkout from this module, never from cwd.
import { spawnSync } from 'node:child_process';
import { realpathSync, statfsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Keep the Windows byte-range locks open across inspection and deletion. Cargo
// can hard-link a binary into build/, so never change file attributes or follow
// reparse points. No directory names are accepted from flags or the environment.
const cleanup = String.raw`
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath([Environment]::CurrentDirectory)
$cutoff = [DateTimeOffset]::FromUnixTimeMilliseconds([long]$env:OMDC_PACKAGE_MS).UtcDateTime
function Assert-OrdinaryItem($path, $directory) {
  $attrs = [IO.File]::GetAttributes($path)
  if (($attrs -band [IO.FileAttributes]::ReparsePoint) -or
      [bool]($attrs -band [IO.FileAttributes]::Directory) -ne $directory) { throw 'unsafe' }
}
function Clear-ProfileBuild($profilePath) {
  $handles = @()
  try {
    $parents = @($root)
    $profileDir = $root
    foreach ($part in $profilePath.Split('/')) {
      $profileDir = [IO.Path]::Combine($profileDir, $part)
      if (![IO.Directory]::Exists($profileDir)) { return 'absent' }
      Assert-OrdinaryItem $profileDir $true
      $parents += $profileDir
    }
    $build = [IO.Path]::Combine($profileDir, 'build')
    if (![IO.Directory]::Exists($build)) { return 'absent' }
    Assert-OrdinaryItem $build $true
    $tag = [IO.Path]::Combine([IO.Path]::GetDirectoryName($profileDir), 'CACHEDIR.TAG')
    Assert-OrdinaryItem $tag $false
    if (([IO.FileInfo]::new($tag)).Length -gt 1024 -or
        ![IO.File]::ReadAllText($tag).StartsWith('Signature: 8a477f597d28d172789f06886806bc55')) {
      return 'unsafe'
    }
    foreach ($name in '.cargo-lock', '.cargo-build-lock', '.cargo-artifact-lock') {
      $path = [IO.Path]::Combine($profileDir, $name)
      Assert-OrdinaryItem $path $false
      try {
        $handle = [IO.File]::Open($path, 'Open', 'ReadWrite', 'ReadWrite')
        $handles += $handle
        $handle.Lock(0, 1)
      } catch { return 'busy' }
    }
    $pending = [Collections.Generic.Stack[IO.DirectoryInfo]]::new()
    $pending.Push([IO.DirectoryInfo]::new($build))
    while ($pending.Count) {
      $dir = $pending.Pop()
      if ($dir.LastWriteTimeUtc -gt $cutoff) { return 'newer' }
      foreach ($item in $dir.EnumerateFileSystemInfos()) {
        if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
            ($item -is [IO.FileInfo] -and $item.IsReadOnly) -or
            $item.Name -in '.git','.env','codex-home','ai-office-os-data') { return 'unsafe' }
        if ($item.LastWriteTimeUtc -gt $cutoff) { return 'newer' }
        if ($item -is [IO.DirectoryInfo]) { $pending.Push($item) }
      }
    }
    foreach ($path in $parents + $build) { Assert-OrdinaryItem $path $true }
    if ((Resolve-Path -LiteralPath $build).ProviderPath -cne $build) { return 'unsafe' }
    [IO.Directory]::Delete($build, $true)
    return 'removed'
  } catch { return 'skipped' }
  finally { foreach ($handle in $handles) { $handle.Dispose() } }
}
Clear-ProfileBuild '.runtime/rust-local/target/debug'
Clear-ProfileBuild '.runtime/portable-target/release'
`;

const reasons = {
  absent: '정리할 파일 없음',
  removed: '중간 파일 정리 완료',
  busy: 'Cargo 잠금을 얻지 못해 보존',
  newer: 'ZIP 생성 후 변경되어 보존',
  unsafe: '경로 또는 캐시 표시를 확인할 수 없어 보존',
  skipped: '경로 확인 또는 정리 미완료',
};

function available(root) {
  const { bavail, bsize } = statfsSync(root);
  return bavail * bsize;
}

export function cleanVerifiedBuilds(packagedAt) {
  if (process.env.OMDC_KEEP_BUILD_CACHE === '1') {
    console.log('릴리스 빌드 캐시를 유지합니다.');
    return;
  }
  if (!Number.isFinite(packagedAt) || packagedAt <= 0 || packagedAt > Date.now()) {
    console.warn('ZIP 생성 시각을 확인할 수 없어 빌드 캐시를 유지합니다.');
    return;
  }
  // Housekeeping must never turn a successful smoke test into a failed release.
  try {
    const root = realpathSync.native(fileURLToPath(new URL('../', import.meta.url)));
    const before = available(root);
    const shell = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
    const result = spawnSync(shell, ['-NoProfile', '-NonInteractive', '-Command', cleanup], {
      cwd: root,
      env: { ...process.env, OMDC_PACKAGE_MS: String(Math.floor(packagedAt)) },
      windowsHide: true,
      encoding: 'utf8',
      timeout: 120000,
    });
    const states = result.stdout?.trim().split(/\r?\n/);
    if (result.status !== 0 || states?.length !== 2) throw new Error('cleanup unavailable');
    for (const [i, label] of ['디버그', '배포용'].entries()) {
      const state = states[i];
      const log = ['absent', 'removed'].includes(state) ? console.log : console.warn;
      log(label + ' 빌드 · ' + (reasons[state] ?? reasons.skipped));
    }
    if (states.includes('removed')) {
      const gained = Math.max(0, available(root) - before);
      console.log('드라이브 여유 공간 증가량 약 ' + (gained / 1024 ** 2).toFixed(1) + ' MiB');
    }
  } catch {
    console.warn('릴리스 검증은 통과했으나 빌드 캐시 정리 결과를 확인하지 못했습니다.');
  }
}
