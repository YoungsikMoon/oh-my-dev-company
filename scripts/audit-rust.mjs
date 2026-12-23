import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { env, root } from './native-tools.mjs';
import { verifiedTool } from './qa-tool.mjs';

const audit = await verifiedTool(
  'https://github.com/rustsec/rustsec/releases/download/cargo-audit/v0.23.0/cargo-audit-x86_64-pc-windows-msvc-v0.23.0.zip',
  'aafeb61206730029601a72e669a12231f8674427e6248d02f6cb382cb36d56b4',
  'cargo-audit-x86_64-pc-windows-msvc-v0.23.0/cargo-audit.exe',
);

// Download the public database once. Compare both lockfiles locally.
for (const app of ['native', 'desktop']) {
  const result = spawnSync(
    audit,
    [
      'audit',
      '--db',
      resolve('advisories'),
      '--file',
      join(root, 'apps', app, 'Cargo.lock'),
      ...(app === 'desktop' ? ['--no-fetch'] : []),
    ],
    { env, stdio: 'inherit', windowsHide: true },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) process.exitCode = 1;
}
