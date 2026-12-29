import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { dirname } from 'node:path';
import { knowledge } from './knowledge.ts';
import { runSkill, reserveSkillRequest } from './skillRun.ts';
import { director } from './director.ts';
import { acceptSupplement } from './reportAddenda.ts';
import type { DirectorMessage, ReportAddendum } from '../../packages/contracts/director.ts';
import { taskPlan } from './taskPlan.ts';
import { editGoal, goalForRound, initialGoal, taskGoal } from './taskGoal.ts';
import type { TaskPlanEvent } from '../../packages/contracts/taskPlan.ts';
import { domainAssist } from './domainAssist.ts';
import { chatImages, saveImages, claimImages } from './chatImages.ts';
import { skillLocal } from './skillLocal.ts';
import {
  saveSkillFrames,
  claimSkillFrames,
  clearSkillFrames,
  pruneSkillFrames,
} from './skillFrames.ts';
import { instructionOnly } from '../../packages/contracts/ai.ts';
import { saveSkillFileIn } from './skillExport.ts';
import type { Runner } from './team.ts';
import type {
  Change,
  Comment,
  FlowEvent,
  FollowInput,
  ListResult,
  Mode,
  Post,
  PostDetail,
  PostInput,
  PostStatus,
  Project,
  Result,
  Run,
} from '../../packages/contracts/index.ts';
import { scenario } from './scenario.ts';
import { migrateWorkspace } from './migration.ts';
import { activeBoard, configure, fields, projects, reject, snapshot } from './projects.ts';
import { simulate } from './workflow.ts';
import type { RunSettings, PolicyInput } from '../../packages/contracts/index.ts';
import { schema } from './schema.ts';
import {
  aiSettings,
  setDirectorSetting,
  globalAiSettings,
  configureAi,
  type Providers,
  type AiAction,
} from './aiSettings.ts';
import { delivery, approval } from './delivery.ts';
import { deletePost } from './postDeletion.ts';
import { LiveQueue, liveSettings, access } from './liveQueue.ts';
import { repairRequest } from './ciRepair.ts';
import { selectSources } from './sourceSelection.ts';
import { sharedDomain } from './domainContext.ts';
import { runSource } from './runSource.ts';

type Filter = {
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
type Step = Omit<FlowEvent, 'createdAt'>;
type Plan = { events: Step[]; evidence: Record<string, string> };
type Active = { id: string; postId: string; seq: number; plan: string };
type SummaryFlag = 'unread' | 'reviewing' | 'reworking' | 'waitingForAnswer' | 'approvalPending';
type PostRow = Omit<Post, SummaryFlag | 'assignees' | 'participantBoards' | 'githubState'> &
  Record<SummaryFlag, number> & {
    assignees: string;
    participantBoards: string;
    githubState: string | null;
    done: number;
  };
type CommandRow = { hash: string; postId: string; runId: string | null; commentId: string | null };

const board = readFileSync(
  new URL('../../packages/contracts/post-summary.sql', import.meta.url),
  'utf8',
);
const reviewable =
  "done AND status='succeeded' AND NOT approvalPending AND (githubState IS NULL OR githubState='succeeded')";
const filters: Record<PostStatus, string> = {
  all: '1',
  running: 'NOT done',
  attention:
    "status='reconciling' OR githubState IN ('unknown','waiting') OR approvalPending OR (done AND status='succeeded' AND NOT approvalPending AND (githubState IS NULL OR githubState='succeeded') AND completedAt IS NULL)",
  goals: "EXISTS(SELECT 1 FROM task_goals g WHERE g.postId=matches.id AND g.state!='ended')",
  done: 'done',
  stopped: "status IN ('cancelled','failed') OR githubState IN ('failed','cancelled')",
  unread: 'unread',
  queued: "status='queued'",
  waiting: 'waitingForAnswer',
  review: 'reviewing',
  rework: 'reworking',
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
function fail(statusCode: number, message: string): never {
  throw Object.assign(new Error(message), { statusCode });
}
function required<T>(value: T | undefined): T {
  return value ?? fail(404, '요청한 항목을 찾을 수 없습니다.');
}
function policyIdentity(input: PolicyInput, boardId?: string) {
  // Keep the original command tuple for messages sent before the migration.
  return boardId || input.workflow || input.criteria || input.restrictions || input.live
    ? [
        boardId,
        input.workflow,
        input.criteria,
        input.restrictions,
        ...(input.live ? [input.live.version, input.live.turns] : []),
        ...(input.live?.sourceStamp ? [input.live.sourceStamp] : []),
        ...(input.live?.excluded !== undefined ? [input.live.excluded] : []),
        ...(input.live?.auto ? ['auto'] : []),
        ...(input.live?.framesId !== undefined ? ['frames', input.live.framesId] : []),
        ...(input.live?.projectVersion !== undefined
          ? ['projectVersion', input.live.projectVersion]
          : []),
      ]
    : [];
}
function now() {
  return new Date().toISOString();
}

export class Store {
  knowledge(projectId: string, key: string, body: unknown) {
    return knowledge(
      this.db,
      (work, readOnly) => this.transaction(work, readOnly),
      projectId,
      key,
      body,
    );
  }
  private readonly db: DatabaseSync;

  readonly live: LiveQueue;
  constructor(path: string, seed = true) {
    this.db = new DatabaseSync(path);
    this.live = new LiveQueue(this.db, (work) => this.transaction(work), this.publish.bind(this));
    try {
      this.db.exec('PRAGMA busy_timeout=2000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;');
      this.transaction(() => {
        // An initialized office can be empty after its last project is deleted.
        const fresh = !this.one(
          "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='projects'",
        );
        this.db.exec(schema);
        if (fresh)
          this.db.exec(`INSERT INTO projects(id,name) VALUES
          ('p-demo','주문 관리'), ('p-attendance','근태 관리'), ('p-tools','사내 도구')`);
        migrateWorkspace(this.db);
        pruneSkillFrames(this.db);
        this.execute('DELETE FROM chat_images WHERE expiresAt<=?', Date.now());
        if (seed && fresh) {
          this.insertPost(
            {
              projectId: 'p-demo',
              mode: 'development',
              title: '주문 목록 검색 조건 유지',
              instruction: '주문 목록의 검색 조건과 페이지를 복원하고 검증해 주세요.',
            },
            true,
          );
          while (this.advance()) {
            /* Materialize the sample through the same event path. */
          }
        }
      });
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  close() {
    this.db.close();
  }

  private one<T>(sql: string, ...args: SQLInputValue[]) {
    return this.db.prepare(sql).get(...args) as T | undefined;
  }

  private all<T>(sql: string, ...args: SQLInputValue[]) {
    return this.db
      .prepare(sql)
      .all(...args)
      .map((row) => ({ ...row })) as T[];
  }

  private execute(sql: string, ...args: SQLInputValue[]) {
    this.db.prepare(sql).run(...args);
  }

  private transaction<T>(work: () => T, readOnly = false): T {
    try {
      this.db.exec(readOnly ? 'BEGIN' : 'BEGIN IMMEDIATE');
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK');
      const code = (error as { errcode?: number }).errcode;
      if (code && [5, 6].includes(code & 255)) {
        fail(503, '저장소가 사용 중입니다. 잠시 후 같은 요청을 다시 시도해 주세요.');
      }
      throw error;
    }
  }

  ai(id: string) {
    return this.transaction(() => aiSettings(this.db, id), true);
  }
  directorSetting(projectId: string, key: string, body: unknown) {
    return this.transaction(() => setDirectorSetting(this.db, projectId, key, body));
  }
  recoverDirector() {
    // Store is also opened by request workers. Only the listening owner can
    // know that the previous application's calls have stopped.
    const sql = readFileSync(
      new URL('../../packages/contracts/director-recover.sql', import.meta.url),
      'utf8',
    );
    this.transaction(() => this.db.exec(sql));
  }
  cancelDirector(postId: string, key: string, commentId: string, requestKey: string) {
    return this.command(key, ['director-cancel', postId, commentId, requestKey], () => {
      const time = now();
      const changed = this.db
        .prepare(
          `UPDATE director_messages SET state='cancelled', preview='',error='',updatedAt=?
         WHERE postId=? AND commentId=? AND requestKey=? AND state IN ('reading','writing')`,
        )
        .run(time, postId, commentId, requestKey);
      if (!changed.changes)
        fail(409, '이미 처리가 끝났거나 변경된 요청입니다. 대화를 확인해 주세요.');
      this.execute(
        "INSERT INTO events(postId,kind,createdAt) VALUES(?,'director.cancelled',?)",
        postId,
        time,
      );
      return { postId };
    });
  }
  acceptSupplement(id: string, key: string, body: unknown) {
    return acceptSupplement(this.db, (work) => this.transaction(work), id, key, body);
  }
  domainAssist(id: string, key: string, body: unknown, runner: Runner, signal: AbortSignal) {
    return domainAssist(this.db, id, key, body, runner, signal);
  }
  taskPlan(
    projectId: string,
    key: string,
    body: unknown,
    runner: Runner,
    signal: AbortSignal,
    emit: (event: TaskPlanEvent) => void,
  ) {
    return taskPlan(
      this.db,
      (work) => this.transaction(work),
      projectId,
      key,
      body,
      runner,
      signal,
      emit,
    );
  }
  director(id: string, key: string, body: unknown, runner: Runner, signal: AbortSignal) {
    const post = this.detail(id);
    const run = this.run(post.runId, undefined, { postId: id });
    return director(
      this.db,
      (work) => this.transaction(work),
      post,
      run,
      key,
      body,
      runner,
      signal,
    );
  }
  runSkill(key: string, body: unknown, runner: Runner, signal: AbortSignal, home?: string) {
    return runSkill(this.db, key, body, runner, signal, home);
  }
  skillLocal(body: unknown) {
    return skillLocal(this.db, body);
  }
  skillFrames(body: unknown) {
    return this.transaction(() => saveSkillFrames(this.db, body));
  }
  async exportSkill(key: string, body: unknown) {
    const file = this.db.location();
    if (!file) reject('저장할 데이터 폴더가 없습니다.');
    reserveSkillRequest(this.db, key, 'export');
    return saveSkillFileIn(dirname(file), body);
  }
  previewSources(id: string, raw: unknown) {
    const { version, title, instruction, boardId } = fields(raw, [
      'version',
      'title',
      'instruction',
      'boardId',
    ]);
    if (
      (boardId !== undefined && (typeof boardId !== 'string' || !boardId)) ||
      typeof title !== 'string' ||
      !title.trim() ||
      title.length > 90 ||
      typeof instruction !== 'string' ||
      !instruction.trim() ||
      instruction.length > 3000 ||
      (title + instruction).includes('\0')
    )
      reject('업무 제목과 지시 내용을 확인하세요.');
    const { root, data, paths } = this.transaction(() => {
      const config = access(this.db, id);
      const paths = boardId ? sharedDomain(this.db, id, boardId)?.domain.paths : undefined;
      return { ...config, paths };
    }, true);
    if (data.version !== version || !data.project.discoveryFolders?.length)
      reject('프로젝트의 자동 탐색 설정을 다시 확인하세요.', 409);
    return selectSources(root, data, title, instruction, [], paths, { db: this.db, projectId: id })
      .preview;
  }
  globalAi() {
    return this.transaction(() => globalAiSettings(this.db), true);
  }
  changeAi(providers: Providers, id: string, key: string, action: AiAction, body: unknown) {
    return configureAi(this.db, (work) => this.transaction(work), providers, id, key, action, body);
  }
  projects(): Project[] {
    return this.transaction(() => projects(this.db), true);
  }
  configure(
    key: string,
    action: Parameters<typeof configure>[3],
    projectId: string | undefined,
    body: unknown,
  ) {
    return configure(this.db, (work) => this.transaction(work), key, action, projectId, body);
  }

  cursor() {
    // Deletion can remove the newest events. Never move the stream cursor backwards.
    return (
      this.one<{ seq: number }>("SELECT seq FROM sqlite_sequence WHERE name='events'")?.seq ?? 0
    );
  }

  changes(after: number) {
    return this.all<Change>(
      `SELECT e.id,coalesce(p.projectId,e.projectId) projectId,coalesce(e.postId,'') postId,e.runId,e.seq,e.kind
      FROM events e LEFT JOIN posts p ON p.id=e.postId WHERE e.id>? ORDER BY e.id LIMIT 200`,
      after,
    );
  }

  list({
    projectId,
    domainId,
    boardId,
    status = 'all',
    assignee,
    sort = 'updated',
    q = '',
    offset = 0,
    limit = 30,
  }: Filter = {}): ListResult {
    if (!Object.hasOwn(filters, status)) fail(422, '목록 상태를 확인해 주세요.');
    const where = filters[status as PostStatus];
    const order =
      sort === 'updated'
        ? status === 'attention'
          ? "CASE WHEN status='reconciling' OR githubState='unknown' THEN 0 WHEN approvalPending OR githubState='waiting' THEN 1 ELSE 2 END, updatedAt"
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
    return this.transaction(() => {
      const args: SQLInputValue[] = [];
      let matches = `WITH matches AS (${board} WHERE 1`;
      if (projectId) {
        required(this.one('SELECT id FROM projects WHERE id=?', projectId));
        matches += ' AND p.projectId=?';
        args.push(projectId);
      }
      if (domainId) {
        if (!projectId) fail(422, '도메인이 속한 프로젝트를 지정해 주세요.');
        required(
          this.one('SELECT id FROM domains WHERE projectId=? AND id=?', projectId, domainId),
        );
        if (!boardId) {
          matches += ` AND EXISTS (SELECT 1 FROM task_channels c JOIN boards b ON b.id=c.boardId
            WHERE c.postId=p.id AND b.projectId=p.projectId AND b.domainId=?)`;
          args.push(domainId);
        }
      }
      if (boardId) {
        if (!projectId) fail(422, '채널이 속한 프로젝트를 지정해 주세요.');
        required(
          this.one(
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
      matches += ') ';
      const statusCounts = this.one<ListResult['statusCounts']>(
        matches + `SELECT ${totals} FROM matches`,
        ...args,
      )!;
      const { all, running, done, stopped, unread } = statusCounts;
      const items = this.all<PostRow>(
        matches +
          `SELECT * FROM matches WHERE ${where}
        ORDER BY ${order} DESC,id DESC LIMIT ? OFFSET ?`,
        ...args,
        limit,
        offset,
      ).map(toPost);
      return {
        items,
        counts: { all, running, done, unread, stopped },
        statusCounts: { ...statusCounts },
        total: statusCounts[status as PostStatus],
        cursor: this.cursor(),
      };
    }, true);
  }

  private post(id: string) {
    return toPost(required(this.one<PostRow>(board + ' WHERE p.id=?', id)));
  }

  private checkScope(
    postId: string,
    projectId: string,
    scope?: Pick<Filter, 'projectId' | 'boardId' | 'domainId'>,
  ) {
    if (scope?.projectId && projectId !== scope.projectId)
      fail(404, '요청한 항목을 찾을 수 없습니다.');
    if (!scope?.domainId && !scope?.boardId) return;
    required(
      this.one(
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

  detail(
    id: string,
    scope?: { projectId?: string; domainId?: string; boardId?: string },
  ): PostDetail {
    return this.transaction(() => {
      const post = this.post(id);
      this.checkScope(id, post.projectId, scope);
      const comments = this.all<
        Omit<Comment, 'read'> & { read: number; attachmentCount: number | null; local: number }
      >(
        `
        SELECT c.id,c.postId,c.runId,r.round,r.mode,(json_extract(r.settings,'$.live') IS NOT NULL) actual,json_extract(r.settings,'$.workflow') workflow,
        json_extract(r.settings,'$.members[0].name') leadName,json_extract(r.settings,'$.members[0].position') leadPosition,c.parentId,c.kind,c.body,c.createdAt,
               CASE WHEN c.kind='report' AND r.mode='development' AND r.status='succeeded'
                         AND json_extract(r.settings,'$.live') IS NOT NULL AND json_valid(r.plan)
                    THEN json_extract(r.plan,'$.delivery.appliedAt') END appliedAt,
               (SELECT imageCount FROM chat_images WHERE commentId=c.id) attachmentCount,
               (c.kind IN ('note','reply') AND EXISTS(SELECT 1 FROM commands k
                  WHERE k.postId=c.postId AND k.commentId=c.id)) local,
               (c.kind!='report' OR c.readAt IS NOT NULL) AS read
        FROM comments c JOIN runs r ON r.id=c.runId WHERE c.postId=? ORDER BY c.rowid`,
        id,
      ).map(({ attachmentCount, local, ...row }) => ({
        ...row,
        ...(local && { localOnly: true as const }),
        ...(attachmentCount && { imageCount: attachmentCount }),
        read: !!row.read,
        ...(row.kind === 'reply' && row.id.startsWith('director-') && { director: true }),
      }));
      const directorMessages = this.all<DirectorMessage>(
        'SELECT commentId,runId,requestKey,state,preview,error,answerId,kind,mode,workflow,sharedCommentId,updatedAt FROM director_messages WHERE postId=? ORDER BY rowid',
        id,
      );
      const addenda = this.all<ReportAddendum>(
        'SELECT id,runId,reportId,version,answerId,commentId,body,createdAt FROM report_addenda WHERE postId=? ORDER BY version',
        id,
      );
      const goal = taskGoal(this.db, id);
      return { ...post, comments, directorMessages, addenda, ...(goal && { goal }) };
    }, true);
  }

  run(
    id: string,
    at?: number,
    scope?: { projectId?: string; domainId?: string; boardId?: string; postId?: string },
  ): Run {
    return this.transaction(() => {
      const info = required(
        this.one<Omit<Run, 'events' | 'evidence' | 'settings'> & { settings: string }>(
          `
        SELECT r.id,r.mode,r.postId,r.round,p.title,r.instruction,p.projectId,r.status,r.seq,r.createdAt,r.settings
        FROM runs r JOIN posts p ON p.id=r.postId WHERE r.id=?`,
          id,
        ),
      );
      const settings: RunSettings = JSON.parse(info.settings);
      this.checkScope(info.postId, info.projectId, scope);
      if (scope?.postId && info.postId !== scope.postId)
        fail(404, '요청한 항목을 찾을 수 없습니다.');
      const seq = at ?? info.seq;
      if (!Number.isSafeInteger(seq) || seq < 1 || seq > info.seq)
        fail(422, '조회할 회차 시점을 확인해 주세요.');
      const events: FlowEvent[] = [];
      const evidence: Record<string, string> = {};
      for (const row of this.all<{ payload: string; evidence: string }>(
        `
          SELECT payload,evidence FROM events WHERE runId=? AND seq<=? ORDER BY seq`,
        id,
        seq,
      )) {
        events.push(JSON.parse(row.payload));
        Object.assign(evidence, JSON.parse(row.evidence));
      }
      return { ...info, settings, seq, status: events[seq - 1].status, events, evidence };
    }, true);
  }

  // Tuple order is fixed for each command and includes its path targets. A
  // retry must be resolved before checking a now-stale version or report.
  private command(key: string, args: readonly unknown[], mutate: () => Result): Result {
    if (!key.trim()) fail(422, '요청 키가 필요합니다.');
    const hash = createHash('sha256').update(JSON.stringify(args)).digest('hex');
    return this.transaction(() => {
      const saved = this.one<CommandRow>('SELECT * FROM commands WHERE key=?', key);
      if (saved) {
        if (saved.hash !== hash) fail(409, '이 요청 키로 이미 다른 요청이 처리되었습니다.');
        return {
          postId: saved.postId,
          ...(saved.runId && { runId: saved.runId }),
          ...(saved.commentId && { commentId: saved.commentId }),
        };
      }
      if (this.one('SELECT 1 FROM project_commands WHERE key=?', key))
        fail(409, '이미 사용한 요청 키입니다.');
      const result = mutate();
      this.execute(
        'INSERT INTO commands(key,hash,postId,runId,commentId) VALUES(?,?,?,?,?)',
        key,
        hash,
        result.postId,
        result.runId ?? null,
        result.commentId ?? null,
      );
      return result;
    });
  }

  create(key: string, input: PostInput) {
    const { projectId, title, instruction, mode } = input;
    return this.command(
      key,
      [
        'create',
        projectId,
        title,
        instruction,
        mode,
        ...policyIdentity(input, input.boardId),
        ...(input.goal === undefined ? [] : ['goal', input.goal]),
      ],
      () => {
        if (key.startsWith('agent-') && input.goal !== undefined)
          fail(403, '대표가 직접 목표를 설정해 주세요.');
        return this.insertPost(input);
      },
    );
  }

  private insertPost(input: PostInput, sample = false): Result {
    const legacy =
      !input.boardId &&
      !!this.one(
        'SELECT 1 FROM projects WHERE id=? AND folder IS NULL AND version=1',
        input.projectId,
      );
    const settings = snapshot(
      this.db,
      input.projectId,
      input.boardId,
      legacy
        ? { ...input, workflow: input.mode === 'development' ? 'development' : 'analysis' }
        : input,
    );
    const postId = sample ? 'b26' : randomUUID();
    const createdAt = now();
    this.execute(
      `INSERT INTO posts(id,projectId,title,instruction,mode,createdAt,updatedAt,boardId,workflow,criteria,restrictions)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      postId,
      input.projectId,
      input.title,
      input.instruction,
      input.mode,
      createdAt,
      createdAt,
      settings.boardId,
      settings.workflow,
      settings.criteria,
      settings.restrictions,
    );
    if (input.goal !== undefined) {
      const goal = initialGoal(this.db, postId, input.goal, input.live);
      if (input.live) settings.goal = goal;
    }
    const runId = this.beginRound(postId, 1, input, createdAt, settings, sample, legacy);
    return { postId, runId };
  }

  deletePost(key: string, postId: string, body: unknown) {
    return deletePost(this.db, key, postId, body);
  }

  stageChatImages(postId: string, body: unknown) {
    const images = chatImages(fields(body, ['images']).images);
    return this.transaction(() => {
      const post = this.post(postId);
      activeBoard(this.db, post.projectId, post.boardId);
      this.execute('DELETE FROM chat_images WHERE expiresAt<=?', Date.now());
      return saveImages(this.db, postId, images);
    });
  }

  commentImages(postId: string, commentId: string): string[] {
    const row = required(
      this.one<{ images: string }>(
        'SELECT images FROM chat_images WHERE postId=? AND commentId=?',
        postId,
        commentId,
      ),
    );
    return JSON.parse(row.images);
  }

  comment(key: string, postId: string, body: string, parentId?: string, chatImagesId?: string) {
    return this.command(
      key,
      [
        'comment',
        postId,
        body,
        parentId,
        ...(chatImagesId === undefined ? [] : ['images', chatImagesId]),
      ],
      () => {
        const post = this.post(postId);
        activeBoard(this.db, post.projectId, post.boardId);
        const runId =
          parentId === undefined
            ? post.runId
            : required(
                this.one<{ runId: string }>(
                  'SELECT runId FROM comments WHERE postId=? AND id=?',
                  postId,
                  parentId,
                ),
              ).runId;
        const commentId = randomUUID();
        const createdAt = now();
        this.execute(
          `INSERT INTO comments(id,postId,runId,parentId,kind,body,createdAt)
        VALUES(?,?,?,?,?,?,?)`,
          commentId,
          postId,
          runId,
          parentId ?? null,
          parentId ? 'reply' : 'note',
          body,
          createdAt,
        );
        claimImages(this.db, postId, commentId, chatImagesId);
        this.execute('UPDATE posts SET updatedAt=? WHERE id=?', createdAt, postId);
        this.execute(
          `INSERT INTO events(postId,kind,createdAt) VALUES(?,'comment.created',?)`,
          postId,
          createdAt,
        );
        return { postId, commentId };
      },
    );
  }

  read(key: string, commentId: string) {
    return this.command(key, ['read', commentId], () => {
      const { postId, readAt } = required(
        this.one<{ postId: string; readAt: string | null }>(
          "SELECT postId,readAt FROM comments WHERE id=? AND kind='report'",
          commentId,
        ),
      );
      if (!readAt) {
        const time = now();
        this.execute('UPDATE comments SET readAt=? WHERE id=?', time, commentId);
        this.execute(
          `INSERT INTO events(postId,kind,createdAt) VALUES(?,'report.read',?)`,
          postId,
          time,
        );
      }
      return { postId, commentId };
    });
  }

  goal(key: string, postId: string, raw: unknown) {
    return this.command(key, ['task-goal', postId, raw], () => {
      const post = this.post(postId);
      activeBoard(this.db, post.projectId, post.boardId);
      if (key.startsWith('agent-')) fail(403, '목표 제어는 대표만 할 수 있습니다.');
      if (raw && typeof raw === 'object' && 'action' in raw && raw.action === 'resolve') {
        const b = fields(raw, ['action', 'expectedVersion', 'runId', 'confirmedStopped']);
        if (
          b.expectedVersion !== post.version ||
          b.runId !== post.runId ||
          b.confirmedStopped !== true ||
          post.status !== 'reconciling'
        )
          fail(409, '최신 회차와 실제 호출 종료 여부를 확인해 주세요.');
        const commentId = this.live.closeUnknown(post.runId, postId);
        return { postId, runId: post.runId, commentId };
      }
      return editGoal(this.db, post, raw);
    });
  }

  completion(
    key: string,
    postId: string,
    input: {
      runId: string;
      reportId: string;
      expectedVersion: number;
      expectedRevision: number;
      completed: boolean;
    },
  ) {
    const { runId, reportId, expectedVersion, expectedRevision, completed } = input;
    return this.command(
      key,
      ['completion', postId, runId, reportId, expectedVersion, expectedRevision, completed],
      () => {
        // Read the same eligibility as the inbox while holding the command's writer lock.
        // Only the latest round is eligible. A follow-up never inherits the previous decision.
        const from = completed ? filters.pendingReview : filters.succeeded;
        const post = required(
          this.one<{ projectId: string; boardId: string; eligible: number }>(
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
        activeBoard(this.db, post.projectId, post.boardId);
        if (!post.eligible)
          fail(
            409,
            '업무 상태가 변경되었거나 처리를 마치지 않았습니다. 최신 최종 보고를 확인해 주세요.',
          );

        const time = now();
        this.execute(
          `INSERT INTO task_completion(runId,completedAt,revision) VALUES(?,?,1)
           ON CONFLICT(runId) DO UPDATE SET completedAt=excluded.completedAt,revision=revision+1`,
          runId,
          completed ? time : null,
        );
        if (completed)
          this.execute('UPDATE comments SET readAt=coalesce(readAt,?) WHERE id=?', time, reportId);
        this.execute('UPDATE posts SET updatedAt=? WHERE id=?', time, postId);
        this.execute(
          'INSERT INTO events(postId,kind,createdAt) VALUES(?,?,?)',
          postId,
          completed ? 'post.completed' : 'post.reopened',
          time,
        );
        return { postId, runId };
      },
    );
  }

  followUp(key: string, postId: string, input: FollowInput) {
    const { reportId, expectedRound, expectedVersion, instruction, mode } = input;
    return this.command(
      key,
      [
        'followUp',
        postId,
        reportId,
        expectedRound,
        expectedVersion,
        instruction,
        mode,
        ...policyIdentity(input),
        ...(input.expectedLastCommentId === undefined ? [] : [input.expectedLastCommentId]),
        ...(input.chatImagesId === undefined ? [] : ['images', input.chatImagesId]),
        ...(input.goalConsent === undefined ? [] : ['goalConsent', input.goalConsent]),
      ],
      () => {
        if (
          key.startsWith('agent-') &&
          (input.goalConsent !== undefined ||
            taskGoal(this.db, postId)?.automatic ||
            this.post(postId).completedAt)
        )
          fail(403, '대표가 업무를 직접 재개하거나 자동 보완 설정을 확인해 주세요.');
        return this.insertFollowUp(postId, input);
      },
    );
  }

  ciRepair(key: string, previous: string) {
    // Only the native GitHub controller can ask to consume an existing consent.
    // Verification, version checks, creation and the receipt share one writer.
    return this.command(key, ['ci-repair', previous], () => {
      const { postId, input } = repairRequest(this.db, previous, access, { key });
      const { runId } = this.insertFollowUp(postId, input, previous);
      return { postId, runId };
    });
  }

  private insertFollowUp(postId: string, input: FollowInput, ciRepair?: string) {
    const { reportId, expectedRound, expectedVersion, instruction, mode } = input;
    const post = this.post(postId);
    const report = required(
      this.one<{ runId: string }>(
        `
        SELECT runId FROM comments WHERE id=? AND postId=? AND kind='report'`,
        reportId,
        postId,
      ),
    );
    if (
      report.runId !== post.runId ||
      post.round !== expectedRound ||
      post.version !== expectedVersion
    ) {
      fail(409, '회차가 변경되었습니다. 최신 종료 보고에서 추가 지시를 시작해 주세요.');
    }
    if (
      input.expectedLastCommentId !== undefined &&
      this.one<{ id: string }>(
        'SELECT id FROM comments WHERE postId=? ORDER BY rowid DESC LIMIT 1',
        postId,
      )?.id !== input.expectedLastCommentId
    ) {
      fail(409, '대화가 변경됐습니다. 최신 메시지를 확인한 뒤 다시 보내세요.');
    }
    const goal = goalForRound(this.db, post, instruction, input.live, input.goalConsent);
    const createdAt = now();
    const runId = this.beginRound(
      postId,
      post.round + 1,
      { title: post.title, instruction, mode, live: input.live },
      createdAt,
      {
        ...snapshot(this.db, post.projectId, post.boardId, {
          ...input,
          workflow: input.workflow ?? post.workflow,
          criteria: input.criteria ?? post.criteria,
          restrictions: input.restrictions ?? post.restrictions,
        }),
        ...(goal && input.live && !ciRepair && { goal }),
        ...((!goal || ciRepair) &&
          input.live &&
          taskGoal(this.db, postId) && { manualGoal: true as const }),
        ...(ciRepair && { ciRepair }),
      },
    );
    const commentId = randomUUID();
    this.execute(
      `INSERT INTO comments(id,postId,runId,parentId,kind,body,createdAt)
        VALUES(?,?,?,?,'instruction',?,?)`,
      commentId,
      postId,
      runId,
      reportId,
      instruction,
      createdAt,
    );
    claimImages(this.db, postId, commentId, input.chatImagesId);
    this.execute('UPDATE posts SET version=version+1,updatedAt=? WHERE id=?', createdAt, postId);
    return { postId, runId, commentId };
  }

  // Freeze the validated synthetic script so restart can resume at the next
  // sequence. Only the published prefix goes into the event log and the API.
  delivery(id: string) {
    return this.transaction(() => delivery(this.db, id), true);
  }
  runSource(id: string, query: unknown) {
    return this.transaction(() => runSource(this.db, id, query), true);
  }
  apply(key: string, id: string, raw: unknown) {
    const approved = approval(raw);
    this.command(key, ['apply', id, approved], () => {
      const { postId, runId } = delivery(this.db, id, approved);
      return { postId, runId };
    });
    return this.delivery(id);
  }
  private beginRound(
    postId: string,
    round: number,
    input: { title: string; instruction: string; mode: Mode; live?: PolicyInput['live'] },
    createdAt: string,
    settings: RunSettings,
    sample = false,
    legacy = false,
  ) {
    const id = sample ? 'r1' : randomUUID();
    if (input.live) {
      if (sample || legacy || !['analysis', 'development'].includes(input.mode))
        fail(422, '등록된 프로젝트에서 분석 또는 개발을 선택해 주세요.');
      const { projectId } = required(
        this.one<{ projectId: string }>('SELECT projectId FROM posts WHERE id=?', postId),
      );
      const excluded = input.live.excluded;
      if (
        excluded !== undefined &&
        (!input.live.sourceStamp ||
          !Array.isArray(excluded) ||
          !excluded.length ||
          excluded.length >= 24 ||
          excluded.some(
            (n, i) =>
              !Number.isSafeInteger(n) || n < 0 || n >= 24 || (i > 0 && n <= excluded[i - 1]),
          ))
      )
        fail(422, '제외할 자료를 확인하세요.');
      liveSettings(this.db, projectId, input.live, settings);
      const projectPolicy = aiSettings(this.db, projectId, false).project;
      if (input.mode === 'development' && instructionOnly(projectPolicy))
        fail(409, '개발하려면 Git 저장소와 공유할 소스 범위를 설정하세요.');
      const auto = !!projectPolicy.discoveryFolders?.length;
      if (
        auto !== (input.live.sourceStamp !== undefined) ||
        (auto && !/^[a-f0-9]{64}$/.test(input.live.sourceStamp ?? ''))
      )
        fail(409, '전송할 소스 목록을 다시 확인하세요.');
    }
    const plan: Plan = settings.live
      ? {
          events: [
            {
              seq: 1,
              status: 'queued',
              kind: 'round.created',
              add: [
                { id: 'S', role: 'owner', title: '업무 지시', parents: [], state: 'passed' },
                { id: 'F', role: 'system', title: '최종 보고', parents: [], state: 'waiting' },
              ],
            },
          ],
          evidence: {},
        }
      : legacy
        ? scenario({ ...input, round, sample })
        : simulate({ ...input, round, settings });
    this.execute(
      `INSERT INTO runs(id,postId,round,instruction,mode,status,plan,createdAt,settings)
      VALUES(?,?,?,?,?,'queued',?,?,?)`,
      id,
      postId,
      round,
      input.instruction,
      input.mode,
      JSON.stringify(plan),
      createdAt,
      JSON.stringify(settings),
    );
    if (settings.goal?.automatic) {
      this.execute(
        'INSERT INTO goal_dispatch(runId,goalId,startedAt) VALUES(?,?,?)',
        id,
        settings.goal.id,
        Date.now(),
      );
    }
    if (input.live?.framesId !== undefined) {
      const { projectId } = required(
        this.one<{ projectId: string }>('SELECT projectId FROM posts WHERE id=?', postId),
      );
      claimSkillFrames(this.db, projectId, input.live, id);
    }
    this.publish({ id, postId, seq: 0 }, plan.events[0], plan.evidence, createdAt);
    return id;
  }

  tick(): boolean {
    if (
      !this.one(
        "SELECT 1 FROM runs WHERE closedAt IS NULL AND json_extract(settings,'$.live') IS NULL LIMIT 1",
      )
    )
      return false;
    return this.transaction(() => this.advance());
  }

  // Read the next sequence after acquiring the write lock. Cancellation and
  // completion cannot publish past each other, including across connections.
  private advance(): boolean {
    const active = this.one<Active>(`SELECT id,postId,seq,plan FROM runs
      WHERE closedAt IS NULL AND json_extract(settings,'$.live') IS NULL ORDER BY rowid LIMIT 1`);
    if (!active) return false;
    const plan: Plan = JSON.parse(active.plan);
    this.publish(active, plan.events[active.seq], plan.evidence, now());
    return true;
  }

  cancel(key: string, runId: string) {
    return this.command(key, ['cancel', runId], () => {
      const active = required(
        this.one<Active & { closedAt: string | null }>(
          'SELECT id,postId,seq,plan,closedAt FROM runs WHERE id=?',
          runId,
        ),
      );
      if (active.closedAt) fail(409, '이미 종료된 회차입니다.');
      if (
        this.one(
          "SELECT 1 FROM runs WHERE id=? AND json_extract(settings,'$.live') IS NOT NULL",
          runId,
        )
      ) {
        const commentId = this.live.cancel(runId);
        return { postId: active.postId, runId, ...(commentId ? { commentId } : {}) };
      }
      const plan: Plan = JSON.parse(active.plan);
      const states: Record<string, string> = {};
      for (const step of plan.events.slice(0, active.seq)) {
        for (const node of step.add ?? []) states[node.id] = node.state;
        Object.assign(states, step.changes);
      }
      const changes: Record<string, string> = {};
      for (const [id, state] of Object.entries(states)) {
        if (['queued', 'waiting', 'running'].includes(state)) changes[id] = 'cancelled';
      }
      const commentId = this.publish(
        active,
        {
          seq: active.seq + 1,
          kind: 'round.closed',
          status: 'cancelled',
          changes,
          report: {
            kind: 'report',
            source: 'team_records',
            owner: 'lead',
            summary:
              '[합성 보고] 대표 요청으로 작업을 중단했습니다. 원본에 반영된 변경은 없습니다.',
          },
        },
        {},
        now(),
      );
      return { postId: active.postId, runId, commentId };
    });
  }

  private publish(
    run: Pick<Active, 'id' | 'postId' | 'seq'>,
    step: Step,
    evidence: Record<string, string>,
    createdAt: string,
  ) {
    if (step.seq !== run.seq + 1) throw new Error('회차 순번이 일치하지 않습니다.');
    const event: FlowEvent = { ...step, createdAt };
    const { id, postId } = run;
    const closing = event.kind === 'round.closed';
    if (closing !== !!event.report) throw new Error('회차 종료와 보고가 일치하지 않습니다.');
    if (event.report) {
      const commentId = id === 'r1' ? 'c1' : randomUUID();
      event.report = { ...event.report, id: commentId };
      this.execute(
        `INSERT INTO comments(id,postId,runId,kind,body,createdAt)
        VALUES(?,?,?,'report',?,?)`,
        commentId,
        postId,
        id,
        event.report.summary,
        createdAt,
      );
      this.execute('UPDATE posts SET updatedAt=?,version=version+1 WHERE id=?', createdAt, postId);
    }
    const submitted = Object.fromEntries((event.evidence ?? []).map((key) => [key, evidence[key]]));
    this.execute(
      `INSERT INTO events(postId,runId,seq,kind,createdAt,payload,evidence)
      VALUES(?,?,?,?,?,?,?)`,
      postId,
      id,
      event.seq,
      event.kind,
      createdAt,
      JSON.stringify(event),
      JSON.stringify(submitted),
    );
    this.execute(
      `UPDATE runs SET seq=?,status=?,closedAt=?,plan=CASE WHEN ? THEN NULL ELSE plan END
      WHERE id=?`,
      event.seq,
      event.status,
      closing ? createdAt : null,
      Number(closing),
      id,
    );
    if (closing || event.kind === 'execution.unknown') clearSkillFrames(this.db, id);
    return event.report?.id;
  }
}
