// npm.cmd run qa -- scripts/scenario-benchmark.mjs [--from-014]
// Fixed answers. The original assertions exercise real Git, SQLite, review,
// QuickJS and the browser. No credentials or user workspace are required.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { root, target } from './native-tools.mjs';

const qa = process.env.OMDC_QA_DIR;
assert(qa && /^qa-[a-zA-Z0-9]{6}$/.test(basename(qa)));
assert.equal(dirname(qa), join(root, '.runtime'));
assert.equal(realpathSync.native(process.cwd()), join(qa, 'project'));
assert.equal(process.platform, 'win32');
const cases = [
  ['analysis', '자동 배정은 단순 지시를', 3, 0],
  ['fix', '명시한 모듈 개발과 독립 QA', 3, 0],
  ['feature', '두 도메인의 개발자는', 5, 0],
  ['parallel', '설문 임시 저장 · 두 패키지', 4, 0],
  ['repair', '자동 보완은 같은 격리 작업본에서', 6, 1],
  ['browser', '브라우저 QA 통합 · 화면 오류', 4, 1],
  ['memory', '승인한 기억은 최초 기술이사만', 6, 1],
];
const pattern = '^(' + cases.map((c) => c[1]).join('|') + ')';
const variants = [
  [
    'before',
    process.argv.includes('--from-014')
      ? 'f0460d36d5c31d69a539f38ebf896b045eef6792'
      : '166ef3875162c7cf7c680d8cc9773dbee91fbbd1',
  ],
  ['after', 'HEAD'],
];
const repeat = 3;

function capture(tree) {
  const project = join(process.cwd(), tree.slice(0, 10));
  mkdirSync(project);
  const input = execFileSync(
    'git',
    [
      'archive',
      '--format=tar',
      tree,
      'apps/server',
      'apps/web/src',
      'examples',
      'packages',
      'scripts',
      'tests',
      'package.json',
    ],
    { cwd: root, windowsHide: true, maxBuffer: 32 * 1024 * 1024 },
  );
  execFileSync('tar', ['-xf', '-'], { cwd: project, input, windowsHide: true });
  const bin = join(project, '.runtime', 'rust-local', 'target', 'release');
  mkdirSync(bin, { recursive: true });
  copyFileSync(join(target, 'release', 'omdc-check.exe'), join(bin, 'omdc-check.exe'));
  // Add measurement only to the disposable test copies, never to production.
  for (const [file, fn, variable] of [
    ['live', 'fixture', 'calls'],
    ['team-goal', 'run', 'prompts'],
  ]) {
    const path = join(project, 'tests', file + '.test.ts');
    const old = readFileSync(path, 'utf8');
    const point = old.indexOf('\n', old.indexOf('async function ' + fn + '('));
    const declaration = variable + ': string[] = [];';
    const offset = old.indexOf(declaration, point) + declaration.length;
    assert(point > 0 && offset > point);
    const measured =
      old.slice(0, point) +
      `
 const benchTick=performance.now(), benchCpu=process.cpuUsage();
 ` +
      old.slice(point, offset) +
      `
 t.after(()=>{
 const cpu=process.cpuUsage(benchCpu);
 console.log('omdc-sample '+JSON.stringify({
  name:t.name,calls:${variable}.length,
  bytes:${variable}.reduce((n,p)=>n+Buffer.byteLength(p),0),
  wallMs:Math.round(performance.now()-benchTick),
  cpuMs:Math.round((cpu.user+cpu.system)/1000),maxRssKiB:process.resourceUsage().maxRSS
 }));
 });
 ` +
      old.slice(offset);
    writeFileSync(path, measured);
  }
  return project;
}
function stats(values) {
  const sorted = values.sort((a, b) => a - b);
  return [sorted[1], sorted[0], sorted[2]];
}

const samples = new Map();
const probe = process.argv.includes('--probe');
const todo = (probe ? variants.slice(0, 1) : variants).map(([name, revision]) => {
  const tree = execFileSync('git', ['rev-parse', revision + '^{tree}'], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
  }).trim();
  assert.match(tree, /^[a-f0-9]{40}$/);
  console.log(name, tree);
  return { name, project: capture(tree) };
});
for (let i = 0; i < (probe ? 1 : repeat); i++) {
  for (const { name, project } of i % 2 ? todo.toReversed() : todo) {
    const out = execFileSync(
      process.execPath,
      [
        '--experimental-strip-types',
        '--test',
        '--test-reporter=tap',
        '--test-concurrency=1',
        '--test-name-pattern=' + pattern,
        'tests/live.test.ts',
        'tests/team-goal.test.ts',
      ],
      {
        cwd: project,
        encoding: 'utf8',
        windowsHide: true,
        env: { ...process.env, OMDC_BROWSER_UI: '0', OMDC_BROWSER_QA: '1' },
      },
    );
    assert.match(out, /# pass 7\b/);
    assert.match(out, /# skipped 0\b/);
    const rows = [...out.matchAll(/omdc-sample (\{[^\n]*\})/g)].map((m) => JSON.parse(m[1]));
    assert.equal(rows.length, cases.length);
    for (const [id, title, calls, repairs] of cases) {
      const row = rows.find((x) => x.name.startsWith(title));
      assert(row && row.bytes > 0, id);
      assert.equal(row.calls, calls, id);
      const key = name + ' ' + id;
      if (!samples.has(key)) samples.set(key, []);
      samples.get(key).push({ ...row, repairs });
    }
    console.log('Passed', name, i + 1);
  }
}
if (probe) console.log('Baseline checks', samples.size);
else
  for (const [key, rows] of samples) {
    assert.equal(rows.length, repeat);
    const values = Object.fromEntries(
      ['bytes', 'wallMs', 'cpuMs', 'maxRssKiB'].map((k) => [k, stats(rows.map((r) => r[k]))]),
    );
    console.log(
      'Summary',
      JSON.stringify({
        key,
        n: rows.length,
        calls: rows[0].calls,
        repairs: rows[0].repairs,
        ...values,
      }),
    );
  }
