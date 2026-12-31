import type { DatabaseSync } from 'node:sqlite';
import { dirname, join } from 'node:path';
import type { Delivery } from '../../packages/contracts/index.ts';
import { normalizeSourcePath } from './inventory-files.ts';
import {
  discoveryAllowed,
  permittedAddition,
  permittedOperation,
  isCheckFile,
} from './sourceDiscovery.ts';
import { projectInfo, aiSettings } from './aiSettings.ts';
import { assertBrowserScope } from './browserReview.ts';
import { assertVitestGrant } from './verifiedVitest.ts';
import { digest } from './analysisPolicy.ts';
import { activeBoard, reject } from './projects.ts';
import { applyWorkspace, verifiedChange } from './developmentGit.ts';

export type Snapshot = Pick<
  Delivery,
  'base' | 'branch' | 'commit' | 'tree' | 'checks' | 'checkStatuses'
> & {
  root: string;
  paths: string[];
  added?: string[];
  removed?: string[];
  moved?: { from: string; to: string }[];
  fileOperations?: true;
  languageChecks?: true;
  fullVitest?: import('../../packages/contracts/checkEnvironment.ts').VitestGrant;
  browserScenarioHash?: string;
  diffHash: string;
  // Only eligible, source-only rounds record a baseline for one opt-in CI revision.
  sourceDigest?: string;
  appliedAt?: string;
};
type Approval = Pick<Delivery, 'commit' | 'tree' | 'base' | 'reportId'> &
  Partial<Pick<Delivery, 'approvalScope'>>;
export function approval(raw: unknown): Approval {
  if (
    !raw ||
    typeof raw !== 'object' ||
    Array.isArray(raw) ||
    !['base,commit,reportId,tree', 'approvalScope,base,commit,reportId,tree'].includes(
      Object.keys(raw).sort().join(),
    )
  )
    reject('보고서와 승인할 변경을 확인해 주세요.');
  const { commit, tree, base, reportId, approvalScope } = raw as Approval;
  if (
    ![commit, tree, base].every((v) => typeof v === 'string' && /^[0-9a-f]{40}$/.test(v)) ||
    typeof reportId !== 'string' ||
    !reportId ||
    (approvalScope !== undefined &&
      (typeof approvalScope !== 'string' || !/^[a-f0-9]{64}$/.test(approvalScope)))
  )
    reject('검토한 보고서와 커밋이 필요합니다.');
  // Legacy keys can still resolve a completed command. An unbound request
  // cannot create a new delivery, as the transaction always compares scope.
  return { commit, tree, base, reportId, approvalScope };
}

// Native-only combined approval. Read the reviewed payload under the command's
// BEGIN IMMEDIATE lock, never from HTTP input or an earlier worker snapshot.
function reservedApproval(db: DatabaseSync, id: string, key: string): Approval {
  const row = db
    .prepare(
      `
    SELECT json_extract(g.data,'$.scope.delivery') AS delivery
    FROM github_runs g JOIN runs r ON r.id=g.runId JOIN posts p ON p.id=r.postId
    WHERE g.runId=? AND g.projectId=p.projectId AND g.state='applying'
      AND ?='github-apply-'||json_extract(g.data,'$.approval')
      AND g.revision=json_extract(g.data,'$.revision')
      AND json_extract(g.data,'$.status')='running' AND json_extract(g.data,'$.index')=0
      AND json_extract(g.data,'$.scope.context.run')=r.id
      AND json_extract(g.data,'$.scope.context.postId')=p.id
      AND json_extract(g.data,'$.scope.context.projectId')=p.projectId
      AND json_extract(g.data,'$.scope.delivery.commit')=json_extract(g.data,'$.commit')
      AND json_type(g.data,'$.scope.delivery.applied')='false'`,
    )
    .get(id, key);
  if (!row || !/^github-apply-[0-9a-f]{64}$/.test(key))
    reject('원본과 GitHub 반영 승인을 다시 확인해 주세요.', 409);
  const { base, commit, tree, reportId, approvalScope } = JSON.parse(String(row.delivery));
  return approval({ base, commit, tree, reportId, approvalScope });
}
export function workspacePath(db: DatabaseSync, id: string) {
  const database = db.location();
  if (!database || !/^[0-9a-f-]{36}$/.test(id)) reject('업무 전용 작업 공간을 확인해 주세요.', 409);
  return join(dirname(database), 'development-' + id);
}

// Only completed, reviewed live rounds carry a manifest. The path never comes from the client.
export function delivery(
  db: DatabaseSync,
  id: string,
  request?: Approval | { githubKey: string },
  confirmOnly = false,
): Delivery {
  const bundled = request && 'githubKey' in request;
  const approved = bundled ? reservedApproval(db, id, request.githubKey) : request;
  const row = db
    .prepare(
      `SELECT r.postId,p.projectId,p.boardId,r.plan,c.id reportId,
        NOT EXISTS (SELECT 1 FROM runs n WHERE n.postId=r.postId AND n.round>r.round) latest,
        json_array(p.version, pr.version,pr.name,pr.folder,pr.archived,
          r.settings, c.body,
          (SELECT max(version) FROM report_addenda WHERE postId=p.id AND runId=r.id AND reportId=c.id),
          (SELECT json_extract(data,'$.project') FROM ai_profiles WHERE projectId=p.projectId),
          (SELECT json_extract(data,'$.version') FROM ai_global WHERE id=1),
          (SELECT data FROM github_settings WHERE projectId=p.projectId),
          (SELECT json_array(t.id,t.state,t.baseRound,t.budget,t.updatedAt,g.automatic,g.autoUsed)
            FROM task_goals t LEFT JOIN goal_control g ON g.goalId=t.id WHERE t.postId=p.id AND t.state!='ended'),
          (SELECT json_extract(payload,'$.deliveryRoute') FROM events WHERE runId=r.id AND json_extract(payload,'$.deliveryRoute') IS NOT NULL ORDER BY seq DESC LIMIT 1),
          (SELECT json_extract(payload,'$.ciRoute') FROM events WHERE runId=r.id AND json_extract(payload,'$.ciRoute') IS NOT NULL ORDER BY seq DESC LIMIT 1)
        ) AS scope
      FROM runs r JOIN posts p ON p.id=r.postId JOIN projects pr ON pr.id=p.projectId
      JOIN comments c ON c.runId=r.id AND c.postId=p.id AND c.kind='report'
      WHERE r.id=? AND r.mode='development' AND r.status='succeeded' AND r.closedAt IS NOT NULL
        AND json_extract(r.settings,'$.live') IS NOT NULL AND json_extract(r.plan,'$.delivery') IS NOT NULL`,
    )
    .get(id);
  if (!row) reject('반영할 검토 완료 커밋을 찾지 못했습니다.', 404);
  const projectId = String(row.projectId),
    reportId = String(row.reportId),
    postId = String(row.postId);
  const snapshot: Snapshot = JSON.parse(String(row.plan)).delivery;
  // The application timestamp is our own receipt. It must not invalidate an
  // otherwise unchanged combined approval during a restart or final check.
  const approvalScope = digest([
    id,
    postId,
    projectId,
    row.boardId,
    reportId,
    row.scope,
    { ...snapshot, appliedAt: undefined },
  ]);
  const {
    base,
    branch,
    commit,
    tree,
    paths,
    added = [],
    removed = [],
    moved = [],
    checks,
    root,
  } = snapshot;
  activeBoard(db, projectId, String(row.boardId));
  const settings = aiSettings(db, projectId, false).project;
  // Older workspace identities hash the original separators. Normalize only for scope checks.
  const selected = paths.map(normalizeSourcePath);
  const operations =
    snapshot.fileOperations === true &&
    settings.fileOperations === true &&
    settings.createFiles === true;
  const folders = settings.discoveryFolders ?? [];
  if (
    projectInfo(db, projectId).path !== root ||
    !settings.enabled ||
    (snapshot.fileOperations && !operations) ||
    (snapshot.languageChecks && !settings.languageChecks) ||
    (snapshot.browserScenarioHash && !settings.browserChecks) ||
    removed.some(
      (path) => !operations || !selected.includes(path) || !permittedOperation(path, folders, true),
    ) ||
    moved.some(
      ({ from, to }) => !removed.includes(from) || !added.includes(to) || isCheckFile(to),
    ) ||
    added.some(
      (path) => !settings.createFiles || !permittedAddition(path, selected, folders, operations),
    ) ||
    selected.some(
      (p) => !settings.sources.includes(p) && !discoveryAllowed(p, settings.discoveryFolders ?? []),
    )
  )
    reject('프로젝트 경로 또는 허용 범위가 바뀌었습니다.', 409);
  if (
    approved &&
    (!row.latest ||
      approved.approvalScope !== approvalScope ||
      approved.reportId !== reportId ||
      approved.commit !== commit ||
      approved.base !== base ||
      approved.tree !== tree)
  )
    reject('최신 보고와 검토한 변경이 일치하지 않습니다. 다시 확인해 주세요.', 409);
  const dir = workspacePath(db, id);
  const { diff, commitMessage } = verifiedChange(dir, base, commit, tree, paths, added, removed);
  if (digest(diff) !== snapshot.diffHash) reject('검토한 변경 내역이 달라졌습니다.', 409);
  if (approved && !snapshot.appliedAt) {
    if (snapshot.browserScenarioHash) assertBrowserScope(root, snapshot.browserScenarioHash);
    if (snapshot.fullVitest) {
      const grant = settings.fullVitest;
      if (
        !settings.localChecks ||
        !grant ||
        grant.pkg !== snapshot.fullVitest.pkg ||
        grant.stamp !== snapshot.fullVitest.stamp
      )
        return reject('패키지 전체 검사 허용 범위가 바뀌었습니다.', 409);
      try {
        assertVitestGrant(root, grant, root, base);
      } catch {
        return reject('패키지 검사 정의가 바뀌었습니다. 다시 검증하세요.', 409);
      }
    }
    if (
      db
        .prepare(
          "SELECT 1 FROM github_runs WHERE projectId=? AND runId IS NOT ? AND state IN ('applying','pushing','checking','unknown')",
        )
        .get(projectId, bundled ? id : null)
    )
      reject('같은 프로젝트에서 GitHub 반영을 진행하고 있습니다.', 409);
    applyWorkspace(root, dir, base, branch, commit, tree, paths, added, removed, confirmOnly);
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
    approvalScope,
    base,
    branch,
    commit,
    commitMessage,
    tree,
    checks,
    ...(snapshot.checkStatuses !== undefined && {
      checkStatuses: checks.map((_, index) => {
        const codes = snapshot.checkStatuses;
        const code = Array.isArray(codes) && codes.length === checks.length && codes[index];
        return code === 'passed' || code === 'failed' ? code : ('unverified' as const);
      }),
    }),
    ...(added.length && { added }),
    ...(removed.length && { removed }),
    ...(moved.length && { moved }),
    diff,
    applied: !!snapshot.appliedAt,
  };
}
