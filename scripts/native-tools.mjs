// Keep build tools, native artifacts and temporary compiler files local to
// this checkout. Never pass the compiler's customized PATH/TEMP to Codex.

import { existsSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../', import.meta.url));
const local = join(root, '.runtime', 'rust-local');
export const target = join(local, 'target');
export const suffix = process.platform === 'win32' ? '.exe' : '';
const cargoHome = join(local, 'cargo');
export const cargoBin = join(cargoHome, 'bin');
export const bundled = existsSync(join(cargoBin, 'cargo' + suffix));
export const cargo = bundled ? join(cargoBin, 'cargo' + suffix) : 'cargo';
export const env = { ...process.env, CARGO_TARGET_DIR: target };
if (bundled) {
  env.CARGO_HOME = cargoHome;
  env.RUSTUP_HOME = join(local, 'rustup');
  env.PATH = [cargoBin, join(local, 'w64devkit', 'bin'), process.env.PATH].join(delimiter);
  // Tests and demos already have a per-run directory shared with the Node workers.
  if (!env.OMDC_QA_DIR) env.TMP = env.TEMP = local;
  env.CARGO_BUILD_JOBS ??= '4';
  // The GNU driver uses the system codepage on Korean Windows paths.
  env.RUSTFLAGS ??= '-C link-self-contained=yes -C linker=rust-lld -C linker-flavor=ld.lld';
}
