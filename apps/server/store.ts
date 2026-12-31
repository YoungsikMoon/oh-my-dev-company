import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { dirname } from 'node:path';
import { drafts } from './drafts.ts';
import { knowledge } from './knowledge.ts';
import { runSkill, reserveSkillRequest } from './skillRun.ts';
import { director } from './director.ts';
import { acceptSupplement } from './reportAddenda.ts';
import { taskPlan } from './taskPlan.ts';
import { editGoal } from './taskGoal.ts';
import type { TaskPlanEvent } from '../../packages/contracts/taskPlan.ts';
import { domainAssist } from './domainAssist.ts';
import { skillLocal } from './skillLocal.ts';
import { saveSkillFrames, pruneSkillFrames } from './skillFrames.ts';
import { saveSkillFileIn } from './skillExport.ts';
import type { Runner } from './team.ts';
import {
  presets,
  type FollowInput,
  type ListResult,
  type PostDetail,
  type PostInput,
  type Project,
  type Run,
  type Workflow,
} from '../../packages/contracts/index.ts';
import { initializeWorkspace, migrateWorkspace } from './migration.ts';
import { builtIn } from './localDefaults.ts';
import { activeBoard, configure, fields, projects, reject } from './projects.ts';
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
import { LiveQueue, access } from './liveQueue.ts';
import { selectSources } from './sourceSelection.ts';
import { sharedDomain } from './domainContext.ts';
import { browserEvidence } from './browserEvidence.ts';
import { runSource } from './runSource.ts';
import { command, execute, fail, one, transaction } from './storeDb.ts';
import { ownerPage, ownerQuality, type OwnerFilter } from './owner.ts';
import { advance, cancel, publish, tick } from './storeEvents.ts';
import { create, insertPost, recordExternal, followUp, ciRepair } from './storeRounds.ts';
import {
  getPost,
  cursor,
  changes,
  list,
  detail,
  run,
  type Filter,
  type PostScope,
  type RunScope,
  type CompletionInput,
} from './storeQueries.ts';
import {
  cancelDirector,
  stageChatImages,
  commentAttachments,
  comment,
  read,
  completion,
} from './storeComments.ts';

export class Store {
  private readonly db: DatabaseSync;
  private pendingDemo = false;
  readonly legacyProfile: boolean;

  readonly live: LiveQueue;
  constructor(path: string, seed: boolean | 'session' = true) {
    this.db = new DatabaseSync(path);
    this.live = new LiveQueue(
      this.db,
      (work) => transaction(this.db, work),
      publish.bind(null, this.db),
    );
    try {
      this.db.exec('PRAGMA busy_timeout=2000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;');
      this.legacyProfile = transaction(this.db, () => {
        // An initialized office can be empty after its last project is deleted.
        const fresh = !one(
          this.db,
          "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='projects'",
        );
        this.db.exec(schema);
        migrateWorkspace(this.db);
        pruneSkillFrames(this.db);
        execute(this.db, 'DELETE FROM chat_images WHERE expiresAt<=?', Date.now());
        if (fresh && seed === 'session') this.pendingDemo = true;
        else if (fresh) this.examples(seed === true);
        if (fresh) return false;
        if (one(this.db, "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='locale_origin'"))
          return !!one(this.db, 'SELECT 1 FROM locale_origin WHERE id=1 AND legacy=1');
        return !!one(this.db, 'SELECT 1 FROM projects UNION ALL SELECT 1 FROM ai_global LIMIT 1');
      });
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  // Wait for the selected language before creating the shared demo snapshot.
  // A session re-open, locale change or existing database must not reset it.
  startDemo() {
    if (!this.pendingDemo) return;
    transaction(this.db, () => {
      if (!one(this.db, 'SELECT 1 FROM projects')) this.examples(true);
    });
    this.pendingDemo = false;
  }

  private examples(sample: boolean) {
    const workflows = Object.keys(presets) as Workflow[];
    for (const [id, name, color] of [
      ['p-demo', '주문 관리', '#4f46e5'],
      ['p-attendance', '근태 관리', '#008674'],
      ['p-tools', '사내 도구', '#bf6312'],
    ] as const) {
      execute(
        this.db,
        'INSERT INTO projects(id,name,color) VALUES(?,?,?)',
        id,
        builtIn(name),
        color,
      );
      initializeWorkspace(this.db, id, workflows);
    }
    if (!sample) return;
    insertPost(
      this.db,
      {
        projectId: 'p-demo',
        mode: 'development',
        title: builtIn('주문 목록 검색 조건 유지'),
        instruction: builtIn('주문 목록의 검색 조건과 페이지를 복원하고 검증해 주세요.'),
      },
      true,
    );
    while (advance(this.db)) {
      /* Materialize the sample through the same event path. */
    }
  }

  close() {
    this.db.close();
  }

  drafts(projectId: string, key: string, body: unknown) {
    return drafts(this.db, projectId, key, body);
  }
  knowledge(projectId: string, key: string, body: unknown) {
    return knowledge(
      this.db,
      (work, readOnly) => transaction(this.db, work, readOnly),
      projectId,
      key,
      body,
    );
  }
  ai(id: string) {
    return transaction(this.db, () => aiSettings(this.db, id), true);
  }
  directorSetting(projectId: string, key: string, body: unknown) {
    return transaction(this.db, () => setDirectorSetting(this.db, projectId, key, body));
  }
  recoverDirector() {
    // Store is also opened by request workers. Only the listening owner can
    // know that the previous application's calls have stopped.
    const sql = readFileSync(
      new URL('../../packages/contracts/director-recover.sql', import.meta.url),
      'utf8',
    );
    transaction(this.db, () => this.db.exec(sql));
  }
  cancelDirector(postId: string, key: string, commentId: string, requestKey: string) {
    return cancelDirector(this.db, postId, key, commentId, requestKey);
  }
  acceptSupplement(id: string, key: string, body: unknown) {
    return acceptSupplement(this.db, (work) => transaction(this.db, work), id, key, body);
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
      (work) => transaction(this.db, work),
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
      (work) => transaction(this.db, work),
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
    return transaction(this.db, () => saveSkillFrames(this.db, body));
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
    const { root, data, paths } = transaction(
      this.db,
      () => {
        const config = access(this.db, id);
        const paths = boardId ? sharedDomain(this.db, id, boardId)?.domain.paths : undefined;
        return { ...config, paths };
      },
      true,
    );
    if (data.version !== version || !data.project.discoveryFolders?.length)
      reject('프로젝트의 자동 탐색 설정을 다시 확인하세요.', 409);
    return selectSources(root, data, title, instruction, [], paths, { db: this.db, projectId: id })
      .preview;
  }
  globalAi() {
    return transaction(this.db, () => globalAiSettings(this.db), true);
  }
  changeAi(providers: Providers, id: string, key: string, action: AiAction, body: unknown) {
    return configureAi(
      this.db,
      (work) => transaction(this.db, work),
      providers,
      id,
      key,
      action,
      body,
    );
  }
  projects(): Project[] {
    return transaction(this.db, () => projects(this.db), true);
  }
  configure(
    key: string,
    action: Parameters<typeof configure>[3],
    projectId: string | undefined,
    body: unknown,
  ) {
    return configure(this.db, (work) => transaction(this.db, work), key, action, projectId, body);
  }

  cursor() {
    return cursor(this.db);
  }
  changes(after: number) {
    return changes(this.db, after);
  }
  ownerQuality(projectId?: string) {
    return ownerQuality(this.db, projectId);
  }
  owner(filter: OwnerFilter = {}) {
    return ownerPage(this.db, filter);
  }
  list(filter: Filter = {}): ListResult {
    return list(this.db, filter);
  }
  detail(id: string, scope?: PostScope): PostDetail {
    return detail(this.db, id, scope);
  }
  run(id: string, at?: number, scope?: RunScope): Run {
    return run(this.db, id, at, scope);
  }

  create(key: string, input: PostInput) {
    return create(this.db, key, input);
  }
  recordExternal(key: string, body: unknown) {
    return recordExternal(this.db, key, body);
  }
  deletePost(key: string, postId: string, body: unknown) {
    return deletePost(this.db, key, postId, body);
  }

  stageChatImages(postId: string, body: unknown) {
    return stageChatImages(this.db, postId, body);
  }
  commentImages(postId: string, commentId: string): string[] {
    return commentAttachments(this.db, postId, commentId).images;
  }
  commentFiles(postId: string, commentId: string) {
    return commentAttachments(this.db, postId, commentId).files;
  }
  comment(key: string, postId: string, body: string, parentId?: string, chatImagesId?: string) {
    return comment(this.db, key, postId, body, parentId, chatImagesId);
  }
  read(key: string, commentId: string) {
    return read(this.db, key, commentId);
  }
  completion(key: string, postId: string, input: CompletionInput) {
    return completion(this.db, key, postId, input);
  }

  goal(key: string, postId: string, raw: unknown) {
    return command(this.db, key, ['task-goal', postId, raw], () => {
      const post = getPost(this.db, postId);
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

  followUp(key: string, postId: string, input: FollowInput) {
    return followUp(this.db, key, postId, input);
  }
  ciRepair(key: string, previous: string) {
    return ciRepair(this.db, key, previous);
  }
  delivery(id: string) {
    return transaction(this.db, () => delivery(this.db, id), true);
  }
  browserEvidence(id: string, summary: boolean) {
    return transaction(this.db, () => browserEvidence(this.db, id, summary), true);
  }
  runSource(id: string, query: unknown) {
    return transaction(this.db, () => runSource(this.db, id, query), true);
  }
  apply(key: string, id: string, raw: unknown) {
    const approved = approval(raw);
    command(this.db, key, ['apply', id, approved], () => {
      const { postId, runId } = delivery(this.db, id, approved);
      return { postId, runId };
    });
    return this.delivery(id);
  }
  applyGitHub(key: string, id: string) {
    command(this.db, key, ['github-apply', id], () => {
      const { postId, runId } = delivery(this.db, id, { githubKey: key });
      return { postId, runId };
    });
    return this.delivery(id);
  }

  tick(): boolean {
    return tick(this.db);
  }
  cancel(key: string, runId: string) {
    return cancel(this.db, this.live, key, runId);
  }
}
