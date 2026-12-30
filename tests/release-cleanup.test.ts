import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';

const windows = { skip: process.platform !== 'win32' };
const tag = 'Signature: 8a477f597d28d172789f06886806bc55\n';

function fixture(t: TestContext, linkedTarget = false) {
  const folder = mkdtempDisposableSync(join(tmpdir(), 'release-cache-'));
  t.after(() => folder.remove());
  const root = realpathSync.native(folder.path);
  const runtime = join(root, '.runtime');
  if (linkedTarget) {
    mkdirSync(runtime);
    mkdirSync(join(root, 'other-target'));
    symlinkSync(join(root, 'other-target'), join(runtime, 'portable-target'), 'junction');
  }
  const debug = join(runtime, 'rust-local/target/debug');
  const portable = join(runtime, 'portable-target/release');
  const put = (file: string, content = 'keep') => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
    return file;
  };
  const cache = (profile: string) => join(profile, 'build/oh-my-dev-company/abc/obj');
  for (const profile of [debug, portable]) {
    put(join(dirname(profile), 'CACHEDIR.TAG'), tag);
    for (const lock of ['.cargo-lock', '.cargo-build-lock', '.cargo-artifact-lock'])
      put(join(profile, lock), '');
    put(cache(profile));
  }
  const scripts = join(root, 'scripts');
  mkdirSync(scripts);
  for (const name of ['release-cleanup.mjs', 'portable-smoke.mjs'])
    copyFileSync(new URL('../scripts/' + name, import.meta.url), join(scripts, name));
  const run = put(
    join(root, 'run.mjs'),
    "import { cleanVerifiedBuilds } from './scripts/release-cleanup.mjs';\n" +
      'cleanVerifiedBuilds(Date.now());',
  );
  const clean = (keep = false) => {
    const result = spawnSync(process.execPath, [run], {
      cwd: scripts,
      env: { ...process.env, OMDC_KEEP_BUILD_CACHE: keep ? '1' : '0' },
      encoding: 'utf8',
      windowsHide: true,
    });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout + result.stderr;
  };
  return { root, runtime, debug, portable, cache, clean, put };
}

test(
  '릴리스 중간 파일만 정리하고 실행 파일, ZIP, 백업과 다른 작업 트리를 보존한다',
  windows,
  (t) => {
    const { runtime, debug, portable, cache, clean, put } = fixture(t);
    const keep = [
      put(join(debug, 'omdc.exe')),
      put(join(runtime, 'rust-local/target/release/build/keep')),
      put(join(runtime, 'rust-local/target/release/omdc.exe')),
      put(join(runtime, 'releases/OMDC.zip')),
      put(join(runtime, 'releases/OMDC.zip.sha256')),
      put(join(runtime, 'previous-omdc/omdc.exe')),
      put(join(runtime, 'next/.runtime/portable-target/release/build/keep')),
      join(portable, 'omdc-cli.exe'),
    ];
    linkSync(cache(portable), keep.at(-1)!);
    clean(true);
    for (const dir of [debug, portable]) assert.ok(existsSync(cache(dir)));
    const result = clean();
    for (const dir of [debug, portable]) {
      assert.ok(!existsSync(join(dir, 'build')), result);
      assert.ok(existsSync(join(dir, '.cargo-lock')));
    }
    for (const file of keep) assert.equal(readFileSync(file, 'utf8'), 'keep');
    assert.match(clean(), /정리할 파일 없음/);
  },
);

test('패키지보다 새로운 빌드와 Cargo로 확인되지 않는 폴더를 보존한다', windows, (t) => {
  const { debug, portable, cache, clean, put } = fixture(t);
  put(join(dirname(debug), 'CACHEDIR.TAG'), 'unknown');
  const later = new Date(Date.now() + 3600000);
  utimesSync(cache(portable), later, later);
  const result = clean();
  assert.match(result, /캐시 표시/);
  assert.match(result, /ZIP 생성 후/);
  for (const dir of [debug, portable]) assert.ok(existsSync(cache(dir)));
});

test('중간 파일 내부의 정션과 상위 디렉터리 정션을 따라가지 않는다', windows, (t) => {
  const { root, debug, portable, cache, clean, put } = fixture(t, true);
  const other = put(join(root, 'outside/safe'));
  symlinkSync(dirname(other), join(debug, 'build/link'), 'junction');
  const result = clean();
  for (const dir of [debug, portable]) assert.ok(existsSync(cache(dir)), result);
  assert.equal(readFileSync(other, 'utf8'), 'keep');
});

test(
  '다른 프로세스가 Cargo 잠금을 잡은 빌드는 건너뛰고 해제 후 다시 정리한다',
  windows,
  async (t) => {
    const { debug, portable, cache, clean } = fixture(t);
    const shell = join(process.env.SystemRoot!, 'System32/WindowsPowerShell/v1.0/powershell.exe');
    const holder = spawn(
      shell,
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `
    $ErrorActionPreference='Stop'
    $path=[IO.Path]::Combine([Environment]::CurrentDirectory,'.cargo-build-lock')
    $file=[IO.File]::Open($path,'Open','ReadWrite','ReadWrite')
    try {
      $file.Lock(0, 1)
      [Console]::WriteLine('locked')
      [Console]::ReadLine() | Out-Null
    } finally { $file.Dispose() }
  `,
      ],
      { cwd: debug, windowsHide: true, timeout: 30000 },
    );
    const closed = once(holder, 'close');
    try {
      const ready = await Promise.race([once(holder.stdout, 'data'), closed]);
      assert.match(String(ready[0]), /locked/);
      assert.match(clean(), /Cargo 잠금/);
      assert.ok(existsSync(cache(debug)));
      assert.ok(!existsSync(cache(portable)));
    } finally {
      holder.stdin.end('\n');
      await closed;
    }
    clean();
    assert.ok(!existsSync(cache(debug)));
  },
);

test('ZIP 검증에 실패한 경우 두 빌드를 모두 남긴다', windows, (t) => {
  const { root, runtime, debug, portable, cache, put } = fixture(t);
  const qa = join(runtime, 'qa-ABC123');
  const project = join(qa, 'project');
  mkdirSync(project, { recursive: true });
  put(join(root, 'packages/contracts/product.ts'), "export const productVersion = '1.0.0';");
  const zip = put(join(runtime, 'releases/OMDC-1.0.0-windows-x64.zip'));
  put(zip + '.sha256', 'invalid');
  const result = spawnSync(process.execPath, [join(root, 'scripts/portable-smoke.mjs')], {
    cwd: project,
    env: { ...process.env, OMDC_QA_DIR: qa, OMDC_KEEP_BUILD_CACHE: '0' },
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /package checksum/);
  for (const dir of [debug, portable]) assert.ok(existsSync(cache(dir)));
});
