import { lstatSync } from 'node:fs';
import { posix } from 'node:path';
import type { AiSettingsData } from '../../packages/contracts/ai.ts';
import type {
  CheckEnvironment,
  CheckState,
  PackageChecks,
} from '../../packages/contracts/checkEnvironment.ts';
import { localRoot } from './inventory-files.ts';
import { inspectRuntimes } from './languageRuntimes.ts';
import { projectStructure } from './projectStructure.ts';
import { installedVitest, vitestGrant } from './verifiedVitest.ts';
import { sourceCommit, trackedSources } from './developmentGit.ts';
import { runtime } from './runtimePaths.ts';
import { reject } from './projects.ts';
import type { Store } from './store.ts';

// The owner explicitly requests this local preview. No shell, package scripts,
// project imports or tool probes via PATH are involved. Only fixed labels leave it.
export function checkEnvironment(
  folder: string,
  policy: AiSettingsData['project'],
): CheckEnvironment {
  const root = localRoot(folder);
  const runtimes = { node: process.versions.node, ...inspectRuntimes() };
  let tracked: string[] = [],
    base = '';
  try {
    const current = sourceCommit(root);
    tracked = trackedSources(root);
    base = current;
  } catch {
    // A folder without a safe Git tree can show root declarations, never execution readiness.
    tracked = [
      'package.json',
      'tsconfig.json',
      'tsconfig.app.json',
      'requirements.txt',
      'pyproject.toml',
      'pytest.ini',
      'Cargo.toml',
      'AGENTS.md',
    ];
  }
  const structure = projectStructure(root, tracked, ['.'], [])?.structure;
  let partial = !base || !!structure?.partial;
  const paths = new Set(tracked);
  const supported =
    !!base &&
    process.platform === 'win32' &&
    !!lstatSync(runtime.helper, { throwIfNoEntry: false })?.isFile();
  const packages = (structure?.packages ?? []).map(({ path, tools }): PackageChecks => {
    const group: PackageChecks = { path, tools, checks: [] };
    function add(name: string, state: CheckState) {
      group.checks.push({ name, state });
    }
    const state = (installed: boolean, allowed?: boolean): CheckState =>
      !supported ? 'unsupported' : !installed ? 'missing' : allowed ? 'available' : 'permission';
    const has = (file: string) => paths.has(posix.join(path, file));
    if (tools.includes('JS/TS')) {
      let ready = false;
      try {
        ready = (has('tsconfig.json') || has('tsconfig.app.json')) && !!installedVitest(root, path);
        if (base && tools.includes('test')) group.fullVitest = vitestGrant(root, path, base);
      } catch {
        partial = true;
      }
      add('tsc --noEmit', state(ready, policy.localChecks));
      add('Vitest', state(ready, policy.localChecks));
      if (group.fullVitest)
        add(
          'test · vitest run',
          state(ready, policy.localChecks && policy.fullVitest?.stamp === group.fullVitest.stamp),
        );
    }
    if (tools.includes('Python') || tools.includes('pytest'))
      add('pytest', state(runtimes.python, policy.languageChecks));
    if (tools.includes('Rust')) {
      let dir = path;
      while (dir !== '.' && !paths.has(posix.join(dir, 'Cargo.lock'))) dir = posix.dirname(dir);
      add(
        'cargo test',
        state(
          runtimes.rust &&
            paths.has(posix.join(dir, 'Cargo.lock')) &&
            tools.includes('Cargo package'),
          policy.languageChecks,
        ),
      );
    }
    for (const label of ['test', 'lint', 'format', 'build', 'typecheck', 'check'])
      if (tools.includes(label) && !(label === 'test' && group.fullVitest))
        add(label, 'unsupported');
    return group;
  });
  if (base && sourceCommit(root) !== base)
    reject('검사 환경 확인 중 기준 커밋이 바뀌었습니다.', 409);
  return { packages, runtimes, partial, git: !!base };
}

export function inspectProjectChecks(
  store: Pick<Store, 'projects' | 'ai'>,
  id: string,
  body: unknown,
) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length)
    reject('검사 환경 확인에는 별도 경로나 명령을 지정할 수 없습니다.');
  const project = store.projects().find((p) => p.id === id);
  if (!project?.folder) return reject('프로젝트 폴더를 먼저 연결해 주세요.', 409);
  return checkEnvironment(project.folder.path, store.ai(id).project);
}
