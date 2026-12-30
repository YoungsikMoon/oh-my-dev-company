import { inspectRuntimes } from './languageRuntimes.ts';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { KnowledgeMemory, KnowledgeView } from '../../packages/contracts/knowledge.ts';
import { digest } from './analysisPolicy.ts';
import { aiSettings, projectInfo } from './aiSettings.ts';
import { safeNote, recordChange, sameScope, relations } from './memoryPolicy.ts';
import { sourceReport, reference, notes, memoryView, proposals } from './memoryHistory.ts';
import { keywords } from './domainContext.ts';
import { fields, reject } from './projects.ts';
import {
  collectIndex,
  indexState,
  policyKey,
  publicFiles,
  type IndexContext,
  type Snapshot,
} from './knowledgeIndex.ts';

type Advisory = Pick<KnowledgeMemory, 'id' | 'source' | 'text'> & {
  scope: 'project' | 'domain' | 'task';
};
type Tx = <T>(work: () => T, readOnly?: boolean) => T;
const conflict = () => reject('프로젝트 지식이 바뀌었습니다. 다시 불러와 확인해 주세요.', 409);
function identifier(input: unknown) {
  if (typeof input !== 'string' || !/^[\w-]{1,128}$/.test(input))
    reject('기억의 범위와 근거를 확인해 주세요.');
  return input;
}
function scope(ctx: IndexContext) {
  const info = projectInfo(ctx.db, ctx.projectId);
  const policy = aiSettings(ctx.db, ctx.projectId, false).project;
  const root = info.path ?? '';
  return { root, policy, archived: info.archived, scopeKey: policyKey(root, policy) };
}
function isStale(ctx: IndexContext, snapshot?: Snapshot) {
  if (!snapshot) return false;
  try {
    const { root, policy, archived, scopeKey } = scope(ctx);
    return (
      archived ||
      snapshot.scope !== scopeKey ||
      collectIndex(root, policy, snapshot).stamp !== snapshot.stamp
    );
  } catch {
    return true;
  }
}
function read(ctx: IndexContext, tx: Tx, known?: Snapshot): KnowledgeView {
  const state = indexState(ctx);
  const snap = state.snapshot;
  const stale = !!snap && snap.stamp !== known?.stamp && isStale(ctx, snap);
  const runtimes = snap?.structure && !stale ? inspectRuntimes() : undefined;
  return tx(() => {
    const current = indexState(ctx);
    const invalid =
      stale ||
      state.revision !== current.revision ||
      (!!snap && snap.scope !== scope(ctx).scopeKey);
    return {
      revision: current.revision,
      updatedAt: snap?.updatedAt,
      commit: snap?.commit,
      stale: invalid,
      truncated: !!snap?.truncated,
      reused: snap?.reused ?? 0,
      scanned: snap?.scanned ?? 0,
      files: snap && !invalid ? publicFiles(snap) : [],
      ...(snap?.structure && !invalid && { structure: snap.structure, runtimes }),
      ...memoryView(ctx, current.snapshot, invalid),
    };
  }, true);
}
function mutateNote(
  ctx: IndexContext,
  b: Record<string, unknown>,
  snapshot: Snapshot | undefined,
  now: string,
) {
  const { db, projectId } = ctx;
  const id = b.id === undefined ? randomUUID() : identifier(b.id);
  const rows = notes(ctx, snapshot);
  const prior = rows.find((n) => n.id === id);
  if (b.id !== undefined && !prior) reject('이 프로젝트의 기억을 찾지 못했습니다.', 404);
  const erase = db.prepare('DELETE FROM project_memory WHERE id=? AND projectId=?');
  if (b.op === 'delete') {
    if (!prior) reject('삭제할 기억을 지정하세요.');
    erase.run(id, projectId);
    recordChange(ctx, id, 'deleted', now);
    return !!prior?.shareAI;
  }
  let receipt: { runId: string; proof: string } | undefined;
  if (b.proposalStamp !== undefined || b.op === 'dismiss') {
    const candidate = proposals(ctx, snapshot, rows).find(
      (v) => v.postId === b.sourcePostId && v.stamp === b.proposalStamp,
    );
    if (!candidate) return reject('제안의 출처나 근거가 변경되었습니다. 다시 확인하세요.', 409);
    if (
      b.op !== 'dismiss' &&
      (prior ||
        b.mergeId !== undefined ||
        b.postId !== undefined ||
        b.shareAgent ||
        candidate.domainId !== b.domainId)
    )
      reject('제안은 해당 업무의 도메인 안에서 별도로 검토해야 합니다.');
    const proposal = db
      .prepare(
        'DELETE FROM memory_proposals WHERE runId=(SELECT id FROM runs WHERE postId=? ORDER BY round DESC LIMIT 1) RETURNING runId',
      )
      .get(candidate.postId);
    if (!proposal || !snapshot) return conflict();
    receipt = { runId: String(proposal.runId), proof: snapshot.stamp };
    if (b.op === 'dismiss') {
      recordChange(ctx, id, 'dismissed', now);
      return false;
    }
  }
  if (
    typeof b.shareAI !== 'boolean' ||
    typeof b.shareAgent !== 'boolean' ||
    (b.renew !== undefined && typeof b.renew !== 'boolean')
  )
    reject('기억 공유 범위와 재확인을 확인하세요.');
  if (
    prior &&
    !b.shareAI &&
    !b.shareAgent &&
    !b.renew &&
    b.mergeId === undefined &&
    unchanged(b, prior)
  ) {
    db.prepare('UPDATE project_memory SET shareAI=0,shareAgent=0 WHERE projectId=? AND id=?').run(
      projectId,
      id,
    );
    recordChange(ctx, id, 'hidden', now);
    return prior.shareAI;
  }
  if (prior?.sourcePostId && prior.domainId && prior.domainId !== b.domainId)
    reject('근거 업무의 도메인을 변경할 수 없습니다.');
  if (prior?.sourcePostId) {
    const proof = db.prepare('SELECT proof,runId FROM memory_receipts WHERE memoryId=?').get(id);
    if (
      proof &&
      (proof.proof !== snapshot?.stamp ||
        proof.runId !==
          db
            .prepare('SELECT id FROM runs WHERE postId=? ORDER BY round DESC LIMIT 1')
            .get(prior.sourcePostId)?.id)
    )
      reject('제안의 근거가 바뀌었습니다. 새 검토를 받거나 공유를 해제하세요.', 409);
  }
  if (prior?.expired && !b.renew) reject('오래된 기억입니다. 내용을 재확인해 주세요.', 409);
  if (prior?.sourcePostId && prior.sourcePostId !== b.sourcePostId)
    reject('근거 업무를 변경할 수 없습니다.');
  if (!safeNote(b.text))
    reject('개인정보·인증정보·코드·경로를 제외한 짧은 요약을 420자 이내로 입력하세요.');
  const text = String(b.text).trim();
  const domain = b.domainId === undefined ? undefined : identifier(b.domainId);
  const post = b.postId === undefined ? undefined : identifier(b.postId);
  const source = b.sourcePostId === undefined ? undefined : identifier(b.sourcePostId);
  const task = post ? reference(ctx, post) : undefined;
  const evidence = source ? reference(ctx, source, snapshot) : undefined;
  if (
    (post && !task) ||
    (source && !evidence) ||
    (domain &&
      (!db
        .prepare('SELECT 1 FROM domains WHERE projectId=? AND id=? AND archived=0')
        .get(projectId, domain) ||
        (task && domain !== task.domainId)))
  )
    reject('현재 프로젝트의 활성 도메인과 업무를 선택해 주세요.');
  if (b.shareAgent && (domain || post || source))
    reject('외부 AI 공유는 직접 작성한 프로젝트 공통 기억만 가능합니다.');
  if (b.shareAI && source) {
    if (
      prior?.sourcePostId &&
      db
        .prepare('SELECT evidence FROM project_memory WHERE projectId=? AND id=?')
        .get(projectId, id)?.evidence !== evidence?.stamp
    )
      reject('저장된 근거가 변경되거나 초기화되었습니다. 새로 검토해 주세요.', 409);
    const report = sourceReport(ctx, source, snapshot);
    if (!report?.verified)
      reject('검증 및 원본 반영이 끝난 최신 보고의 요약만 AI에 공유할 수 있습니다.');
    if (!report.covered)
      reject('근거 업무에서 참고·변경한 모든 파일을 포함해 소스 구조를 분석해 주세요.', 409);
    if (domain && evidence?.domainId !== domain) reject('근거 업무의 도메인이 다릅니다.');
  }
  if (!prior && rows.length >= 80) reject('프로젝트 기억은 최대 80개입니다.');
  const scope = { domainId: domain, postId: post, sourcePostId: source };
  const merge = b.mergeId === undefined ? undefined : rows.find((n) => n.id === b.mergeId);
  if (b.mergeId !== undefined) {
    if (
      !prior ||
      !merge ||
      !prior.similarIds?.includes(merge.id) ||
      !sameScope(merge, prior) ||
      !sameScope(prior, scope) ||
      merge.stale
    )
      reject('같은 범위의 중복 기억만 병합할 수 있습니다.', 409);
    erase.run(merge!.id, projectId);
    recordChange(ctx, merge!.id, 'deleted', now);
  }
  const { conflictIds } = relations(
    { id, text, ...scope },
    rows.filter((n) => n !== merge),
  );
  if (conflictIds.length && (b.shareAI || b.shareAgent))
    reject('상충하는 기억을 먼저 정리한 뒤 공유하세요.', 409);
  for (const other of conflictIds) {
    db.prepare('UPDATE project_memory SET shareAI=0,shareAgent=0 WHERE projectId=? AND id=?').run(
      projectId,
      other,
    );
    recordChange(ctx, other, 'hidden', now);
  }
  db.prepare(
    "INSERT INTO project_memory(id,projectId,domainId,postId,sourcePostId,text,source,shareAI,shareAgent,evidence,updatedAt) VALUES(?,?,?,?,?,?,'owner',?,?,?,?) ON CONFLICT(id) DO UPDATE SET domainId=excluded.domainId,postId=excluded.postId,sourcePostId=excluded.sourcePostId,text=excluded.text,source='owner',shareAI=excluded.shareAI,shareAgent=excluded.shareAgent,evidence=excluded.evidence,updatedAt=excluded.updatedAt WHERE project_memory.projectId=excluded.projectId",
  ).run(
    id,
    projectId,
    domain ?? null,
    post ?? null,
    source ?? null,
    text,
    +b.shareAI,
    +b.shareAgent,
    evidence?.stamp ?? null,
    now,
  );
  if (receipt && snapshot)
    db.prepare('INSERT INTO memory_receipts VALUES(?,?,?,?)').run(
      id,
      receipt.runId,
      receipt.proof,
      snapshot.commit,
    );
  recordChange(ctx, id, merge ? 'merged' : !prior ? 'added' : b.renew ? 'renewed' : 'changed', now);
  return b.shareAI || !!prior?.shareAI || !!merge?.shareAI || !!conflictIds.length;
}
function unchanged(b: Record<string, unknown>, n: KnowledgeMemory) {
  return (
    b.text === n.text &&
    b.domainId === n.domainId &&
    b.postId === n.postId &&
    b.sourcePostId === n.sourcePostId
  );
}
export function knowledge(db: DatabaseSync, tx: Tx, projectId: string, key: string, raw: unknown) {
  const ctx = { db, projectId };
  const b = fields(raw, [
    'op',
    'id',
    'revision',
    'text',
    'postId',
    'sourcePostId',
    'domainId',
    'shareAI',
    'shareAgent',
    'proposalStamp',
    'renew',
    'mergeId',
  ]);
  const op = b.op;
  const current = scope(ctx);
  if (op === 'read') {
    fields(raw, ['op']);
    return read(ctx, tx);
  }
  if (current.archived) reject('보관한 프로젝트의 지식은 읽기 전용입니다.', 409);
  if (
    !['save', 'delete', 'reset', 'refresh', 'dismiss'].includes(String(op)) ||
    typeof op !== 'string' ||
    !Number.isSafeInteger(b.revision) ||
    !/^[\w-]{8,128}$/.test(key)
  )
    reject('요청과 변경 버전을 확인해 주세요.');
  if (op === 'dismiss') fields(raw, ['op', 'revision', 'sourcePostId', 'proposalStamp']);
  else if (op !== 'save')
    fields(raw, op === 'delete' ? ['op', 'revision', 'id'] : ['op', 'revision']);
  const fingerprint = digest([projectId, b]);
  const replay = () => {
    const r = db.prepare('SELECT fingerprint FROM knowledge_requests WHERE requestId=?').get(key);
    if (r && r.fingerprint !== fingerprint) conflict();
    return !!r;
  };
  if (replay()) return read(ctx, tx);
  const state = indexState(ctx);
  if (state.revision !== b.revision) conflict();
  const next =
    op === 'refresh'
      ? collectIndex(current.root, current.policy, state.snapshot)
      : op === 'reset'
        ? undefined
        : state.snapshot;
  const hiding =
    op === 'save' &&
    b.id &&
    !b.renew &&
    !b.mergeId &&
    b.shareAI === false &&
    b.shareAgent === false &&
    notes(ctx, next).some((n) => n.id === b.id && unchanged(b, n));
  if (op === 'save' && b.sourcePostId && !hiding && isStale(ctx, next))
    reject('소스가 변경되었습니다. 지식을 새로 분석한 후 근거를 확인해 주세요.', 409);
  tx(() => {
    if (replay()) return;
    const now = new Date().toISOString();
    const active = scope(ctx);
    if (
      active.archived ||
      active.scopeKey !== current.scopeKey ||
      indexState(ctx).revision !== state.revision
    )
      conflict();
    if (op === 'reset')
      db.prepare(
        'DELETE FROM memory_proposals WHERE runId IN (SELECT r.id FROM runs r JOIN posts p ON r.postId=p.id WHERE p.projectId=?)',
      ).run(projectId);
    if (op === 'reset')
      db.prepare(
        'UPDATE project_memory SET evidence=NULL,shareAI=0 WHERE projectId=? AND sourcePostId IS NOT NULL',
      ).run(projectId);
    const invalidate =
      op === 'reset' ||
      ((op === 'save' || op === 'delete' || op === 'dismiss') && mutateNote(ctx, b, next, now));
    if (invalidate) db.prepare('UPDATE projects SET version=version+1 WHERE id=?').run(projectId);
    db.prepare(
      'INSERT INTO project_knowledge(projectId,revision,snapshot) VALUES(?,?,?) ON CONFLICT(projectId) DO UPDATE SET revision=excluded.revision,snapshot=excluded.snapshot',
    ).run(projectId, state.revision + 1, next ? JSON.stringify(next) : null);
    db.prepare('INSERT INTO knowledge_requests(requestId,projectId,fingerprint) VALUES(?,?,?)').run(
      key,
      projectId,
      fingerprint,
    );
    db.prepare("INSERT INTO events(projectId,kind,createdAt) VALUES(?,'project.changed',?)").run(
      projectId,
      now,
    );
  });
  return read(ctx, tx, op === 'refresh' ? next : undefined);
}

// Only an owner's explicitly shared note is an AI candidate. No arbitrary report,
// cached symbol or inferred statement can grant source access or launch a task.
export function advisoryMemory(
  db: DatabaseSync,
  projectId: string,
  postId: string,
  task: string,
  paths: string[],
): Advisory[] {
  const ctx = { db, projectId };
  if (
    !paths.length ||
    !db.prepare('SELECT 1 FROM project_memory WHERE projectId=? AND shareAI=1').get(projectId)
  )
    return [];
  const current = scope(ctx);
  if (current.archived || !current.policy.enabled) return [];
  const origin = reference(ctx, postId);
  const shared = (id: string) =>
    db
      .prepare(
        "SELECT 1 FROM domains WHERE projectId=? AND id=? AND archived=0 AND json_extract(settings,'$.share')=1",
      )
      .get(projectId, id);
  if (!origin || !shared(origin.domainId)) return [];
  const terms = keywords(task + ' ' + paths.join(' '));
  const { snapshot } = indexState(ctx);
  const ranked = new Map<string, { advice: Advisory; score: number }>();
  let stale: boolean | undefined;
  for (const note of notes(ctx, snapshot)) {
    if (!note.shareAI || note.stale || note.source !== 'owner' || !safeNote(note.text)) continue;
    if (
      (note.postId && postId !== note.postId) ||
      (note.domainId && origin.domainId !== note.domainId)
    )
      continue;
    if (note.sourcePostId) {
      const source = reference(ctx, note.sourcePostId);
      if (
        !snapshot?.files.length ||
        !source ||
        !shared(source.domainId) ||
        (stale ??= isStale(ctx, snapshot))
      )
        continue;
    }
    const score = [...keywords(note.text)].filter((w) => terms.has(w)).length;
    if (!score && !note.postId) continue;
    const key = note.text.toLowerCase().replace(/\s+/g, '');
    if (!ranked.has(key))
      ranked.set(key, {
        advice: {
          id: note.id,
          text: note.text,
          scope: note.postId ? 'task' : note.domainId ? 'domain' : 'project',
          source: note.source,
        },
        score: score + (note.postId ? 1000 : note.domainId ? 100 : 0),
      });
  }
  return [...ranked.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((e) => e.advice);
}
