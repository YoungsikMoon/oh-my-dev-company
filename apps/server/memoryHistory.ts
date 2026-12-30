import type { KnowledgeMemory, MemorySuggestion } from '../../packages/contracts/knowledge.ts';
import type { IndexContext, Snapshot } from './knowledgeIndex.ts';
import { digest } from './analysisPolicy.ts';
import { assessNotes, boundFiles, relations, changes, safeNote, expired } from './memoryPolicy.ts';
// Only include file names still visible under the current, revalidated source policy.
function reports({ db, projectId }: IndexContext, snapshot?: Snapshot, postIds?: string[]) {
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
    ${postIds ? 'AND p.id IN (SELECT value FROM json_each(?))' : 'ORDER BY p.updatedAt DESC,p.number DESC LIMIT 40'}`,
    )
    .all(projectId, ...(postIds ? [JSON.stringify(postIds)] : []))
    .map((row) => {
      const evidenceFiles =
        allow.size && row.live ? paths.all(row.runId, row.runId).map((f) => String(f.path)) : [];
      return {
        postId: String(row.postId),
        title: String(row.title),
        updatedAt: String(row.updatedAt),
        domainId: String(row.domainId),
        verifiedAt: row.closedAt ? String(row.closedAt) : undefined,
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
export function sourceReport(ctx: IndexContext, id: string, snapshot?: Snapshot) {
  return reports(ctx, snapshot, [id])[0];
}
export function reference(ctx: IndexContext, id: string, snapshot?: Snapshot) {
  const row = ctx.db
    .prepare(
      'SELECT p.id,p.version,p.updatedAt,b.domainId,r.id runId,r.status,r.closedAt FROM posts p JOIN boards b ON b.id=p.boardId AND b.projectId=p.projectId JOIN domains d ON d.id=b.domainId AND d.projectId=b.projectId JOIN runs r ON r.postId=p.id WHERE p.projectId=? AND p.id=? AND d.archived=0 AND b.archived=0 AND b.active=1 ORDER BY r.round DESC LIMIT 1',
    )
    .get(ctx.projectId, id);
  if (!row) return;
  return { domainId: String(row.domainId), stamp: digest([row, snapshot?.stamp]) };
}
function storedNotes(ctx: IndexContext, snapshot?: Snapshot, stale = false): KnowledgeMemory[] {
  return ctx.db
    .prepare(
      `SELECT m.*,(SELECT at FROM memory_changes h WHERE h.projectId=m.projectId AND h.memoryId=m.id AND h.action='added' ORDER BY seq LIMIT 1) createdAt FROM project_memory m WHERE projectId=? ORDER BY updatedAt DESC,id LIMIT 80`,
    )
    .all(ctx.projectId)
    .map((row) => {
      const sourcePostId = row.sourcePostId ? String(row.sourcePostId) : undefined;
      return {
        id: String(row.id),
        ...(row.createdAt && { createdAt: String(row.createdAt) }),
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
export function notes(ctx: IndexContext, snapshot?: Snapshot) {
  return assessNotes(storedNotes(ctx, snapshot));
}

export function proposals(
  ctx: IndexContext,
  snap: Snapshot | undefined,
  rows: KnowledgeMemory[],
  recent = reports(ctx, snap),
) {
  const items: MemorySuggestion[] = [];
  if (!snap) return items;
  const find = ctx.db
    .prepare(`SELECT m.text, m.files, r.id, m.seq, m.domainId FROM memory_proposals m JOIN runs r ON r.id=m.runId
 WHERE r.postId=? AND r.id=(SELECT id FROM runs WHERE postId=r.postId ORDER BY round DESC LIMIT 1)
 AND m.seq=(SELECT e.seq FROM events e, json_each(e.payload,'$.changes') state
 WHERE e.runId=r.id AND e.kind='attempt.finished' AND state.key IN
 (SELECT json_extract(n.value,'$.id') FROM events a,json_each(a.payload,'$.add') n
 WHERE a.runId=r.id AND json_extract(n.value,'$.role')='qa')
 ORDER BY e.seq DESC LIMIT 1)`);
  for (const report of recent) {
    const { postId, title, domainId, verifiedAt } = report;
    if (!report.verified || !report.covered || !verifiedAt || expired(verifiedAt)) continue;
    const row = find.get(postId);
    if (!row || row.domainId !== domainId || !safeNote(row.text)) continue;
    const files = boundFiles(row.files, snap);
    if (!files?.length) continue;
    const text = String(row.text);
    const stamp = digest([ctx.projectId, reference(ctx, postId, snap)?.stamp, row]);
    items.push({
      postId,
      title,
      domainId,
      verifiedAt,
      files: files.slice(0, 12),
      text,
      stamp,
      commit: snap.commit,
      ...relations({ text, domainId }, rows),
    });
  }
  return items;
}

export function memoryView(ctx: IndexContext, snap: Snapshot | undefined, invalid: boolean) {
  const current = invalid ? undefined : snap;
  const recent = reports(ctx, current);
  const rows = storedNotes(ctx, snap, invalid);
  // The recent list limits discovery, not the validity of already saved evidence.
  const byPost = new Map(recent.map((r) => [r.postId, r]));
  const missing = new Set<string>();
  for (const { sourcePostId, stale } of rows)
    if (!stale && sourcePostId && !byPost.has(sourcePostId)) missing.add(sourcePostId);
  if (current && missing.size)
    for (const r of reports(ctx, current, [...missing])) byPost.set(r.postId, r);
  // Check evidence separately from memory expiry so an owner can review it before renewal.
  const memories = assessNotes(
    rows.map((note) => {
      if (!note.sourcePostId) return note;
      const report = !note.stale && byPost.get(note.sourcePostId);
      return current && report && report.verified && report.covered
        ? {
            ...note,
            sourceVerified: true,
            files: report.files,
            commit: current.commit,
            verifiedAt: report.verifiedAt,
          }
        : { ...note, sourceVerified: false };
    }),
  );
  return {
    memories,
    history: recent,
    suggestions: proposals(ctx, current, memories, recent),
    changes: changes(ctx),
  };
}
