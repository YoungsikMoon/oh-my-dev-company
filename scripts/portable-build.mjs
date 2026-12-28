// Build into a separate target so an installed development instance can stay open.
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { cargo, env, root } from './native-tools.mjs';

if (process.platform !== 'win32' || process.arch !== 'x64')
  throw new Error('Windows x64 is required.');

const flags = env.CARGO_ENCODED_RUSTFLAGS
  ? env.CARGO_ENCODED_RUSTFLAGS.split('\x1f')
  : (env.RUSTFLAGS ?? '').split(/\s+/).filter(Boolean);
// A shared toolchain or Cargo registry can live outside both the checkout
// and the user profile. Keep those machine-specific paths out of panic text.
for (const [source, destination] of [
  [homedir(), '/build/user'],
  [resolve(root), '/build/omdc'],
  [env.CARGO_HOME, '/build/cargo'],
  [env.RUSTUP_HOME, '/build/rustup'],
]) {
  if (!source) continue;
  const path = resolve(root, source);
  flags.push('--remap-path-prefix=' + path + '=' + destination);
  flags.push('--remap-path-prefix=' + path.replaceAll('\\', '/') + '=' + destination);
}
const options = {
  cwd: root,
  env: {
    ...env,
    CARGO_ENCODED_RUSTFLAGS: flags.join('\x1f'),
    CARGO_TARGET_DIR: join(root, '.runtime/portable-target'),
  },
  windowsHide: true,
  stdio: 'inherit',
};
for (const [app, binary] of [
  ['desktop', 'omdc'],
  ['native', 'omdc-check'],
  ['native', 'omdc-cli'],
]) {
  execFileSync(
    cargo,
    [
      'build',
      '--locked',
      '--release',
      '--manifest-path',
      'apps/' + app + '/Cargo.toml',
      '--bin',
      binary,
    ],
    options,
  );
}
