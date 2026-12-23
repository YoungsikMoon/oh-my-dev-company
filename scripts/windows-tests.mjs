// Run from scripts/qa.mjs. Install test-only packages in its empty project so
// node_modules never mixes with the product or survives a failed test.
import { spawnSync } from 'node:child_process';
import { constants, copyFileSync, existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { root, target } from './native-tools.mjs';

const qa = process.env.OMDC_QA_DIR;
const npm = process.env.npm_execpath;
const project = process.cwd();
if (
  !qa ||
  !npm ||
  process.platform !== 'win32' ||
  process.arch !== 'x64' ||
  realpathSync.native(project) !== join(qa, 'project') ||
  !qa.startsWith(join(root, '.runtime', 'qa-'))
) {
  throw new Error('Windows x64에서 npm.cmd run qa -- scripts/windows-tests.mjs로 실행하세요.');
}

const server = join(target, 'debug', 'oh-my-dev-company.exe');
if (!existsSync(server) || !existsSync(join(target, 'release', 'omdc-check.exe'))) {
  throw new Error('먼저 npm.cmd run build와 npm.cmd run native:test를 실행하세요.');
}

function run(cwd, args, env = process.env) {
  const result = spawnSync(process.execPath, args, {
    cwd,
    env,
    stdio: 'inherit',
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

for (const name of ['package.json', 'package-lock.json']) {
  copyFileSync(join(root, 'scripts/windows-fixture', name), name, constants.COPYFILE_EXCL);
}
run(project, [
  npm,
  'ci',
  '--prefix',
  project,
  '--ignore-scripts',
  '--no-audit',
  '--no-fund',
  '--logs-dir',
  qa,
]);
run(root, ['--experimental-strip-types', '--test', '--test-concurrency=1', 'tests/*.test.ts'], {
  ...process.env,
  OMDC_TEST_MODULES: join(project, 'node_modules'),
  OFFICE_NATIVE_EXE: server,
});
