// No projects, fixture selection, extra flags, or commands from the caller.
import { join, resolve } from 'node:path';
import { root } from './native-tools.mjs';
const qa = process.env.OMDC_QA_DIR;
if (
  process.argv.length !== 2 ||
  !qa ||
  resolve(qa, '../..') !== resolve(root) ||
  process.cwd() !== join(qa, 'project')
) {
  throw new Error('npm run qa -- scripts/order-benchmark.mjs 로 실행해 주세요.');
}
const { runChecks } = await import('../apps/server/developmentChecks.ts');
const { original, candidate, path, criterion, probe } = await import('./order-scenario.ts');
const result = await runChecks(original, candidate, [probe], [[path]], [criterion]);
const measured = result.timings?.get(criterion);
if (!measured) throw new Error(result.checks.join(' '));
console.log(
  JSON.stringify(
    {
      scenario: 'orders-v1',
      environment: [process.platform, process.arch, process.version, 'QuickJS WASM'],
      synthetic: true,
      liveService: false,
      before: '목록·건수·합계 별도 필터',
      after: '단일 순회',
      criterion,
      verdict: measured.verdict,
      reason: measured.reason,
      sample: measured.sample,
    },
    null,
    2,
  ),
);
// A noisy observation is a valid run. Do not count it as a performance pass.
if (!measured.sample) process.exitCode = 1;
