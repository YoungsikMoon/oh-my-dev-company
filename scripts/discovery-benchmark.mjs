// npm.cmd run qa -- scripts/discovery-benchmark.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { root } from './native-tools.mjs';
import { discoverSources } from '../apps/server/sourceDiscovery.ts';

const qa = process.env.OMDC_QA_DIR;
assert(qa && /^qa-[a-zA-Z0-9]{6}$/.test(basename(qa)));
assert.equal(dirname(qa), join(root, '.runtime'));
const project = realpathSync.native(process.cwd());
assert.equal(project, join(qa, 'project'));

function git(...args) {
  execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@localhost', ...args], {
    cwd: project,
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
    },
    windowsHide: true,
  });
}
git('init', '--quiet', '--template=', '--initial-branch=main');
mkdirSync('src');
const count = 3000;
for (let i = 0; i < count; i++)
  writeFileSync('src/f' + i + '.ts', 'export const n = 42;\n// ' + 'example '.repeat(500));
writeFileSync('src/invoice.ts', "import { cents } from './minor'; export const invoice = cents;");
writeFileSync('src/minor.ts', 'export const cents = 100;');
writeFileSync('src/invoice.test.ts', "import './invoice';");
git('add', '--', 'src');
git('commit', '-qm', 'fixture');

const times = [];
let scanned, selected;
const before = process.memoryUsage().rss;
for (let i = 0; i < 6; i++) {
  const start = performance.now();
  const result = discoverSources(project, ['src'], 'src/invoice.ts');
  if (i) times.push(Math.round(performance.now() - start));
  selected = result.paths.length;
  scanned = result.scanned;
  assert.deepEqual(result.paths.sort(), ['src/invoice.test.ts', 'src/invoice.ts', 'src/minor.ts']);
}
console.log(
  JSON.stringify({
    files: count + 3,
    selected,
    scanned,
    timesMs: times,
    medianMs: times.toSorted((a, b) => a - b)[2],
    initialRssKiB: Math.round(before / 1024),
    maxRssKiB: process.resourceUsage().maxRSS,
  }),
);
