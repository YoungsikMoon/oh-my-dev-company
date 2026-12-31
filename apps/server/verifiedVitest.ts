import { posix } from 'node:path';
import type { VitestGrant } from '../../packages/contracts/checkEnvironment.ts';
import { digest } from './analysisPolicy.ts';
import { sourceCommit } from './developmentGit.ts';
import { checkedPath, localRoot, textFile } from './inventory-files.ts';
import { discoveryAllowed } from './sourceDiscovery.ts';
import { CheckFailure } from './languageRuntimes.ts';

export function installedVitest(root: string, pkg: string) {
  for (let dir = pkg; ; dir = posix.dirname(dir)) {
    const modules = checkedPath(root, posix.join(dir, 'node_modules'), true);
    if (modules) {
      if (checkedPath(modules, 'typescript/bin/tsc') && checkedPath(modules, 'vitest/vitest.mjs'))
        return modules;
      break;
    }
    if (dir === '.') break;
  }
}

// This opt-in is for a fixed Vitest invocation only. Never pass script text to
// a shell. Pin the complete Git baseline (including tests, imports and config)
// plus the working manifest. The disposable checkout must reproduce the grant.
export function vitestGrant(
  root: string,
  pkg: string,
  base: string,
  checkout = root,
): VitestGrant | undefined {
  if (
    typeof pkg !== 'string' ||
    (pkg !== '.' && (posix.normalize(pkg) !== pkg || !discoveryAllowed(pkg + '/file.ts', ['.'])))
  )
    return;
  const raw = textFile(localRoot(checkout), posix.join(pkg, 'package.json'), 128 * 1024);
  if (!raw) return;
  const scripts = JSON.parse(raw)?.scripts;
  if (
    scripts?.test !== 'vitest run' ||
    Object.hasOwn(scripts, 'pretest') ||
    Object.hasOwn(scripts, 'posttest')
  )
    return;
  return {
    pkg,
    stamp: digest(['vitest-v1', localRoot(root), base, pkg, raw.replaceAll('\r\n', '\n')]),
  };
}

export function assertVitestGrant(
  root: string,
  grant: VitestGrant,
  checkout = root,
  base?: string,
) {
  try {
    const current = sourceCommit(root);
    if (
      (!base || base === current) &&
      grant.stamp &&
      vitestGrant(root, grant.pkg, current, checkout)?.stamp === grant.stamp
    )
      return;
  } catch {
    // A changed or unavailable definition must be reviewed before reuse.
  }
  throw new CheckFailure(
    '패키지 검사 정의 또는 기준 커밋이 바뀌었습니다. 검사 환경을 다시 확인하고 허용하세요.',
  );
}
