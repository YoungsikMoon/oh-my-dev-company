import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { KnowledgeMemory, KnowledgeView } from '../../packages/contracts/knowledge.ts';
import { digest } from './analysisPolicy.ts';
import { aiSettings, projectInfo } from './aiSettings.ts';
import { excerpt } from './directorModel.ts';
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
import { sensitive } from './inventory-files.ts';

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
function safeNote(value: unknown) {
  if (typeof value !== 'string' || value.length > 420) return false;
  const text = value.trim();
  return (
    !!text &&
    !sensitive(text) &&
    !/[\\\/]/.test(text.replace(/\b(?:UI\/UX|CI\/CD|I\/O)\b/gi, '')) &&
    !/[\p{L}\p{N}_.-]+\.(?:[cm]?[jt]sx?|py|java|rs|go|cs|sql|json|ya?ml|env|pem|toml|md|css|html|php|vue|rb|kt|cpp|log|txt)\b/iu.test(
      text,
    ) &&
    excerpt(text, 420) === text &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]|[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:\+?82[- ]?|0)1\d[- ]?\d{3,4}[- ]?\d{4}|\b\d{6}-?[1-4]\d{6}\b|(?:password|secret|access[_ -]?key|api[_ -]?key|token|authorization|비밀번호|인증키|비밀키|토큰)\s*[:=]|(?:https?|file):\/\/|(?:^|\s)(?:\/|[a-z]:\\)|(?:const|import|export|function|class)\s+[\w$].*(?:[={]|from\s+['"])/im.test(
      text,
    )
  );
}
// Only include file names still visible under the current, revalidated source policy.
function history({ db, projectId }: IndexContext, snapshot?: Snapshot) {
  const allow = new Set(snapshot?.files.map((f) => f.path));
  const paths =
    db.prepare(`SELECT item.value path FROM events e, json_each(e.payload,'$.execution.readFiles') item
    WHERE e.runId=? AND e.kind='attempt.finished' AND item.type='text'
    UNION SELECT item.value path FROM events e,json_each(e.payload,'$.execution.changedFiles') item
    WHERE e.runId=? AND e.kind='attempt.finished' AND item.type='text' ORDER BY path LIMIT 257`);
  return db
    .prepare(
      `SELECT p.id postId,p.title,p.updatedAt,b.domainId,r.id runId,r.mode,r.closedAt,r.status,
    json_type(r.settings,'$.live')='object' live,
    CASE WHEN json_valid(r.plan) THEN json_extract(r.plan,'$.delivery.appliedAt') END applied,
    (SELECT state.value FROM events e,json_each(e.payload,'$.changes') state
     WHERE e.runId=r.id AND e.kind='attempt.finished' AND state.key IN (
       SELECT json_extract(n.value,'$.id') FROM events a,json_each(a.payload,'$.add') n
       WHERE a.runId=r.id AND json_extract(n.value,'$.role')='qa') ORDER BY e.seq DESC LIMIT 1) qa
    FROM posts p JOIN boards b ON p.boardId=b.id AND b.projectId=p.projectId
    JOIN domains d ON b.domainId=d.id AND d.projectId=p.projectId
    JOIN runs r ON r.id=(SELECT id FROM runs WHERE postId=p.id ORDER BY round DESC LIMIT 1)
    WHERE p.projectId=? AND b.active=1 AND b.archived=0 AND d.archived=0
    ORDER BY p.updatedAt DESC,p.number DESC LIMIT 40`,
    )
    .all(projectId)
    .map((row) => {
      const evidenceFiles =
        allow.size && row.live ? paths.all(row.runId, row.runId).map((f) => String(f.path)) : [];
      return {
        postId: String(row.postId),
        title: String(row.title),
        updatedAt: String(row.updatedAt),
        domainId: String(row.domainId),
        verified: !!(
          row.live &&
          row.status === 'succeeded' &&
          row.closedAt &&
          row.qa === 'passed' &&
          (row.mode !== 'development' || row.applied)
        ),
        covered: evidenceFiles.length > 0 && evidenceFiles.every((p) => allow.has(p)),
        ...(evidenceFiles.length
          ? { files: evidenceFiles.filter((p) => allow.has(p)).slice(0, 12) }
          : {}),
      };
    });
}
function reference(ctx: IndexContext, id: string, snapshot?: Snapshot) {
  const row = ctx.db
    .prepare(
      'SELECT p.id,p.version,p.updatedAt,b.domainId,r.id runId,r.status,r.closedAt FROM posts p JOIN boards b ON b.id=p.boardId AND b.projectId=p.projectId JOIN domains d ON d.id=b.domainId AND d.projectId=b.projectId JOIN runs r ON r.postId=p.id WHERE p.projectId=? AND p.id=? AND d.archived=0 AND b.archived=0 AND b.active=1 ORDER BY r.round DESC LIMIT 1',
    )
    .get(ctx.projectId, id);
  if (!row) return;
  return { domainId: String(row.domainId), stamp: digest([row, snapshot?.stamp]) };
}
function notes(ctx: IndexContext, snapshot?: Snapshot, stale = false): KnowledgeMemory[] {
  return ctx.db
    .prepare('SELECT * FROM project_memory WHERE projectId=? ORDER BY updatedAt DESC,id LIMIT 80')
    .all(ctx.projectId)
    .map((row) => {
      const sourcePostId = row.sourcePostId ? String(row.sourcePostId) : undefined;
      return {
        id: String(row.id),
        text: String(row.text),
        source: row.source as KnowledgeMemory['source'],
        updatedAt: String(row.updatedAt),
        ...((row.domainId && { domainId: String(row.domainId) }) || {}),
        ...((row.postId && { postId: String(row.postId) }) || {}),
        ...(sourcePostId && { sourcePostId }),
        shareAI: !!row.shareAI,
        shareAgent: !!row.shareAgent,
        stale:
          !!sourcePostId &&
          (stale ||
            !row.evidence ||
            row.evidence !== reference(ctx, sourcePostId, snapshot)?.stamp),
      };
    });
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
      memories: notes(ctx, current.snapshot, invalid),
      history: history(ctx, invalid ? undefined : snap),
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
  const id = b.id !== undefined ? identifier(b.id) : randomUUID();
  const prior = db
    .prepare('SELECT shareAI FROM project_memory WHERE projectId=? AND id=?')
    .get(projectId, id);
  if (b.id !== undefined && !prior) reject('이 프로젝트의 기억을 찾지 못했습니다.', 404);
  if (b.op === 'delete') {
    db.prepare('DELETE FROM project_memory WHERE id=? AND projectId=?').run(id, projectId);
    return !!prior?.shareAI;
  }
  if (!safeNote(b.text))
    reject('개인정보·인증정보·코드·경로를 제외한 짧은 요약을 420자 이내로 입력하세요.');
  const domain = b.domainId === undefined ? null : identifier(b.domainId);
  const post = b.postId === undefined ? null : identifier(b.postId);
  const source = b.sourcePostId === undefined ? null : identifier(b.sourcePostId);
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
  if (
    typeof b.shareAI !== 'boolean' ||
    typeof b.shareAgent !== 'boolean' ||
    (b.shareAgent && (domain || post || source))
  )
    reject('외부 AI 공유는 직접 작성한 프로젝트 공통 기억만 가능합니다.');
  if (b.shareAI && source) {
    const report = history(ctx, snapshot).find((p) => p.postId === source);
    if (!report?.verified)
      reject('검증 및 원본 반영이 끝난 최신 보고의 요약만 AI에 공유할 수 있습니다.');
    if (!report.covered)
      reject('근거 업무에서 참고·변경한 모든 파일을 포함해 소스 구조를 분석해 주세요.', 409);
  }
  if (
    !prior &&
    db.prepare('SELECT 1 FROM project_memory WHERE projectId=? LIMIT 1 OFFSET 79').get(projectId)
  )
    reject('프로젝트 기억은 최대 80개입니다.');
  db.prepare(
    "INSERT INTO project_memory(id,projectId,domainId,postId,sourcePostId,text,source,shareAI,shareAgent,evidence,updatedAt) VALUES(?,?,?,?,?,?,'owner',?,?,?,?) ON CONFLICT(id) DO UPDATE SET domainId=excluded.domainId,postId=excluded.postId,sourcePostId=excluded.sourcePostId,text=excluded.text,source='owner',shareAI=excluded.shareAI,shareAgent=excluded.shareAgent,evidence=excluded.evidence,updatedAt=excluded.updatedAt WHERE project_memory.projectId=excluded.projectId",
  ).run(
    id,
    projectId,
    domain,
    post,
    source,
    String(b.text).trim(),
    +b.shareAI,
    +b.shareAgent,
    evidence?.stamp ?? null,
    now,
  );
  return b.shareAI || !!prior?.shareAI;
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
  ]);
  const op = b.op;
  const current = scope(ctx);
  if (op === 'read') {
    fields(raw, ['op']);
    return read(ctx, tx);
  }
  if (current.archived) reject('보관한 프로젝트의 지식은 읽기 전용입니다.', 409);
  if (
    !['save', 'delete', 'reset', 'refresh'].includes(String(op)) ||
    typeof op !== 'string' ||
    !Number.isSafeInteger(b.revision) ||
    !/^[\w-]{8,128}$/.test(key)
  )
    reject('요청과 변경 버전을 확인해 주세요.');
  if (op !== 'save') fields(raw, op === 'delete' ? ['op', 'revision', 'id'] : ['op', 'revision']);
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
  if (op === 'save' && b.sourcePostId && isStale(ctx, next))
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
        'UPDATE project_memory SET evidence=NULL,shareAI=0 WHERE projectId=? AND sourcePostId IS NOT NULL',
      ).run(projectId);
    const invalidate =
      op === 'reset' || ((op === 'save' || op === 'delete') && mutateNote(ctx, b, next, now));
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
