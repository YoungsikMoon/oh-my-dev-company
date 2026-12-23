import { randomUUID } from 'node:crypto';
import { chatImages, saveImages } from './chatImages.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { PostDetail, Run } from '../../packages/contracts/index.ts';
import type { DirectorRequest, DirectorResponse } from '../../packages/contracts/director.ts';
import { fields, activeBoard, reject } from './projects.ts';
import { roster } from './migration.ts';
import { aiSettings, globalAiSettings, projectInfo } from './aiSettings.ts';
import { chooseModel } from './analysisPolicy.ts';
import { CodexError } from './codex-process.ts';
import { reserveSkillRequest } from './skillRun.ts';
import { buildDirectorPrompt, directorSchema, parseDirector } from './directorModel.ts';
import { domainContext, domainGuidance, sharedDomain } from './domainContext.ts';
import type { Runner } from './team.ts';

function parse(raw: unknown): DirectorRequest {
  const b = fields(raw, [
    'purpose',
    'text',
    'parentId',
    'version',
    'projectVersion',
    'expectedVersion',
    'lastCommentId',
    'runId',
    'images',
    'shareImages',
  ]);
  if (
    (b.purpose !== 'chat' && b.purpose !== 'draft') ||
    typeof b.text !== 'string' ||
    b.text.length > (b.purpose === 'draft' ? 3000 : 2000) ||
    /[\0\p{Cs}]/u.test(b.text) ||
    (b.purpose === 'chat' && !b.text.trim()) ||
    !Number.isSafeInteger(b.version) ||
    (b.projectVersion !== undefined && !Number.isSafeInteger(b.projectVersion)) ||
    !Number.isSafeInteger(b.expectedVersion) ||
    typeof b.runId !== 'string' ||
    !b.runId ||
    (b.lastCommentId !== null && typeof b.lastCommentId !== 'string') ||
    (b.parentId !== undefined && (typeof b.parentId !== 'string' || !b.parentId))
  ) {
    reject('업무와 메시지 내용을 확인해 주세요.');
  }
  if (b.images !== undefined || b.shareImages !== undefined) {
    if (b.shareImages !== true) reject('이번 요청의 이미지 전송을 확인하세요.');
    b.images = chatImages(b.images);
  }
  return { ...b, text: b.text.trim() } as DirectorRequest;
}

type Transaction = <T>(work: () => T) => T;

// Only this server writes director replies. A user cannot pick a comment ID or author.
// The original message and its answer become visible together, without creating a run.
function save(db: DatabaseSync, post: PostDetail, req: DirectorRequest, answer?: string) {
  const commentId = randomUUID();
  const answerId = answer ? 'director-' + randomUUID() : undefined;
  const parent = post.comments.find((c) => c.id === req.parentId);
  const now = new Date().toISOString();
  const append = db.prepare(
    'INSERT INTO comments(id,postId,runId,parentId,kind,body,createdAt) VALUES(?,?,?,?,?,?,?)',
  );
  append.run(
    commentId,
    post.id,
    parent?.runId ?? post.runId,
    parent?.id ?? null,
    parent ? 'reply' : 'note',
    req.text,
    now,
  );
  if (req.images) saveImages(db, post.id, req.images, commentId);
  if (answerId && answer)
    append.run(answerId, post.id, post.runId, commentId, 'reply', answer, now);
  db.prepare('UPDATE posts SET updatedAt=? WHERE id=?').run(now, post.id);
  db.prepare("INSERT INTO events(postId,kind,createdAt) VALUES(?,'comment.created',?)").run(
    post.id,
    now,
  );
  return { commentId, answerId };
}

export async function director(
  db: DatabaseSync,
  tx: Transaction,
  post: PostDetail,
  run: Run,
  key: string,
  raw: unknown,
  runner: Runner,
  abort: AbortSignal,
): Promise<DirectorResponse> {
  const req = parse(raw);
  const signal = AbortSignal.any([abort, AbortSignal.timeout(150000)]);
  const stop = () =>
    reject(
      abort.aborted ? '기술이사 요청을 취소했습니다.' : '응답 시간이 길어 요청을 중단했습니다.',
      409,
    );
  const data = aiSettings(db, post.projectId, false);
  const project = projectInfo(db, post.projectId);
  if (!data.project.directorEnabled)
    reject('이 프로젝트의 AI 기술이사 대화를 먼저 켜 주세요.', 409);
  if (data.connection?.login !== 'chatgpt' || !data.connection.ready)
    reject('전역 설정에서 ChatGPT 로그인과 Codex 연결을 확인해 주세요.', 409);
  const lead = roster(db, post.projectId).find((m) => m.role === 'lead' && m.active);
  if (!lead) reject('프로젝트 조직도에서 기술이사 배정을 확인해 주세요.', 409);
  if (req.parentId && !post.comments.some((c) => c.id === req.parentId))
    reject('답글 대상을 찾지 못했습니다.', 409);
  if (
    req.purpose === 'draft' &&
    !post.comments.some((c) => c.runId === post.runId && c.kind === 'report')
  )
    reject('최신 보고가 도착하면 후속 작업 초안을 만들 수 있습니다.', 409);
  // No database lock is held while waiting for the model. Check the exact thread
  // again in the transaction that commits the public exchange.
  function check() {
    if (signal.aborted) stop();
    activeBoard(db, post.projectId, post.boardId);
    if (
      data.version !== req.version ||
      (req.projectVersion !== undefined && req.projectVersion !== project.version) ||
      globalAiSettings(db).version !== req.version ||
      projectInfo(db, post.projectId).version !== project.version
    )
      reject('프로젝트나 AI 설정이 변경됐습니다. 다시 확인해 주세요.', 409);
    const state = db
      .prepare(
        'SELECT p.version,(SELECT id FROM comments WHERE postId=p.id ORDER BY rowid DESC LIMIT 1) lastId FROM posts p WHERE p.id=?',
      )
      .get(post.id);
    if (
      !state ||
      post.version !== req.expectedVersion ||
      req.runId !== post.runId ||
      state.version !== req.expectedVersion ||
      state.lastId !== req.lastCommentId ||
      (post.comments.at(-1)?.id ?? null) !== req.lastCommentId
    )
      reject('대화가 변경됐습니다. 최신 메시지를 확인한 뒤 다시 보내세요.', 409);
  }
  const { model, effort } = chooseModel(
    data,
    lead,
    req.purpose === 'chat' ? '대화 분류와 질문 답변' : '다음 업무 작성',
  );
  // Ordinary comments have a command record, including those saved by old clients.
  // Reads and follow-ups also have command records, so keep reports and instructions.
  const localNotes = new Set(
    db
      .prepare(
        `SELECT k.commentId FROM commands k
         JOIN comments c ON c.postId=k.postId AND c.id=k.commentId
         WHERE k.postId=? AND c.kind IN ('note','reply')`,
      )
      .all(post.id)
      .map((row) => row.commentId),
  );
  const shared = { ...post, comments: post.comments.filter((c) => !localNotes.has(c.id)) };
  if (req.parentId && localNotes.has(req.parentId))
    reject('이 글은 댓글로만 저장했습니다. 기술이사에게 보낼 내용은 새 메시지에 적어 주세요.', 409);
  // The director grant is independent of file sharing. No source lookup, tool
  // selection or attachment is implied by a domain or by a follow-up draft.
  const scope = sharedDomain(db, post.projectId, post.boardId);
  const prompt = buildDirectorPrompt(
    shared,
    run,
    req,
    [data.system.instructions, data.project.instructions, lead.instructions].filter(Boolean),
    scope
      ? {
          guidance: domainGuidance,
          context: domainContext(scope, [post.title, run.instruction, req.text].join(' ')),
        }
      : undefined,
  );
  tx(() => {
    check();
    reserveSkillRequest(db, key, 'director');
  });
  let output: string;
  try {
    const result = await runner({
      model,
      effort,
      prompt,
      ...(req.images && { images: req.images }),
      schema: directorSchema,
      signal,
      onEvent(event) {
        if (event.kind === 'thread') check();
      },
    });
    output = result.text;
  } catch (error) {
    if (signal.aborted) stop();
    if (error instanceof CodexError) reject(error.message, 409);
    if (error instanceof Error && 'statusCode' in error) throw error;
    reject('기술이사가 응답하지 못했습니다. 연결을 확인하거나 댓글로 남겨 주세요.', 409);
  }
  const result = parseDirector(output, req.purpose);
  return tx(() => {
    check();
    const record =
      result.kind === 'comment' || result.kind === 'answer' || result.kind === 'clarify'
        ? save(db, post, req, result.kind === 'comment' ? undefined : result.text)
        : {};
    return { ...result, postId: post.id, ...record };
  });
}
