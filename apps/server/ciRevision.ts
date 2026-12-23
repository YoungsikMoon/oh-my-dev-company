import type { DatabaseSync } from 'node:sqlite';
import type { Role } from '../../packages/contracts/index.ts';
import type { Routing } from './teamRouting.ts';

type RevisionRequest = {
  projectId: string;
  postId: string;
  round?: number;
  instruction: string;
  settings: { live: { auto?: boolean } };
};

// A revision starts only after the representative sends the follow-up. Never
// inspect arbitrary older failures or feed raw CI messages back to the model.
export function ciRevision(db: DatabaseSync, ticket: RevisionRequest) {
  if (
    !ticket.settings.live.auto ||
    !ticket.instruction.startsWith('[보완 요청]\n') ||
    !ticket.round ||
    ticket.round < 2
  )
    return;
  const prior = db
    .prepare(
      `
    SELECT r.id,json_extract(g.data,'$.commit') AS sha,
      json_extract(f.value,'$.category') AS category,
      json_extract(e.payload,'$.changedFiles') AS changed,
      json_extract(r.plan,'$.delivery.paths') AS approved,
      json_extract(r.plan,'$.delivery.added') AS added
    FROM posts p JOIN runs r ON r.postId=p.id
    JOIN github_runs g ON g.runId=r.id AND g.projectId=p.projectId
    JOIN comments c ON c.postId=p.id AND c.runId=r.id AND c.kind='report'
    JOIN events e ON e.runId=r.id AND e.postId=p.id AND e.seq=r.seq AND e.kind='round.closed'
    JOIN json_each(g.data,'$.results') f ON f.key=json_extract(g.data,'$.index')
    WHERE p.projectId=? AND p.id=? AND r.round=?
      AND r.mode='development' AND r.status='succeeded' AND r.closedAt IS NOT NULL
      AND json_type(r.settings,'$.live')='object' AND json_type(r.plan,'$.delivery.appliedAt')='text'
      AND g.state='failed' AND json_extract(g.data,'$.status')='failed'
      AND json_type(g.data,'$.canRemediate')='true'
      AND json_extract(f.value,'$.status')='failed' AND json_extract(f.value,'$.event')='push'
      AND json_extract(g.data,'$.scope.context.run')=r.id
      AND json_extract(g.data,'$.scope.context.postId')=p.id
      AND json_extract(g.data,'$.scope.context.projectId')=p.projectId
      AND json_extract(g.data,'$.scope.delivery.reportId')=c.id
      AND json_extract(g.data,'$.scope.delivery.tree')=json_extract(r.plan,'$.delivery.tree')
      AND json_extract(g.data,'$.scope.delivery.commit')=json_extract(g.data,'$.commit')
      AND json_extract(g.data,'$.commit')=json_extract(r.plan,'$.delivery.commit')
      AND json_extract(e.payload,'$.commit')=json_extract(g.data,'$.commit')
  `,
    )
    .get(ticket.projectId, ticket.postId, ticket.round - 1);
  if (!prior) return;
  const category = prior.category;
  if (category !== '코드 결함' && category !== '테스트 실패') return;
  const pathsOf = (raw: unknown): unknown[] => {
    const value = typeof raw === 'string' ? JSON.parse(raw) : null;
    return Array.isArray(value) ? value : [];
  };
  const approved = new Set([...pathsOf(prior.approved), ...pathsOf(prior.added)]);
  const changed = new Set(pathsOf(prior.changed));
  // Wait for source selection and permission checks in the new round. Route
  // aliases and paths always come from this round, never the GitHub record.
  return (paths: string[], roles: Role[], routing?: Routing, base?: string) => {
    if (!paths.length || (base && base !== prior.sha)) return;
    const files = paths.filter((p) => approved.has(p) && changed.has(p));
    const result: {
      category: string;
      files: string[];
      qaChannel?: string;
      owners: { role: Role; channel: string; files: string[] }[];
    } = { category, files, owners: [] };
    if (!routing) return result;
    const steps = db
      .prepare(
        `
      SELECT json_extract(a.payload,'$.add[0].role') AS role,
        json_extract(a.payload,'$.add[0].route.domainId') AS domainId,
        json_extract(a.payload,'$.add[0].route.boardId') AS boardId,
        json_extract(f.payload,'$.execution.changedFiles') AS edited
      FROM events a JOIN events f ON f.runId=a.runId AND f.kind='attempt.finished'
        AND json_extract(a.payload,'$.add[0].id')=json_extract(f.payload,'$.execution.node')
      WHERE a.runId=? AND a.kind='task.assigned' ORDER BY a.seq DESC
    `,
      )
      .all(prior.id);
    const attributed = new Set<string>();
    for (const step of steps) {
      const channel = routing.options.find(
        ({ route }) => route.boardId === step.boardId && route.domainId === step.domainId,
      )?.ref;
      if (!channel) continue;
      if (step.role === 'qa') result.qaChannel ??= channel;
      if ((step.role !== 'dev' && step.role !== 'front') || !roles.includes(step.role)) continue;
      const edited = new Set(pathsOf(step.edited));
      const owned = files.filter((file) => edited.has(file) && !attributed.has(file));
      if (!owned.length) continue;
      owned.forEach((file) => attributed.add(file));
      result.owners.push({ role: step.role, channel, files: owned });
    }
    return result;
  };
}

export const revisionGuidance =
  'ciRevision은 직전 승인 커밋에서 실패한 GitHub Actions의 분류와 이번 공유 범위에 남은 변경 파일입니다. 실패 원인은 추정입니다. 이전 담당과 QA 채널은 참고만 하세요. 현재 지시와 권한 안에서 재현·원인 확인을 먼저 배정하고 회귀 검사와 독립 QA 기준을 명시하세요. 검사를 우회하거나 약화하지 마세요. 수정된 커밋은 대표의 새 승인이 필요합니다.';
