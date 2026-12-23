import type { DatabaseSync } from 'node:sqlite';
import { dirname, join } from 'node:path';
import type { Delivery } from '../../packages/contracts/index.ts';
import { normalizeSourcePath } from './inventory-files.ts';
import { discoveryAllowed, permittedAddition } from './sourceDiscovery.ts';
import { projectInfo, aiSettings } from './aiSettings.ts';
import { digest } from './analysisPolicy.ts';
import { activeBoard, reject } from './projects.ts';
import { applyWorkspace, verifyWorkspace } from './developmentGit.ts';

export type Snapshot = Pick<Delivery, 'base' | 'branch' | 'commit' | 'tree' | 'checks'> & {
  root: string;
  paths: string[];
  added?: string[];
  diffHash: string;
  // Only eligible, source-only rounds record a baseline for one opt-in CI revision.
  sourceDigest?: string;
  appliedAt?: string;
};
type Approval = Pick<Delivery, 'commit' | 'tree' | 'base' | 'reportId'>;
export function approval(raw: unknown): Approval {
  if (
    !raw ||
    typeof raw !== 'object' ||
    Array.isArray(raw) ||
    Object.keys(raw).sort().join() !== 'base,commit,reportId,tree'
  )
    reject('보고서와 승인할 변경을 확인해 주세요.');
  const { commit, tree, base, reportId } = raw as Approval;
  if (
    ![commit, tree, base].every((v) => typeof v === 'string' && /^[0-9a-f]{40}$/.test(v)) ||
    typeof reportId !== 'string' ||
    !reportId
  )
    reject('검토한 보고서와 커밋이 필요합니다.');
  return { commit, tree, base, reportId };
}
export function workspacePath(db: DatabaseSync, id: string) {
  const database = db.location();
  if (!database || !/^[0-9a-f-]{36}$/.test(id)) reject('업무 전용 작업 공간을 확인해 주세요.', 409);
  return join(dirname(database), 'development-' + id);
}

// Only completed, reviewed live rounds carry a manifest. The path never comes from the client.
export function delivery(db: DatabaseSync, id: string, approved?: Approval): Delivery {
  const row = db
    .prepare(
      "SELECT r.postId,p.projectId,p.boardId,r.plan,c.id reportId, NOT EXISTS (SELECT 1 FROM runs n WHERE n.postId=r.postId AND n.round>r.round) latest FROM runs r JOIN posts p ON p.id=r.postId JOIN comments c ON c.runId=r.id AND c.postId=p.id AND c.kind='report' WHERE r.id=? AND r.mode='development' AND r.status='succeeded' AND r.closedAt IS NOT NULL AND json_extract(r.settings,'$.live') IS NOT NULL AND json_extract(r.plan,'$.delivery') IS NOT NULL",
    )
    .get(id);
  if (!row) reject('반영할 검토 완료 커밋을 찾지 못했습니다.', 404);
  const projectId = String(row.projectId),
    reportId = String(row.reportId),
    postId = String(row.postId);
  const snapshot: Snapshot = JSON.parse(String(row.plan)).delivery;
  const { base, branch, commit, tree, paths, added = [], checks, root } = snapshot;
  activeBoard(db, projectId, String(row.boardId));
  const settings = aiSettings(db, projectId, false).project;
  // Older workspace identities hash the original separators. Normalize only for scope checks.
  const selected = paths.map(normalizeSourcePath);
  if (
    projectInfo(db, projectId).path !== root ||
    !settings.enabled ||
    added.some(
      (path) =>
        !settings.createFiles ||
        !permittedAddition(path, selected, settings.discoveryFolders ?? []),
    ) ||
    selected.some(
      (p) => !settings.sources.includes(p) && !discoveryAllowed(p, settings.discoveryFolders ?? []),
    )
  )
    reject('프로젝트 경로 또는 허용 범위가 바뀌었습니다.', 409);
  if (
    approved &&
    (!row.latest ||
      approved.reportId !== reportId ||
      approved.commit !== commit ||
      approved.base !== base ||
      approved.tree !== tree)
  )
    reject('최신 보고와 검토한 변경이 일치하지 않습니다. 다시 확인해 주세요.', 409);
  const dir = workspacePath(db, id);
  const diff = verifyWorkspace(dir, base, commit, tree, paths, added);
  if (digest(diff) !== snapshot.diffHash) reject('검토한 변경 내역이 달라졌습니다.', 409);
  if (approved && !snapshot.appliedAt) {
    if (
      db
        .prepare(
          "SELECT 1 FROM github_runs WHERE projectId=? AND runId<>? AND state IN ('applying','pushing','checking','unknown')",
        )
        .get(projectId, id)
    )
      reject('같은 프로젝트에서 GitHub 반영을 진행하고 있습니다.', 409);
    applyWorkspace(root, dir, base, branch, commit, tree, paths, added);
    snapshot.appliedAt = new Date().toISOString();
    db.prepare('UPDATE runs SET plan=? WHERE id=?').run(JSON.stringify({ delivery: snapshot }), id);
    db.prepare("INSERT INTO events(postId,kind,createdAt) VALUES(?,'delivery.applied',?)").run(
      postId,
      snapshot.appliedAt,
    );
  }
  return {
    runId: id,
    projectId,
    postId,
    reportId,
    base,
    branch,
    commit,
    tree,
    checks,
    diff,
    applied: !!snapshot.appliedAt,
  };
}
