import type { DatabaseSync } from 'node:sqlite';
import type { FlowEvent, RunSettings } from '../../packages/contracts/index.ts';
import { effectiveAutonomy } from '../../packages/contracts/ai.ts';
import { delivery, type Snapshot } from './delivery.ts';
import { originalTarget } from './developmentGit.ts';
import type { access } from './liveQueue.ts';
import { transaction } from './storeDb.ts';

type Outcome = 'applied' | 'held' | 'uncertain';
const messages = {
  applied: [
    '독립 QA와 검사를 통과한 커밋을 로컬 원본에 반영했습니다. 푸시하지 않았습니다.',
    'Applied the reviewed commit locally after independent QA and checks. No push.',
  ],
  held: [
    '원본 자동 반영 보류 · 권한, 검사 결과 또는 저장소 상태를 확인하세요. 검토한 작업본은 유지됩니다.',
    'Local application paused. Check permissions, verification and repository state. The reviewed copy is retained.',
  ],
  uncertain: [
    '원본 반영 여부를 확인하지 못했습니다. 다시 실행하기 전에 원본 커밋과 작업본을 대조하세요.',
    'Local application is unconfirmed. Compare the original and reviewed commit before retrying.',
  ],
};

function hasIndependentReview(db: DatabaseSync, id: string, snapshot: Snapshot) {
  const codes = snapshot.checkStatuses;
  if (
    !codes?.length ||
    codes.length !== snapshot.checks.length ||
    !codes.every((x) => x === 'passed')
  )
    return false;
  const review = db
    .prepare(
      `SELECT json_extract(payload,'$.verifiedTree') AS tree,
 json_extract(payload,'$.execution.confirmed') AS confirmed
 FROM events WHERE runId=? AND kind='attempt.finished' AND json_extract(payload,'$.verifiedTree') IS NOT NULL
 ORDER BY seq DESC LIMIT 1`,
    )
    .get(id);
  // Only the QA stage records verifiedTree. The final reviewed revision must match Git.
  return review?.tree === snapshot.tree && review.confirmed === 1;
}

// Persist intent with the report before touching Git. After a crash, a reconciliation
// may acknowledge an already present commit, but must never start another merge.
export function settleLocalApplication(
  db: DatabaseSync,
  id: string,
  current: typeof access,
  confirmOnly = false,
) {
  transaction(db, () => {
    const row = db
      .prepare(
        `SELECT r.postId,r.plan,r.settings,p.projectId,e.payload,c.body,c.id AS reportId
 FROM runs r JOIN posts p ON p.id=r.postId
 JOIN events e ON e.runId=r.id AND e.kind='round.closed'
 JOIN comments c ON c.runId=r.id AND c.kind='report' AND c.postId=r.postId
 WHERE r.id=? AND r.status='succeeded' AND r.mode='development' AND r.closedAt IS NOT NULL
 AND json_extract(r.plan,'$.localApplication')='pending'`,
      )
      .get(id);
    if (!row) return;
    const settings: RunSettings & { ciRepair?: string } = JSON.parse(String(row.settings));
    const snapshot: Snapshot = JSON.parse(String(row.plan)).delivery;
    const event: FlowEvent = JSON.parse(String(row.payload));
    const report = event.report;
    const saved = settings.originalTarget;
    const live = settings.live;
    let outcome: Outcome = confirmOnly ? 'uncertain' : 'held';
    if (!report || report.id !== row.reportId || report.summary !== row.body) {
      db.prepare("UPDATE runs SET plan=json_set(plan,'$.localApplication','held') WHERE id=?").run(
        id,
      );
      return;
    }
    const eligible =
      live?.applyLocal &&
      live.auto &&
      saved &&
      !settings.ciRepair &&
      !settings.manualGoal &&
      !snapshot.appliedAt &&
      !snapshot.removed?.length &&
      !snapshot.moved?.length &&
      report.commit === snapshot.commit &&
      event.commit === snapshot.commit &&
      event.tree === snapshot.tree &&
      event.changedFiles?.length &&
      event.changedFiles.every(
        (path) =>
          !/(?:^|\/)(?:docs\/important-dont-remove|backend\/scripts\/important|\.github|\.git|\.agents|\.codex|node_modules)(?:\/|$)|(?:^|\/)(?:AGENTS\.md|\.env[^/]*|.*\.(?:key|pem|pfx|p12|sqlite|db))$/i.test(
            path,
          ),
      ) &&
      (!settings.goal ||
        (report.goalReview?.checks.length === settings.goal.count &&
          report.goalReview.checks.every((item) => item.verdict === 'verified'))) &&
      hasIndependentReview(db, id, snapshot);
    if (eligible) {
      try {
        const config = current(db, String(row.projectId), live);
        const policy = effectiveAutonomy(config.data);
        if (
          policy?.apply &&
          policy.review &&
          policy.commit &&
          config.stamp === live.stamp &&
          config.root === snapshot.root &&
          saved.head === snapshot.base &&
          saved.branch === snapshot.branch
        ) {
          const target = originalTarget(config.root);
          if (
            target.identity === saved.identity &&
            target.branch === saved.branch &&
            (target.head === snapshot.commit || (!confirmOnly && target.head === saved.head))
          ) {
            // Reuse the same scope validation, latest round, diff, index and ff-only checks as manual delivery.
            const reviewed = delivery(db, id);
            if (
              reviewed.commit === snapshot.commit &&
              reviewed.tree === snapshot.tree &&
              reviewed.reportId === row.reportId
            ) {
              delivery(db, id, reviewed, confirmOnly);
              outcome = 'applied';
            }
          } else if (target.identity === saved.identity && target.head === saved.head)
            outcome = 'held';
        }
      } catch (error) {
        // A post-merge storage failure must roll back this receipt. The pending
        // intent survives for read-only reconciliation at the next launch.
        if (error && typeof error === 'object' && 'errcode' in error) throw error;
        try {
          if (originalTarget(snapshot.root).head !== snapshot.base) outcome = 'uncertain';
        } catch {
          outcome = 'uncertain';
        }
      }
    }
    const suffix = messages[outcome][settings.responseLanguage === 'en' ? 1 : 0];
    report.localApplication = outcome;
    report.summary += '\n\n' + suffix;
    if (outcome === 'applied' && report.brief) report.brief.approval = 'none';
    db.prepare("UPDATE runs SET plan=json_set(plan,'$.localApplication',?) WHERE id=?").run(
      outcome,
      id,
    );
    db.prepare('UPDATE comments SET body=? WHERE id=?').run(report.summary, row.reportId);
    db.prepare("UPDATE events SET payload=? WHERE runId=? AND kind='round.closed'").run(
      JSON.stringify(event),
      id,
    );
    const time = new Date().toISOString();
    db.prepare('UPDATE posts SET version=version+1,updatedAt=? WHERE id=?').run(time, row.postId);
    db.prepare("INSERT INTO events(postId,kind,createdAt) VALUES(?,'delivery.reviewed',?)").run(
      row.postId,
      time,
    );
  });
}

export function reconcileLocalApplications(db: DatabaseSync, current: typeof access) {
  const pending = db
    .prepare(
      "SELECT id FROM runs WHERE status='succeeded' AND mode='development' AND json_extract(plan,'$.localApplication')='pending'",
    )
    .all();
  let complete = true;
  for (const { id } of pending) {
    try {
      settleLocalApplication(db, String(id), current, true);
    } catch {
      complete = false;
    }
  }
  return complete;
}
