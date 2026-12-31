import { existsSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { installedVitest, assertVitestGrant } from './verifiedVitest.ts';
import { checkoutCheckBase, checkoutCheckTree } from './developmentGit.ts';
import { checkedPath, textFile } from './inventory-files.ts';
import { CheckFailure, type CheckBox, type CheckPermission, withSandbox } from './localSandbox.ts';
import { CheckExecutionFailure } from './languageRuntimes.ts';
import type { Source } from './analysisPolicy.ts';
import { testPath } from './testPaths.ts';
import {
  checkChanges,
  checkPackages,
  type CheckPackage,
  testFilters,
  rustTestNames,
} from './checkPackages.ts';

const normalize = (path: string) => path.replaceAll('\\', '/').toLowerCase();

interface Request extends CheckPermission {
  root: string;
  dir: string;
  base: string;
  tree: string;
  original: Source[];
  current: Source[];
}

type Progress = { phase: string; record: (check: string) => void };

// Counts and TS diagnostic codes only. Test output, exception messages and file
// contents never go to Codex, reports or the delivery record.
export function vitestCounts(raw: string, cwd: string, filters: string[]) {
  const data = JSON.parse(raw);
  if (
    data?.success !== true ||
    !Array.isArray(data.testResults) ||
    data.numFailedTests !== 0 ||
    (data.numFailedTestSuites ?? 0) !== 0 ||
    !Number.isSafeInteger(data.numPassedTests) ||
    data.numPassedTests < 1
  )
    throw new CheckExecutionFailure('Vitest에서 통과한 테스트가 없거나 실패가 있습니다.');
  const files = new Set<string>();
  let passed = 0;
  for (const suite of data.testResults) {
    if (
      suite?.status === 'failed' ||
      typeof suite?.name !== 'string' ||
      !Array.isArray(suite.assertionResults) ||
      suite.assertionResults.some((a: { status: string }) => a.status === 'failed')
    )
      throw new CheckExecutionFailure('Vitest 결과에 실패 또는 불완전한 검사가 있습니다.');
    if (suite.status !== 'passed') continue;
    const n = suite.assertionResults.filter(
      (a: { status: string }) => a.status === 'passed',
    ).length;
    if (n) files.add(normalize(resolve(cwd, suite.name)));
    passed += n;
  }
  if (passed !== data.numPassedTests || filters.some((f) => !files.has(normalize(resolve(cwd, f)))))
    throw new CheckExecutionFailure('선택한 테스트 파일이 실행되지 않았습니다.');
  return passed;
}

async function scriptChecks(req: Request, box: CheckBox, group: CheckPackage, status: Progress) {
  const { pkg, tests, code } = group;
  const cwd = join(box.project, pkg);
  const config = ['tsconfig.app.json', 'tsconfig.json'].find((f) => checkedPath(cwd, f));
  if (!config) throw new CheckFailure('tsconfig.app.json 또는 tsconfig.json이 필요합니다.');
  if (existsSync(join(cwd, 'node_modules')))
    throw new CheckFailure('Git에 포함된 node_modules는 사용할 수 없습니다.');
  const filters = testFilters(pkg, tests.length ? tests : code);
  const full = req.fullVitest?.pkg === pkg ? req.fullVitest : undefined;
  if (full) {
    assertVitestGrant(req.root, full, req.root, req.base);
    assertVitestGrant(req.root, full, box.project, req.base);
  }
  const modules = installedVitest(req.root, pkg);
  if (!modules) throw new CheckFailure('해당 패키지에 TypeScript와 Vitest를 먼저 설치하세요.');
  await box.installCopy(modules, cwd);
  status.phase = '실제 TypeScript';
  const types = await box.run(cwd, [
    '--max-old-space-size=6144',
    'node_modules/typescript/bin/tsc',
    '--noEmit',
    '--pretty',
    'false',
    '-p',
    config,
    '--incremental',
    '--tsBuildInfoFile',
    join(box.scratch, 'check.tsbuildinfo'),
    '--listFiles',
  ]);
  if (types.code !== 0) {
    const codes = [...new Set(types.stdout.match(/\bTS\d{3,6}\b/g))].slice(0, 5);
    throw new CheckExecutionFailure(
      codes.length ? '타입 오류 ' + codes.join(', ') : '타입 검사를 완료하지 못했습니다.',
    );
  }
  const listed = new Set(types.stdout.split(/\r?\n/).map(normalize));
  const inputs = code.filter((f) => !testPath.test(f.path) && /\.[cm]?tsx?$/i.test(f.path));
  if (!types.stdout.trim() || inputs.some((f) => !listed.has(normalize(join(box.project, f.path)))))
    throw new CheckFailure('변경한 TypeScript 소스가 검사 범위에서 빠졌습니다.');
  status.record('통과 · 실제 TypeScript · ' + config + ' · tsc --noEmit');
  const run = async (original: boolean) => {
    status.phase = '실제 Vitest' + (original ? ' (기존 테스트)' : '');
    const out = original ? 'before.json' : 'after.json';
    const args =
      full || group.deleted
        ? ['run']
        : tests.length
          ? ['run', ...filters]
          : ['related', ...filters, '--run'];
    const preload = join(dirname(box.project), 'checkedVitest.cjs');
    const result = await box.run(cwd, [
      '--require',
      preload,
      'node_modules/vitest/vitest.mjs',
      ...args,
      '--pool=threads',
      '--configLoader=runner',
      '--execArgv=--preserve-symlinks',
      '--execArgv=--preserve-symlinks-main',
      '--execArgv=--require=' + preload,
      '--maxWorkers=1',
      '--no-file-parallelism',
      '--reporter=json',
      '--outputFile',
      join(box.scratch, out),
    ]);
    const raw = textFile(box.scratch, out, 4 * 1024 * 1024);
    if (result.code !== 0 || !raw)
      throw new CheckExecutionFailure(
        '테스트 실패 또는 미실행입니다. 해당 패키지에서 같은 범위를 확인하세요.',
      );
    const n = vitestCounts(raw, cwd, tests.length ? filters : []);
    if (full) assertVitestGrant(req.root, full, req.root, req.base);
    status.record(
      '통과 · ' +
        status.phase +
        ' · ' +
        (full
          ? '승인한 test · vitest run · 패키지 전체'
          : group.deleted
            ? '삭제 후 패키지 검사'
            : tests.length
              ? '선택 파일 ' + tests.length + '개'
              : '변경 관련') +
        ' · 통과 ' +
        n +
        '건',
    );
  };
  return run;
}

async function runPackage(req: Request, box: CheckBox, group: CheckPackage, status: Progress) {
  const { kind, pkg, tests } = group;
  const cwd = join(box.project, pkg);
  const run =
    kind === 'js'
      ? await scriptChecks(req, box, group, status)
      : async (original: boolean) => {
          status.phase =
            (kind === 'python' ? '실제 pytest' : '실제 Cargo test') +
            (original ? ' (기존 테스트)' : '');
          const required = testFilters(pkg, tests);
          const n =
            kind === 'python'
              ? await box.pytest(cwd, required, testFilters(pkg, group.code))
              : await box.cargoTest(
                  cwd,
                  required,
                  rustTestNames([
                    ...group.code.filter((file) => !tests.some((test) => test.path === file.path)),
                    ...tests.map((file) =>
                      original
                        ? (req.original.find((old) => old.path === file.path) ?? file)
                        : file,
                    ),
                  ]),
                );
          status.record('통과 · ' + status.phase + ' · 통과 ' + n + '건');
        };
  // Re-run the old suite against candidate code before accepting edited tests.
  // The host writes only files from the exact checkout, never the user project.
  const modified = tests.flatMap((file) => {
    const before = req.original.find((old) => old.path === file.path);
    return before && before.text !== file.text ? [{ file, before }] : [];
  });
  if (modified.length) {
    for (const { before } of modified) writeFileSync(join(box.project, before.path), before.text);
    await run(true);
    for (const { file } of modified) writeFileSync(join(box.project, file.path), file.text);
  }
  await run(false);
}

// Diagnose an actual failed suite once on the original commit. The result is
// explanatory only. It can never override or satisfy a failed candidate gate.
async function compareBase(req: Request, group: CheckPackage, phase: string) {
  const before = new Map(req.original.map((file) => [file.path, file]));
  const files = (list: Source[]) => list.flatMap((file) => before.get(file.path) ?? []);
  const prior = { ...group, code: files(group.code), tests: files(group.tests) };
  const types = phase === '실제 TypeScript';
  const label = phase.replace(' (기존 테스트)', '');
  const unknown = '변경 전 비교 불가 · ' + label;
  if (
    !types &&
    (prior.tests.length !== group.tests.length ||
      (group.kind === 'js' &&
        !group.deleted &&
        !group.tests.length &&
        prior.code.length !== group.code.length))
  )
    return unknown + ' · 변경 전에 같은 검사 대상이 없습니다.';
  const status: Progress = { phase: '검사 환경', record() {} };
  try {
    await withSandbox({ ...req, exclude: [req.root, req.dir] }, async (box) => {
      checkoutCheckBase(req.dir, req.base, box.project);
      if (types) await scriptChecks(req, box, prior, status);
      else await runPackage(req, box, prior, status);
      status.phase = '임시 폴더 정리';
    });
    return '변경 전 통과 → 변경 후 실패 · ' + label;
  } catch (err) {
    req.signal.throwIfAborted();
    req.check();
    if (err instanceof CheckExecutionFailure && status.phase === label)
      return '변경 전에도 실패 · ' + label + ' · ' + err.message + ' · 동일 원인 여부 미확인';
    return unknown;
  }
}

export async function runLocalChecks(req: Request) {
  const checks: string[] = [];
  let suffix = '';
  const status: Progress = { phase: '검사 환경', record: (line) => checks.push(line + suffix) };
  let plan: CheckPackage[] = [];
  let index = 0;
  try {
    req.signal.throwIfAborted();
    req.check();
    const changes = checkChanges(req.original, req.current, req);
    if (!changes.kinds.size) return { ok: true, checks };
    // One fresh AppContainer per package prevents sharing writable test caches,
    // build products or tooling between otherwise independent package suites.
    do {
      status.phase = '검사 환경';
      suffix = '';
      await withSandbox({ ...req, exclude: [req.root, req.dir] }, async (box) => {
        checkoutCheckTree(req.dir, req.base, req.tree, box.project);
        if (!index) plan = checkPackages(box.project, req.current, changes);
        const group = plan[index];
        suffix = ' · 패키지 ' + group.pkg;
        await runPackage(req, box, group, status);
        status.phase = '임시 폴더 정리';
      });
      index++;
    } while (index < plan.length);
    const fullVitest = plan.some((g) => g.kind === 'js' && g.pkg === req.fullVitest?.pkg)
      ? req.fullVitest
      : undefined;
    return { ok: true, checks, fullVitest };
  } catch (err) {
    req.signal.throwIfAborted();
    req.check();
    const message =
      err instanceof CheckFailure
        ? err.message
        : '검사 준비·실행 또는 임시 폴더 정리에 실패했습니다.';
    status.record(
      (message.startsWith('미검증 · ') ? '미검증 · ' : '실패 · ') +
        status.phase +
        ' · ' +
        message.replace(/^미검증 · /, ''),
    );
    if (err instanceof CheckExecutionFailure && plan[index])
      status.record(await compareBase(req, plan[index], status.phase));
    for (const next of plan.slice(index + 1))
      checks.push('미검증 · 앞선 검사 실패로 실행 보류 · 패키지 ' + next.pkg);
    return { ok: false, checks };
  }
}
