import { chatImages } from './chatImages.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { PostDetail, Run } from '../../packages/contracts/index.ts';
import type { DirectorRequest, DirectorResponse } from '../../packages/contracts/director.ts';
import { fields, activeBoard, reject } from './projects.ts';
import { roster } from './migration.ts';
import { aiSettings, globalAiSettings, projectInfo } from './aiSettings.ts';
import { chooseModel } from './analysisPolicy.ts';
import { CodexError } from './codex-process.ts';
import { reserveSkillRequest } from './skillRun.ts';
import {
  buildDirectorPrompt,
  directorSchema,
  conversationSchema,
  parseDirector,
} from './directorModel.ts';
import {
  appendOwner,
  appendAnswer,
  conversationFacts,
  failTurn,
  finish,
  prepareTurn,
  priorAnswer,
  receive,
  requestHash,
  trackTurn,
} from './directorMessages.ts';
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
    'durable',
    'shareCommentId',
    'retryCommentId',
  ]);
  if (
    (b.purpose !== 'chat' && b.purpose !== 'draft') ||
    typeof b.text !== 'string' ||
    b.text.length > (b.purpose === 'draft' ? 3000 : 2000) ||
    /[\0\p{Cs}]/u.test(b.text) ||
    (b.purpose === 'chat' && !b.text.trim() && !b.shareCommentId && !b.retryCommentId) ||
    (b.durable !== undefined && (b.durable !== true || b.purpose !== 'chat')) ||
    [b.retryCommentId, b.shareCommentId].some(
      (id) =>
        id !== undefined &&
        (!b.durable ||
          typeof id !== 'string' ||
          !id ||
          id.length > 128 ||
          b.parentId !== undefined ||
          b.images !== undefined),
    ) ||
    (b.retryCommentId !== undefined && (b.shareCommentId !== undefined || b.text !== '')) ||
    (b.shareCommentId !== undefined && b.shareImages !== undefined) ||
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
    if (!b.retryCommentId) b.images = chatImages(b.images);
  }
  return { ...b, text: b.text.trim() } as DirectorRequest;
}

type Transaction = <T>(work: () => T) => T;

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
  const input = parse(raw);
  const hash = input.durable ? requestHash(post.id, input) : '';
  if (input.durable) {
    const prior = priorAnswer(db, post.id, key, hash);
    if (prior) return prior;
  }
  const { request: req, existingId, shared } = prepareTurn(db, post, input);
  let last = req.lastCommentId;
  let signal = AbortSignal.any([abort, AbortSignal.timeout(150000)]);
  const stop = () =>
    reject(
      abort.aborted ? '기술이사 요청을 취소했습니다.' : '응답 시간이 길어 요청을 중단했습니다.',
      409,
    );
  const data = aiSettings(db, post.projectId, false);
  const project = projectInfo(db, post.projectId);
  if (!data.project.directorEnabled)
    reject('이 프로젝트의 AI 기술이사 대화를 먼저 켜 주세요.', 409);
  const members = roster(db, post.projectId);
  const lead = members.find((m) => m.role === 'lead' && m.active);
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
      state.lastId !== last ||
      (post.comments.at(-1)?.id ?? null) !== req.lastCommentId
    )
      reject('대화가 변경됐습니다. 최신 메시지를 확인한 뒤 다시 보내세요.', 409);
  }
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
          context: domainContext(scope, [post.title, run.instruction, req.text].join(' '), members),
        }
      : undefined,
    req.durable ? conversationFacts(db, post) : undefined,
  );
  const commentId = tx(() => {
    check();
    reserveSkillRequest(db, key, 'director');
    if (req.durable) return receive(db, post, req, existingId, key, hash);
  });
  if (commentId && !existingId) last = commentId;
  const tracking = commentId ? trackTurn(db, post.id, key) : undefined;
  if (tracking) signal = AbortSignal.any([signal, tracking.signal]);
  let failure = '기술이사가 응답하지 못했습니다. 연결을 확인하고 다시 시도해 주세요.';
  try {
    if (data.connection?.login !== 'chatgpt' || !data.connection.ready) {
      failure = '전역 설정에서 ChatGPT 로그인과 Codex 연결을 확인해 주세요.';
      reject(failure, 409);
    }
    const { model, effort } = chooseModel(
      data,
      lead,
      req.purpose === 'chat' ? '대화 분류와 질문 답변 ' + req.text : '다음 업무 작성',
    );
    const result = await runner({
      model,
      effort,
      prompt,
      ...(req.images && { images: req.images }),
      schema: req.durable ? conversationSchema : directorSchema,
      signal,
      onDelta: tracking?.onDelta,
      onEvent(event) {
        if (event.kind === 'thread' || event.kind === 'turn') check();
      },
    });
    const outcome = parseDirector(result.text, req.purpose, !!req.durable);
    // A proposal to continue read-only work cannot silently request edit access.
    if (outcome.kind === 'resume' && (run.mode ?? post.mode) !== 'development')
      outcome.mode = 'analysis';
    if (
      outcome.kind === 'supplement' &&
      !post.comments.some((c) => c.kind === 'report' && c.runId === post.runId)
    )
      reject('최종 보고를 확인한 후 보완할 수 있습니다.', 409);
    return tx(() => {
      check();
      const response = { ...outcome, postId: post.id };
      if (commentId) return finish(db, post, key, commentId, response);
      // Old clients only save a completed exchange. Draft-only requests stay private.
      const record =
        outcome.kind === 'comment' || outcome.kind === 'answer' || outcome.kind === 'clarify'
          ? appendAnswer(db, post, appendOwner(db, post, req), outcome.text)
          : {};
      return { ...response, ...record };
    });
  } catch (error) {
    if (commentId) {
      if (signal.aborted)
        failure = abort.aborted
          ? '기술이사 요청을 취소했습니다.'
          : '답변을 확인할 수 없습니다. 다시 시도해 주세요.';
      tx(() => failTurn(db, post.id, key, abort.aborted, failure));
    }
    if (signal.aborted) stop();
    if (error instanceof CodexError) reject(error.message, 409);
    if (error instanceof Error && 'statusCode' in error) throw error;
    return reject(failure, 409);
  } finally {
    tracking?.dispose();
  }
}
