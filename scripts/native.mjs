import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { cargo, env, root, suffix, target } from './native-tools.mjs';

function run(command, args, environment = process.env) {
  const result = spawnSync(command, args, { cwd: root, env: environment, stdio: 'inherit' });
  if (result.error) {
    console.error(
      command === cargo ? 'Rust와 Cargo 설치 경로를 확인해 주세요.' : result.error.message,
    );
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const mode = process.argv[2];
if (mode === 'cli-test' && process.argv[3] === '--live-codex' && process.env.OMDC_QA_DIR) {
  run(
    cargo,
    [
      'test',
      '--locked',
      '--manifest-path',
      'apps/native/Cargo.toml',
      'agent::tests::live_cli_development',
      '--',
      '--ignored',
      '--exact',
      '--nocapture',
    ],
    env,
  );
  process.exit(0);
}
if (mode === 'director-test' && process.argv[3] === '--live-codex' && process.env.OMDC_QA_DIR) {
  run(
    cargo,
    [
      'test',
      '--locked',
      '--manifest-path',
      'apps/native/Cargo.toml',
      'http::director_tests::live_director_review',
      '--',
      '--ignored',
      '--exact',
      '--nocapture',
    ],
    env,
  );
  process.exit(0);
}
if (!['serve', 'demo', 'build', 'test', 'desktop', 'check'].includes(mode)) process.exit(2);
const desktop = mode === 'desktop';
const manifest = (name) => ['--manifest-path', 'apps/' + name + '/Cargo.toml'];
// Desktop builds reference the native library but do not build its standalone
// Windows AppContainer launcher. Never substitute a host shell if it is missing.
if (process.platform === 'win32' && (desktop || mode === 'test')) {
  run(cargo, ['build', '--locked', '--release', ...manifest('native'), '--bin', 'omdc-check'], env);
}
if (desktop) {
  run(cargo, ['build', '--locked', ...manifest('native'), '--bin', 'omdc-cli'], env);
}
if (mode === 'check') {
  for (const app of ['native', 'desktop']) {
    run(cargo, ['fmt', ...manifest(app), '--', '--check'], env);
    run(
      cargo,
      ['clippy', ...manifest(app), '--locked', '--all-targets', '--', '-D', 'warnings'],
      env,
    );
  }
} else {
  if (!existsSync(join(root, 'dist/index.html'))) {
    console.error('먼저 npm.cmd run build 명령으로 화면을 빌드해 주세요.');
    process.exit(1);
  }
  const release = mode !== 'test' && !desktop;
  const binary = join(
    target,
    release ? 'release' : 'debug',
    (desktop ? 'omdc' : 'oh-my-dev-company') + suffix,
  );
  if (mode === 'test') {
    run(cargo, ['test', '--locked', ...manifest('native')], env);
  }
  run(
    cargo,
    [
      'build',
      '--locked',
      ...manifest(desktop ? 'desktop' : 'native'),
      ...(release ? ['--release'] : []),
    ],
    env,
  );
  if (mode === 'test') {
    run(process.execPath, ['--experimental-strip-types', '--test', 'tests/native.test.ts'], {
      ...process.env,
      OFFICE_NATIVE_EXE: binary,
    });
  } else if (mode === 'build') {
    console.log(binary);
  } else {
    run(binary, mode === 'demo' ? ['--demo'] : []);
  }
}
