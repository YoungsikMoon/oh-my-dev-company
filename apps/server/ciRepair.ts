import type { DatabaseSync } from 'node:sqlite';
import type { AiSettingsData } from '../../packages/contracts/ai.ts';
import type { FollowInput } from '../../packages/contracts/index.ts';
import type { Snapshot } from './delivery.ts';
import type { access } from './liveQueue.ts';
import type { Ticket } from './team.ts';
import { digest } from './analysisPolicy.ts';
import { ciRevision } from './ciRevision.ts';
import { assertRepairBase } from './developmentGit.ts';
import { readSources } from './inventory-files.ts';
import { reject } from './projects.ts';

const instruction =
  '[보완 요청]\n대표가 미리 허용한 CI 보완 1회입니다. 직전 변경의 실패 원인을 확인하고 회귀 검사와 독립 QA를 거쳐 최소 수정안을 보고하세요. 근거가 부족하면 중단하고 대표 판단을 요청하세요. 원본 반영과 GitHub 전송은 새 승인이 필요합니다.';

// No new discovery, guides, attachments, skills or optional project commands.
// A revision may never issue another offer, even if its next CI check fails.
export function canOfferRepair(
  db: DatabaseSync,
  runId: string,
  settings: Ticket['settings'],
  data: AiSettingsData,
) {
  const { live } = settings;
  const p = data.project;
  return (
    !settings.ciRepair &&
    live.auto === true &&
    live.framesId === undefined &&
    live.sourceStamp === undefined &&
    live.excluded === undefined &&
    p.sources.length > 0 &&
    !p.discoveryFolders?.length &&
    !p.createFiles &&
    !p.useGuides &&
    !p.localChecks &&
    !p.languageChecks &&
    !p.browserChecks &&
    !p.fileOperations &&
    !p.autoSkills &&
    !p.skillAutomation &&
    !p.allow.length &&
    !Object.values(data.members).some((m) => m?.allow.length || m?.required.length) &&
    !db
      .prepare('SELECT 1 FROM comments c JOIN chat_images i ON i.commentId=c.id WHERE c.runId=?')
      .get(runId)
  );
}

type Boundary = { key: string } | { ticket: Ticket; base?: string; baseline: string };

// Validate both in the original follow-up transaction and just before every
// turn. The worker may reserve the child before Rust sees the SQLite receipt.
export function repairRequest(
  db: DatabaseSync,
  previous: string,
  current: typeof access,
  boundary: Boundary,
) {
  const ticket = 'ticket' in boundary ? boundary.ticket : undefined;
  const row = db
    .prepare(
      `
    SELECT p.id AS postId,p.projectId,r.round,r.settings,
      json_extract(r.plan,'$.delivery') AS delivery,
      json_extract(g.data,'$.approval') AS approval,
      json_extract(g.data,'$.scope.delivery.reportId') AS reportId,
      json_extract(g.data,'$.scope.context.postVersion') AS postVersion,
      json_extract(g.data,'$.scope.context.project.version') AS projectVersion
    FROM runs r JOIN posts p ON p.id=r.postId
    JOIN github_runs g ON g.runId=r.id AND g.projectId=p.projectId
    JOIN github_settings s ON s.projectId=p.projectId
    JOIN json_each(g.data,'$.results') f ON f.key=json_extract(g.data,'$.index')
    JOIN json_each(g.data,'$.scope.targets') t ON t.key=f.key
    WHERE r.id=$previous AND g.state='failed' AND json_type(g.data,'$.scope.allowRepair')='true'
      AND (json_extract(g.data,'$.repair.state')='queued' OR
        (json_extract(g.data,'$.repair.state')='started' AND json_extract(g.data,'$.repair.runId')=$child))
      AND json_type(s.data,'$.enabled')='true'
      AND s.version=json_extract(g.data,'$.scope.context.config.version')
      AND p.version=json_extract(g.data,'$.scope.context.postVersion')+1+($child IS NOT NULL)
      -- A supplement increments the report version without changing the post version.
      AND json_type(g.data,'$.scope.context.reportVersion')='integer'
      AND json_extract(g.data,'$.scope.context.reportVersion')=coalesce((
        SELECT max(version) FROM report_addenda
        WHERE postId=p.id AND runId=r.id AND reportId=json_extract(g.data,'$.scope.delivery.reportId')
      ),1)
      AND p.boardId=json_extract(r.settings,'$.boardId')
      AND json_extract(g.data,'$.scope.context.project.path')=json_extract(r.plan,'$.delivery.root')
      AND json_extract(g.data,'$.scope.context.repairOffer.turns')=json_extract(r.settings,'$.live.turns')
      AND json_extract(g.data,'$.scope.context.repairOffer.paths')=json_extract(r.plan,'$.delivery.paths')
      AND json_extract(g.data,'$.scope.delivery.base')=json_extract(r.plan,'$.delivery.base')
      AND json_extract(g.data,'$.scope.delivery.branch')=json_extract(r.plan,'$.delivery.branch')
      AND json_extract(f.value,'$.target.repo')=json_extract(t.value,'$.repo')
      AND json_extract(f.value,'$.commitUrl')='https://github.com/'||json_extract(t.value,'$.repo')||'/commit/'||json_extract(g.data,'$.commit')
      AND NOT EXISTS (SELECT 1 FROM runs n WHERE n.postId=p.id AND n.round>r.round AND n.id IS NOT $child)
  `,
    )
    .get({ $previous: previous, $child: ticket?.id ?? null });
  const blocked = 'CI 보완 승인 범위나 원본이 변경됐습니다. 최신 보고에서 직접 보완을 요청하세요.';
  if (!row || typeof row.approval !== 'string' || !/^[0-9a-f]{64}$/.test(row.approval))
    reject(blocked, 409);
  const { postId, projectId } = row as { postId: string; projectId: string };
  const key = 'ci-repair-' + row.approval;
  const round = Number(row.round) + 1;
  const settings: Ticket['settings'] = JSON.parse(String(row.settings));
  const delivery: Snapshot = JSON.parse(String(row.delivery));
  const { live } = settings;
  const projectVersion = Number(row.projectVersion);
  if (
    !live ||
    !delivery.sourceDigest ||
    delivery.added?.length ||
    delivery.removed?.length ||
    delivery.moved?.length ||
    (live.projectVersion !== undefined && live.projectVersion !== projectVersion) ||
    ('key' in boundary
      ? boundary.key !== key
      : boundary.base !== delivery.commit ||
        boundary.baseline !== delivery.sourceDigest ||
        boundary.ticket.instruction !== instruction ||
        boundary.ticket.round !== round ||
        boundary.ticket.postId !== postId ||
        boundary.ticket.projectId !== projectId ||
        boundary.ticket.settings.live.turns !== live.turns ||
        !boundary.ticket.settings.live.auto ||
        !db
          .prepare('SELECT 1 FROM commands WHERE key=? AND runId=? AND postId=?')
          .get(key, boundary.ticket.id, postId)) ||
    !ciRevision(db, { postId, projectId, round, instruction, settings })
  )
    reject(blocked, 409);

  const { data, root, stamp } = current(db, projectId, { ...live, projectVersion });
  const { paths } = delivery;
  if (
    root !== delivery.root ||
    stamp !== live.stamp ||
    !canOfferRepair(db, previous, settings, data) ||
    digest(data.project.sources) !== digest(paths) ||
    digest([readSources(root, paths), []]) !== delivery.sourceDigest
  )
    reject(blocked, 409);
  assertRepairBase(root, paths, delivery.commit, delivery.branch);
  const input: FollowInput = {
    reportId: String(row.reportId),
    expectedVersion: Number(row.postVersion) + 1,
    expectedRound: round - 1,
    instruction,
    mode: 'development',
    live: { auto: true, turns: live.turns, version: live.version, projectVersion },
    workflow: settings.workflow,
    criteria: settings.criteria,
    restrictions: settings.restrictions,
  };
  return { postId, input };
}
