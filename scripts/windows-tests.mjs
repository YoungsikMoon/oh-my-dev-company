// Run from scripts/qa.mjs. Install test-only packages in its empty project so
// node_modules never mixes with the product or survives a failed test.
import { spawnSync } from 'node:child_process';
import {
  constants,
  copyFileSync,
  existsSync,
  realpathSync,
  writeFileSync,
  readFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { root, target } from './native-tools.mjs';
import { withSandbox } from '../apps/server/localSandbox.ts';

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
// Exercise the installed tooling before running the slower project scenarios.
// Only this generated fixture can report diagnostics. User projects never do.
await withSandbox({ signal: new AbortController().signal, check() {} }, async (box) => {
  const cwd = box.project;
  await box.installCopy(join(project, 'node_modules'), cwd);
  const preload = join(dirname(cwd), 'checkedVitest.cjs');
  const diagnostic = join(cwd, 'diagnostic.cjs');
  const output = join(box.scratch, 'toolchain.json');
  writeFileSync(join(cwd, 'package.json'), '{"private":true,"type":"module"}');
  writeFileSync(
    join(cwd, 'sample.test.ts'),
    "import {it,expect} from 'vitest'; it('adds',()=>expect(1+2).toBe(3));",
  );
  writeFileSync(diagnostic, 'process.stderr.write = process.stdout.write.bind(process.stdout);');
  const args = ['--require', diagnostic, '--require', preload];
  for (const [stage, command] of [
    ['rollup', ['-e', "require('rollup')"]],
    [
      'esbuild',
      [
        '-e',
        "require('esbuild').transform('let x: number = 2', {loader:'ts'}).catch(e=>{console.error(e); process.exitCode=1})",
      ],
    ],
    [
      'vitest',
      [
        'node_modules/vitest/vitest.mjs',
        'run',
        'sample.test.ts',
        '--pool=threads',
        '--configLoader=runner',
        '--execArgv=--preserve-symlinks',
        '--execArgv=--preserve-symlinks-main',
        '--execArgv=--require=' + preload,
        '--maxWorkers=1',
        '--no-file-parallelism',
        '--reporter=json',
        '--outputFile',
        output,
      ],
    ],
  ]) {
    const { code, stdout } = await box.run(cwd, [...args, ...command]);
    if (code !== 0 || (stage === 'vitest' && !existsSync(output))) {
      const diagnostics = stdout + ' ' + (existsSync(output) ? readFileSync(output, 'utf8') : '');
      const safe = diagnostics
        .replaceAll(qa, '<QA>')
        .replaceAll(qa.replaceAll('\\', '\\\\'), '<QA>')
        .replaceAll(root, '<root>')
        .replaceAll(root.replaceAll('\\', '/'), '<root>/')
        .slice(0, 2600);
      throw new Error('Windows fixture ' + stage + ' failed (' + code + ') ' + safe);
    }
    console.log('Windows fixture passed', stage);
  }
});
if (process.argv[2] === '--probe') process.exit(0);
run(root, ['--experimental-strip-types', '--test', '--test-concurrency=1', 'tests/*.test.ts'], {
  ...process.env,
  OMDC_TEST_MODULES: join(project, 'node_modules'),
  OMDC_BROWSER_QA: '1',
  OFFICE_NATIVE_EXE: server,
});
