// Offline checks only. Do not run Codex, call an API or open its auth store.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { bundled, cargo, cargoBin, env, root, suffix } from './native-tools.mjs';

function report(name, ok, detail, required = true) {
  console.log('[' + (ok ? 'OK' : required ? 'FIX' : 'OPTIONAL') + '] ' + name + ' — ' + detail);
  if (!ok && required) process.exitCode = 1;
}

// Both setup screens use the same local checks. Missing build output is
// expected on the first pass and says nothing about the Store installation.
function showCodex(local, webBuilt) {
  console.log('Reviewed Codex CLI versions: ' + local.supportedVersions);
  if (local.installation === 'helper') {
    console.log(
      '[PENDING] Codex — Windows helper required to check the Store app. Run ' +
        (webBuilt ? '' : 'npm.cmd run build, then ') +
        'npm.cmd run native:build, then npm.cmd run doctor.',
    );
  } else {
    const messages = {
      verified: 'Windows app ' + local.release + ', verified CLI ' + local.version,
      missing: 'Install the Windows x64 Codex app from Microsoft Store and repeat this check.',
      unreviewed:
        'Windows app ' +
        local.release +
        ' has an unreviewed executable. Use the demo until a compatible Oh My Dev Company update is available.',
      unknown:
        'Could not verify the Store app. Check the installation and permissions, then retry.',
    };
    report('Codex', local.installation === 'verified', messages[local.installation], false);
  }
  const foldersOk = local.isolation === 'ready' || local.isolation === 'missing-home';
  report(
    'Codex folders',
    foldersOk,
    foldersOk
      ? 'Layout checked. Login is separate.'
      : 'Check folder isolation and permissions in README.md. No settings were changed.',
    false,
  );
  if (local.installation === 'verified' && foldersOk && webBuilt && !process.exitCode)
    console.log('For live work, run npm.cmd start and sign in with ChatGPT in the app.');
}

function version(command) {
  const result = spawnSync(command, ['--version'], {
    cwd: root,
    env: { ...env, RUSTUP_AUTO_INSTALL: '0' },
    encoding: 'utf8',
    windowsHide: true,
    timeout: 8000,
  });
  return result.status === 0 ? result.stdout.split(/\r?\n/)[0] : '';
}

const [major, minor] = process.versions.node.split('.').map(Number);
const supportedNode = major === 24 && minor >= 13;
const windows = process.platform === 'win32' && process.arch === 'x64';
report('Windows x64', windows, process.platform + ' ' + process.arch);
report('Node.js', supportedNode, process.version + ' (requires >=24.13.0 <25)');
const installed = ['typescript', 'vite', 'react'].every((pkg) =>
  existsSync(join(root, 'node_modules', pkg, 'package.json')),
);
report('Node packages', installed, installed ? 'found' : 'Run npm.cmd ci --ignore-scripts');
for (const tool of [cargo, bundled ? join(cargoBin, 'rustc' + suffix) : 'rustc']) {
  const info = version(tool);
  report('Rust', Boolean(info), info || 'Install stable Rust with Cargo and a C/C++ toolchain.');
}
if (windows) {
  const git = version('C:\\Program Files\\Git\\cmd\\git.exe');
  report(
    'Git for development',
    Boolean(git),
    git || 'Install Git for Windows in Program Files.',
    false,
  );
}
if (windows && supportedNode) {
  const { diagnoseCodex } = await import('../apps/server/codexDiagnostics.ts');
  showCodex(await diagnoseCodex(), existsSync(join(root, 'dist', 'index.html')));
}
console.log(
  process.exitCode
    ? 'Resolve the [FIX] items and run npm.cmd run doctor again.'
    : 'Try npm.cmd run build and npm.cmd run demo. The demo needs no Codex app or login.',
);
