import { existsSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { checkoutCheckTree } from './developmentGit.ts';
import { checkedPath, textFile } from './inventory-files.ts';
import { CheckFailure, type CheckPermission, withSandbox } from './localSandbox.ts';
import type { Source } from './analysisPolicy.ts';
import { testPath } from './testPaths.ts';

const script = /\.[cm]?[jt]sx?$/i;
const normalize = (path: string) => path.replaceAll('\\', '/').toLowerCase();

interface Request extends CheckPermission {
  root: string;
  dir: string;
  base: string;
  tree: string;
  original: Source[];
  current: Source[];
}

function packageFor(project: string, file: string) {
  let dir = posix.dirname(file);
  while (true) {
    if (existsSync(join(project, dir, 'package.json'))) return dir;
    if (dir === '.') throw new CheckFailure('변경 파일의 상위 package.json을 찾지 못했습니다.');
    dir = posix.dirname(dir);
  }
}

function select(project: string, req: Request) {
  const changed = req.current.filter(
    (s) => s.text !== req.original.find((o) => o.path === s.path)?.text,
  );
  const code = changed.filter((s) => script.test(s.path));
  if (!code.length) throw new CheckFailure('자동 검사할 JS·TS 변경 파일이 없습니다.');
  const packages = new Set(code.map((s) => packageFor(project, s.path)));
  if (packages.size !== 1) throw new CheckFailure('여러 패키지의 변경은 업무를 나눠 주세요.');
  const [pkg] = packages;
  const cwd = join(project, pkg);
  const tests = req.current.filter((s) => testPath.test(s.path));
  if (tests.some((s) => packageFor(project, s.path) !== pkg))
    throw new CheckFailure('다른 패키지의 테스트가 포함됐습니다.');
  const filters = (tests.length ? tests : code).map((f) => posix.relative(pkg, f.path));
  if (filters.some((f) => f.startsWith('-') || f.includes(':') || /[\r\n]/.test(f)))
    throw new CheckFailure('검사할 파일 경로를 확인하세요.');
  const config = ['tsconfig.app.json', 'tsconfig.json'].find((f) => checkedPath(cwd, f));
  if (!config) throw new CheckFailure('tsconfig.app.json 또는 tsconfig.json이 필요합니다.');
  const modules = checkedPath(req.root, pkg === '.' ? 'node_modules' : pkg + '/node_modules', true);
  if (
    !modules ||
    !checkedPath(modules, 'typescript/bin/tsc') ||
    !checkedPath(modules, 'vitest/vitest.mjs')
  )
    throw new CheckFailure('해당 패키지에 TypeScript와 Vitest를 먼저 설치하세요.');
  if (existsSync(join(cwd, 'node_modules')))
    throw new CheckFailure('Git에 포함된 node_modules는 사용할 수 없습니다.');
  for (const file of req.current) {
    if (textFile(project, file.path, 48 * 1024)?.replace(/^\uFEFF/, '') !== file.text)
      throw new CheckFailure('검토본과 검사 대상이 다릅니다.');
  }
  return { cwd, config, modules, filters, tests, code };
}

// Counts and TS diagnostic codes only. Test output, exception messages and file
// contents never go to Codex, reports or the delivery record.
export function vitestCounts(raw: string, cwd: string, filters: string[]) {
  const data = JSON.parse(raw);
  if (
    !data?.success ||
    !Array.isArray(data.testResults) ||
    data.numFailedTests !== 0 ||
    !Number.isSafeInteger(data.numPassedTests) ||
    data.numPassedTests < 1
  )
    throw new CheckFailure('Vitest에서 통과한 테스트가 없거나 실패가 있습니다.');
  const files = new Set<string>();
  let passed = 0;
  for (const suite of data.testResults) {
    if (
      suite.status !== 'passed' ||
      typeof suite.name !== 'string' ||
      !Array.isArray(suite.assertionResults)
    )
      continue;
    const n = suite.assertionResults.filter(
      (a: { status: string }) => a.status === 'passed',
    ).length;
    if (n) files.add(normalize(resolve(cwd, suite.name)));
    passed += n;
  }
  if (passed !== data.numPassedTests || filters.some((f) => !files.has(normalize(resolve(cwd, f)))))
    throw new CheckFailure('선택한 테스트 파일이 실행되지 않았습니다.');
  return passed;
}

export async function runLocalChecks(req: Request) {
  const checks: string[] = [];
  let phase = '검사 환경';
  try {
    await withSandbox({ ...req, exclude: [req.root, req.dir] }, async (box) => {
      checkoutCheckTree(req.dir, req.base, req.tree, box.project);
      const { cwd, config, modules, filters, tests, code } = select(box.project, req);
      await box.installCopy(modules, cwd);
      phase = '실제 TypeScript';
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
        throw new CheckFailure(
          codes.length ? '타입 오류 ' + codes.join(', ') : '타입 검사를 완료하지 못했습니다.',
        );
      }
      const listed = new Set(types.stdout.split(/\r?\n/).map(normalize));
      const inputs = code.filter((f) => !testPath.test(f.path) && /\.[cm]?tsx?$/i.test(f.path));
      if (
        !types.stdout.trim() ||
        inputs.some((f) => !listed.has(normalize(join(box.project, f.path))))
      )
        throw new CheckFailure('변경한 TypeScript 소스가 검사 범위에서 빠졌습니다.');
      checks.push('통과 · 실제 TypeScript · ' + config + ' · tsc --noEmit');
      const run = async (original: boolean) => {
        phase = '실제 Vitest' + (original ? ' (기존 테스트)' : '');
        const out = original ? 'before.json' : 'after.json';
        const args = tests.length ? ['run', ...filters] : ['related', ...filters, '--run'];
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
          throw new CheckFailure(
            '테스트 실패 또는 미실행입니다. 해당 패키지에서 같은 범위를 확인하세요.',
          );
        const n = vitestCounts(raw, cwd, tests.length ? filters : []);
        checks.push(
          '통과 · ' +
            phase +
            ' · ' +
            (tests.length ? '선택 파일 ' + tests.length + '개' : '변경 관련') +
            ' · 통과 ' +
            n +
            '건',
        );
      };
      // Preserve the original suite against the candidate, including when an
      // edit deletes an assertion. Only the disposable copy is rewritten.
      const modified = tests.filter((f) =>
        req.original.some((o) => o.path === f.path && o.text !== f.text),
      );
      if (modified.length) {
        for (const f of modified)
          writeFileSync(
            join(box.project, f.path),
            req.original.find((o) => o.path === f.path)!.text,
          );
        await run(true);
        for (const f of modified) writeFileSync(join(box.project, f.path), f.text);
      }
      await run(false);
    });
    return { ok: true, checks };
  } catch (err) {
    req.signal.throwIfAborted();
    req.check();
    checks.push(
      '실패 · ' +
        phase +
        ' · ' +
        (err instanceof CheckFailure
          ? err.message
          : '검사 준비·실행 또는 임시 폴더 정리에 실패했습니다.'),
    );
    return { ok: false, checks };
  }
}
