import { createHash } from 'node:crypto';
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  rmSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import type { Snapshot } from './delivery.ts';
import { localRoot, textFile } from './inventory-files.ts';
import { reject } from './projects.ts';

type SourceIdentity = Pick<Snapshot, 'root' | 'base' | 'branch' | 'paths'>;
export interface WorkspacePlan {
  runId: string;
  path: string;
  directoryId: string;
  gitId: string;
  source: string;
  shallow: string;
}

function unsafe(): never {
  return reject('격리 작업본의 위치나 생성 기록을 확인할 수 없어 삭제를 중단했습니다.', 409);
}

function guarded<T>(work: () => T) {
  try {
    return work();
  } catch (error) {
    if (error instanceof Error && 'statusCode' in error && error.statusCode === 409) throw error;
    return reject('격리 작업본을 정리하지 못했습니다. 열려 있는 파일을 닫고 다시 시도하세요.', 409);
  }
}

function directoryId(path: string) {
  const stat = lstatSync(path, { bigint: true });
  if (!stat.isDirectory() || relative(path, realpathSync.native(path))) unsafe();
  return [stat.dev, stat.ino, stat.birthtimeNs].join(':');
}

function contains(parent: string, child: string) {
  const rel = relative(parent, child);
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep);
}

function candidate(data: string, id: string) {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id)) unsafe();
  return join(data, 'development-' + id);
}

// Validate the whole tree before removing anything. A tracked file may have
// been replaced after checkout. Never follow links or chmod a shared file.
function checkTree(path: string, volume: number) {
  for (const name of readdirSync(path)) {
    const child = join(path, name);
    const stat = lstatSync(child);
    if (stat.dev !== volume) unsafe();
    if (stat.isDirectory()) {
      if (relative(child, realpathSync.native(child))) unsafe();
      checkTree(child, volume);
    } else if (!stat.isFile() || stat.nlink !== 1) unsafe();
  }
}

function inspect(path: string, runId: string): WorkspacePlan {
  const id = directoryId(path);
  const gitId = directoryId(join(path, '.git'));
  if (lstatSync(join(path, '.git', 'commondir'), { throwIfNoEntry: false })) unsafe();
  const source = textFile(path, '.git/office-source', 64);
  const shallow = textFile(path, '.git/shallow', 41);
  if (!source || !/^[a-f0-9]{64}$/.test(source) || !shallow || !/^[a-f0-9]{40}\n$/.test(shallow))
    unsafe();
  return { path, runId, directoryId: id, gitId, source, shallow };
}

// A busy directory handle can prevent the final rmdir even after every file
// has gone. Keep the validated markers available for a later delete attempt.
function removeMarkers(plan: WorkspacePlan, git: string) {
  const source = join(git, 'office-source');
  const shallow = join(git, 'shallow');
  try {
    unlinkSync(shallow);
    unlinkSync(source);
    rmdirSync(git);
    rmdirSync(plan.path);
  } catch (error) {
    if (directoryId(plan.path) !== plan.directoryId) unsafe();
    if (!lstatSync(git, { throwIfNoEntry: false })) {
      if (readdirSync(plan.path).length) unsafe();
      mkdirSync(git);
    } else if (directoryId(git) !== plan.gitId) unsafe();
    for (const [file, text] of [
      [source, plan.source],
      [shallow, plan.shallow],
    ]) {
      if (!lstatSync(file, { throwIfNoEntry: false })) writeFileSync(file, text, { flag: 'wx' });
    }
    throw error;
  }
}

// The database location and persisted run IDs alone determine deletion targets.
// Project and delivery paths can only veto deletion, never direct it.
export function planWorkspaces(
  databasePath: string | null,
  root: string | null,
  runIds: string[],
  protectedRoots: string[],
  expected: Record<string, SourceIdentity> = {},
): WorkspacePlan[] {
  if (!databasePath || databasePath === ':memory:' || !runIds.length) return [];
  return guarded(() => {
    const data = localRoot(dirname(databasePath));
    const plans: WorkspacePlan[] = [];
    for (const runId of new Set(runIds)) {
      const path = candidate(data, runId);
      if (!lstatSync(path, { throwIfNoEntry: false })) continue;
      if (!root) unsafe();
      for (const dir of new Set([root, ...protectedRoots])) {
        if (!isAbsolute(dir) || contains(dir, path) || contains(path, dir)) unsafe();
        if (lstatSync(dir, { throwIfNoEntry: false })) {
          const actual = realpathSync.native(dir);
          if (contains(actual, path) || contains(path, actual)) unsafe();
        }
      }
      const plan = inspect(path, runId);
      const snapshot = expected[runId];
      if (snapshot) {
        const { base, branch, paths } = snapshot;
        const digest = createHash('sha256')
          .update(JSON.stringify([root, base, branch, paths]))
          .digest('hex');
        if (snapshot.root !== root || plan.source !== digest || plan.shallow !== base + '\n')
          unsafe();
      }
      checkTree(path, lstatSync(data).dev);
      plans.push(plan);
    }
    return plans;
  });
}

export function removeWorkspace(plan: WorkspacePlan) {
  guarded(() => {
    const { path, runId } = plan;
    if (candidate(localRoot(dirname(path)), runId) !== path) unsafe();
    if (!lstatSync(path, { throwIfNoEntry: false })) return;
    const now = inspect(path, runId);
    if (
      plan.directoryId !== now.directoryId ||
      plan.gitId !== now.gitId ||
      plan.source !== now.source ||
      plan.shallow !== now.shallow
    )
      unsafe();
    checkTree(path, lstatSync(dirname(path)).dev);
    if (directoryId(path) !== plan.directoryId) unsafe();
    // Keep both markers until the end so an interrupted removal can be retried.
    const git = join(path, '.git');
    const options = { recursive: true, maxRetries: 3, retryDelay: 100 };
    for (const name of readdirSync(path)) {
      if (name !== '.git') rmSync(join(path, name), options);
    }
    if (directoryId(path) !== plan.directoryId || directoryId(git) !== plan.gitId) unsafe();
    for (const name of readdirSync(git)) {
      if (name !== 'office-source' && name !== 'shallow') rmSync(join(git, name), options);
    }
    if (directoryId(path) !== plan.directoryId || directoryId(git) !== plan.gitId) unsafe();
    removeMarkers(plan, git);
  });
}
