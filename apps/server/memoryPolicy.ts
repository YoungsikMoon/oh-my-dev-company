import type { KnowledgeMemory, MemoryAction } from '../../packages/contracts/knowledge.ts';
import type { IndexContext, Snapshot } from './knowledgeIndex.ts';
import { sensitive } from './inventory-files.ts';
import { excerpt } from './directorModel.ts';

export function safeNote(value: unknown) {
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

export function expired(stamp: string, now = Date.now()) {
  const date = new Date(stamp);
  const age = now - date.getTime();
  return !(age >= 0 && age <= 90 * 86400000 && date.toISOString() === stamp);
}

type Scope = Pick<KnowledgeMemory, 'domainId' | 'postId' | 'sourcePostId'>;
export function sameScope(a: Scope, b: Scope) {
  return a.domainId === b.domainId && a.postId === b.postId && a.sourcePostId === b.sourcePostId;
}

// Detect only a small set of opposite directives on the same subject.
// A warning is not authority to choose between rules.
function signature(text: string) {
  const plain = text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  const terms = [
    ['제외', '포함'],
    ['허용', '금지'],
    ['활성화', '비활성화'],
    ['필수', '선택'],
    ['include', 'exclude'],
    ['allow', 'deny'],
  ];
  const keys: string[] = [];
  for (const [a, b] of terms) {
    const regex = new RegExp([a, b].sort((x, y) => y.length - x.length).join('|'), 'g');
    const subject = plain.replace(regex, '_');
    const hits = plain.match(regex);
    if (hits?.length === 1 && subject.length > 4) keys.push(subject + '/' + a + '/' + hits[0]);
  }
  return { plain, keys };
}

export function relations(
  note: Pick<KnowledgeMemory, 'text' | 'domainId' | 'postId'> & { id?: string },
  others: KnowledgeMemory[],
) {
  const a = signature(note.text);
  const conflictIds: string[] = [],
    similarIds: string[] = [];
  for (const m of others) {
    if (m.id === note.id || m.domainId !== note.domainId || m.postId !== note.postId) continue;
    const b = signature(m.text);
    if (
      a.keys.some((k) =>
        b.keys.some(
          (l) => l !== k && l.slice(0, l.lastIndexOf('/')) === k.slice(0, k.lastIndexOf('/')),
        ),
      )
    )
      conflictIds.push(m.id);
    else if (a.plain && a.plain === b.plain) similarIds.push(m.id);
  }
  return { conflictIds, similarIds };
}
export function assessNotes(rows: KnowledgeMemory[]) {
  return rows.map((m) => {
    const related = relations(m, rows);
    const old = expired(m.updatedAt);
    return {
      ...m,
      ...related,
      expired: old,
      stale: m.stale || old || related.conflictIds.length > 0,
    };
  });
}

export function recordChange(
  { db, projectId }: IndexContext,
  id: string,
  action: MemoryAction,
  at: string,
) {
  db.prepare('INSERT INTO memory_changes(projectId,memoryId,action,at) VALUES(?,?,?,?)').run(
    projectId,
    id,
    action,
    at,
  );
}
export function changes({ db, projectId }: IndexContext) {
  return db
    .prepare(
      'SELECT memoryId AS id,action,at FROM memory_changes WHERE projectId=? ORDER BY seq DESC LIMIT 80',
    )
    .all(projectId)
    .map((row) => ({ id: String(row.id), action: row.action as MemoryAction, at: String(row.at) }));
}

export function boundFiles(encoded: unknown, snapshot: Snapshot) {
  try {
    const files: unknown = JSON.parse(String(encoded));
    if (!Array.isArray(files) || files.length < 1 || files.length > 256) return;
    const verified: string[] = [];
    for (const pair of files) {
      if (
        !Array.isArray(pair) ||
        pair.length !== 2 ||
        !snapshot.files.some((f) => f.path === pair[0] && f.hash === pair[1])
      )
        return;
      verified.push(String(pair[0]));
    }
    return verified;
  } catch {
    return;
  }
}
