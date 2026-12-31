import { readFileSync } from 'node:fs';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type { DirectorMessage, ReportAddendum } from '../../packages/contracts/director.ts';
import type {
  Change,
  Comment,
  FlowEvent,
  ListResult,
  Post,
  PostDetail,
  PostStatus,
  Run,
  RunSettings,
} from '../../packages/contracts/index.ts';
import { taskGoal } from './taskGoal.ts';
import { all, one, required, fail, transaction } from './storeDb.ts';

export type Filter = {
  projectId?: string;
  domainId?: string;
  boardId?: string;
  status?: string;
  assignee?: string;
  sort?: string;
  q?: string;
  offset?: number;
  limit?: number;
};
export type PostScope = Pick<Filter, 'projectId' | 'boardId' | 'domainId'>;
export type RunScope = PostScope & { postId?: string };

type SummaryFlag = 'unread' | 'reviewing' | 'reworking' | 'waitingForAnswer' | 'approvalPending';
type PostRow = Omit<Post, SummaryFlag | 'assignees' | 'participantBoards' | 'githubState'> &
  Record<SummaryFlag, number> & {
    assignees: string;
    participantBoards: string;
    githubState: string | null;
    done: number;
  };

const board = readFileSync(
  new URL('../../packages/contracts/post-summary.sql', import.meta.url),
  'utf8',
);
const reviewable =
  "done AND status='succeeded' AND NOT approvalPending AND (githubState IS NULL OR githubState='succeeded')";
const filters: Record<PostStatus, string> = {
  all: '1',
  running: 'NOT done AND assigned',
  attention:
    "status='reconciling' OR githubState IN ('unknown','waiting','incomplete') OR approvalPending OR (done AND status='succeeded' AND NOT approvalPending AND (githubState IS NULL OR githubState='succeeded') AND completedAt IS NULL)",
  goals: "EXISTS(SELECT 1 FROM task_goals g WHERE g.postId=matches.id AND g.state!='ended')",
  done: 'done',
  stopped: "status IN ('cancelled','failed') OR githubState IN ('failed','cancelled')",
  unread: 'unread',
  queued: "status='queued' AND assigned",
  waiting: 'waitingForAnswer AND assigned',
  review: 'reviewing AND assigned',
  rework: 'reworking AND assigned',
  approval: "approvalPending OR githubState='waiting'",
  pendingReview: reviewable + ' AND completedAt IS NULL',
  succeeded: reviewable + ' AND completedAt IS NOT NULL',
  cancelled: "status='cancelled' OR githubState='cancelled'",
  failed: "status='failed' OR githubState='failed'",
};
const totals = Object.entries(filters)
  .map(([name, condition]) => `COUNT(*) FILTER (WHERE ${condition}) AS "${name}"`)
  .join(', ');
function toPost({
  done,
  unread,
  reviewing,
  reworking,
  waitingForAnswer,
  approvalPending,
  assignees,
  participantBoards,
  githubState,
  ...fields
}: PostRow): Post {
  return {
    ...fields,
    ...(participantBoards !== '[]' && { participantBoards: JSON.parse(participantBoards) }),
    ...(githubState && { githubState }),
    unread: !!unread,
    reviewing: !!reviewing,
    reworking: !!reworking,
    waitingForAnswer: !!waitingForAnswer,
    approvalPending: !!approvalPending,
    assignees: JSON.parse(assignees),
  };
}

export function cursor(db: DatabaseSync) {
  // Deletion can remove the newest events. Never move the stream cursor backwards.
  return one<{ seq: number }>(db, "SELECT seq FROM sqlite_sequence WHERE name='events'")?.seq ?? 0;
}

export function changes(db: DatabaseSync, after: number) {
  return all<Change>(
    db,
    `SELECT e.id,coalesce(p.projectId,e.projectId) projectId,coalesce(e.postId,'') postId,e.runId,e.seq,e.kind
      FROM events e LEFT JOIN posts p ON p.id=e.postId WHERE e.id>? ORDER BY e.id LIMIT 200`,
    after,
  );
}

export function list(
  db: DatabaseSync,
  {
    projectId,
    domainId,
    boardId,
    status = 'all',
    assignee,
    sort = 'updated',
    q = '',
    offset = 0,
    limit = 30,
  }: Filter = {},
): ListResult {
  if (!Object.hasOwn(filters, status)) fail(422, '목록 상태를 확인해 주세요.');
  const where = filters[status as PostStatus];
  const order =
    sort === 'updated'
      ? status === 'attention'
        ? "CASE WHEN status='reconciling' OR githubState IN ('unknown','incomplete') THEN 0 WHEN approvalPending OR githubState='waiting' THEN 1 ELSE 2 END, updatedAt"
        : 'updatedAt'
      : sort === 'created'
        ? 'createdAt'
        : fail(422, '목록 정렬을 확인해 주세요.');
  if (
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 100
  ) {
    fail(422, '목록 범위를 확인해 주세요.');
  }
  return transaction(
    db,
    () => {
      const args: SQLInputValue[] = [];
      let matches = `WITH candidates AS (${board} WHERE 1`;
      if (projectId) {
        required(one(db, 'SELECT id FROM projects WHERE id=?', projectId));
        matches += ' AND p.projectId=?';
        args.push(projectId);
      }
      if (domainId) {
        if (!projectId) fail(422, '도메인이 속한 프로젝트를 지정해 주세요.');
        required(one(db, 'SELECT id FROM domains WHERE projectId=? AND id=?', projectId, domainId));
        if (!boardId) {
          matches += ` AND EXISTS (SELECT 1 FROM task_channels c JOIN boards b ON b.id=c.boardId
            WHERE c.postId=p.id AND b.projectId=p.projectId AND b.domainId=?)`;
          args.push(domainId);
        }
      }
      if (boardId) {
        if (!projectId) fail(422, '채널이 속한 프로젝트를 지정해 주세요.');
        required(
          one(
            db,
            'SELECT id FROM boards WHERE projectId=? AND id=? AND (? IS NULL OR domainId=?)',
            projectId,
            boardId,
            domainId ?? null,
            domainId ?? null,
          ),
        );
        matches +=
          ' AND EXISTS (SELECT 1 FROM task_channels c WHERE c.postId=p.id AND c.boardId=?)';
        args.push(boardId);
      } else if (!projectId) {
        matches += ' AND owner.archived=0 AND channel.archived=0 AND coalesce(area.archived,0)=0';
      }
      const query = q.trim();
      if (query) {
        matches += ` AND (instr(lower(p.title),lower(?)) OR instr(lower(p.instruction),lower(?))
           OR instr(lower(owner.name),lower(?)) OR instr(lower(channel.name),lower(?)) OR instr(lower(area.name),lower(?))
           OR EXISTS(SELECT 1 FROM task_routes t JOIN boards b ON b.id=t.boardId JOIN domains d ON d.id=b.domainId
                     WHERE t.postId=p.id AND b.projectId=p.projectId AND (instr(lower(b.name),lower(?)) OR instr(lower(d.name),lower(?))))
           OR EXISTS(SELECT 1 FROM comments c WHERE c.postId=p.id AND instr(lower(c.body),lower(?))))`;
        args.push(...Array(8).fill(query));
      }
      if (assignee) {
        matches +=
          " AND EXISTS (SELECT 1 FROM json_each(assignees) WHERE json_extract(value,'$.id')=?)";
        args.push(assignee);
      }
      // Keep history visible in All while scoping in-progress filters to this run.
      const scope = boardId ?? domainId;
      const assigned = scope
        ? `CASE WHEN NOT done THEN EXISTS (SELECT 1 FROM run_channels c
           WHERE c.runId=candidates.runId AND c.${boardId ? 'boardId' : 'domainId'}=?) ELSE 0 END`
        : '1';
      if (scope) args.push(scope);
      // Match native queries.rs. Count and page from one narrow snapshot, then
      // fetch previews and assignees only for visible cards, in the same transaction.
      const ordering = `ORDER BY ${order} DESC,id DESC`;
      const { page, ...statusCounts } = one<ListResult['statusCounts'] & { page: string }>(
        db,
        matches +
          `), matches AS MATERIALIZED (
          SELECT id,updatedAt,createdAt,done,status,githubState,approvalPending,completedAt,
                 unread,waitingForAnswer,reviewing,reworking,${assigned} assigned FROM candidates
        ) SELECT ${totals}, (SELECT json_group_array(id) FROM (
          SELECT id FROM matches WHERE ${where} ${ordering} LIMIT ? OFFSET ?
        )) page FROM matches`,
        ...args,
        limit,
        offset,
      )!;
      const { all: totalCount, running, done, stopped, unread } = statusCounts;
      const items = all<PostRow>(
        db,
        `SELECT * FROM (${board} WHERE p.id IN (SELECT value FROM json_each(?))) ${ordering}`,
        page,
      ).map(toPost);
      return {
        items,
        counts: { all: totalCount, running, done, unread, stopped },
        statusCounts,
        total: statusCounts[status as PostStatus],
        cursor: cursor(db),
      };
    },
    true,
  );
}

export function getPost(db: DatabaseSync, id: string) {
  return toPost(required(one<PostRow>(db, board + ' WHERE p.id=?', id)));
}

function checkScope(db: DatabaseSync, postId: string, projectId: string, scope?: PostScope) {
  if (scope?.projectId && projectId !== scope.projectId)
    fail(404, '요청한 항목을 찾을 수 없습니다.');
  if (!scope?.domainId && !scope?.boardId) return;
  required(
    one(
      db,
      `SELECT 1 FROM task_channels c JOIN boards b ON b.id=c.boardId
       WHERE c.postId=? AND b.projectId=? AND (? IS NULL OR b.domainId=?) AND (? IS NULL OR b.id=?)`,
      postId,
      scope.projectId ?? null,
      scope.domainId ?? null,
      scope.domainId ?? null,
      scope.boardId ?? null,
      scope.boardId ?? null,
    ),
  );
}

export function detail(db: DatabaseSync, id: string, scope?: PostScope): PostDetail {
  return transaction(
    db,
    () => {
      const post = getPost(db, id);
      checkScope(db, id, post.projectId, scope);
      const comments = all<
        Omit<Comment, 'read' | 'imageCount' | 'fileCount'> & {
          read: number;
          imageCount: number | null;
          fileCount: number | null;
          local: number;
        }
      >(
        db,
        `
        SELECT c.id,c.postId,c.runId,r.round,r.mode,(json_extract(r.settings,'$.live') IS NOT NULL) actual,json_extract(r.settings,'$.workflow') workflow,
        json_extract(r.settings,'$.external') external,
        json_extract(r.settings,'$.members[0].name') leadName,json_extract(r.settings,'$.members[0].position') leadPosition,c.parentId,c.kind,c.body,c.createdAt,
               CASE WHEN c.kind='report' AND r.mode='development' AND r.status='succeeded'
                         AND json_extract(r.settings,'$.live') IS NOT NULL AND json_valid(r.plan)
                    THEN json_extract(r.plan,'$.delivery.appliedAt') END appliedAt,
               coalesce(json_array_length(i.images,'$.images'),i.imageCount) imageCount,
               json_array_length(i.images,'$.files') fileCount,
               (c.kind IN ('note','reply') AND EXISTS(SELECT 1 FROM commands k
                  WHERE k.postId=c.postId AND k.commentId=c.id)) local,
               (c.kind!='report' OR c.readAt IS NOT NULL) AS read
        FROM comments c JOIN runs r ON r.id=c.runId
        LEFT JOIN chat_images i ON i.commentId=c.id AND i.postId=c.postId
        WHERE c.postId=? ORDER BY c.rowid`,
        id,
      ).map(({ imageCount, fileCount, local, ...row }) => ({
        ...row,
        ...(local && { localOnly: true as const }),
        ...(imageCount && { imageCount }),
        ...(fileCount && { fileCount }),
        read: !!row.read,
        ...(row.kind === 'reply' && row.id.startsWith('director-') && { director: true }),
      }));
      const directorMessages = all<DirectorMessage>(
        db,
        'SELECT commentId,runId,requestKey,state,preview,error,answerId,kind,mode,workflow,sharedCommentId,updatedAt FROM director_messages WHERE postId=? ORDER BY rowid',
        id,
      );
      const addenda = all<ReportAddendum>(
        db,
        'SELECT id,runId,reportId,version,answerId,commentId,body,createdAt FROM report_addenda WHERE postId=? ORDER BY version',
        id,
      );
      const goal = taskGoal(db, id);
      return { ...post, comments, directorMessages, addenda, ...(goal && { goal }) };
    },
    true,
  );
}

export function run(db: DatabaseSync, id: string, at?: number, scope?: RunScope): Run {
  return transaction(
    db,
    () => {
      const info = required(
        one<Omit<Run, 'events' | 'evidence' | 'settings'> & { settings: string }>(
          db,
          `
        SELECT r.id,r.mode,r.postId,r.round,p.title,r.instruction,p.projectId,r.status,r.seq,r.createdAt,r.settings
        FROM runs r JOIN posts p ON p.id=r.postId WHERE r.id=?`,
          id,
        ),
      );
      const settings: RunSettings = JSON.parse(info.settings);
      checkScope(db, info.postId, info.projectId, scope);
      if (scope?.postId && info.postId !== scope.postId)
        fail(404, '요청한 항목을 찾을 수 없습니다.');
      const seq = at ?? info.seq;
      if (!Number.isSafeInteger(seq) || seq < 1 || seq > info.seq)
        fail(422, '조회할 회차 시점을 확인해 주세요.');
      const events: FlowEvent[] = [];
      const evidence: Record<string, string> = {};
      for (const row of all<{ payload: string; evidence: string }>(
        db,
        `
          SELECT payload,evidence FROM events WHERE runId=? AND seq<=? ORDER BY seq`,
        id,
        seq,
      )) {
        events.push(JSON.parse(row.payload));
        Object.assign(evidence, JSON.parse(row.evidence));
      }
      return { ...info, settings, seq, status: events[seq - 1].status, events, evidence };
    },
    true,
  );
}

export type CompletionInput = {
  runId: string;
  reportId: string;
  expectedVersion: number;
  expectedRevision: number;
  completed: boolean;
};

// Read the same eligibility as the inbox while holding the command's writer lock.
// Only the latest round is eligible. A follow-up never inherits the previous decision.
export function completionCandidate(
  db: DatabaseSync,
  postId: string,
  { runId, reportId, expectedVersion, expectedRevision, completed }: CompletionInput,
) {
  const from = completed ? filters.pendingReview : filters.succeeded;
  return required(
    one<{ projectId: string; boardId: string; eligible: number }>(
      db,
      `WITH latest AS (${board} WHERE p.id=?)
             SELECT projectId,boardId,(${from} AND runId=? AND version=? AND completionRevision=?
               AND EXISTS(SELECT 1 FROM comments WHERE postId=? AND runId=? AND id=? AND kind='report')
             ) eligible FROM latest`,
      postId,
      runId,
      expectedVersion,
      expectedRevision,
      postId,
      runId,
      reportId,
    ),
  );
}
