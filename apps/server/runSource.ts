import type { DatabaseSync } from 'node:sqlite';
import { normalize } from './sourceDiscovery.ts';
import { digest } from './analysisPolicy.ts';
import type { Snapshot } from './delivery.ts';
import { normalizeSourcePath, readSources } from './inventory-files.ts';
import { activeBoard, fields, reject } from './projects.ts';

// Require an exact file token in this round. In particular, a link to src/a.ts
// must never grant access to a different a.ts in the project root.
function references(db: DatabaseSync, id: string, root: string, path: string) {
  const literal = (value: string) =>
    normalizeSourcePath(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const token = new RegExp(
    '(?:^|[\\s(<\\[{“‘\x60"\'=*~|·])(?:\\./|' +
      literal(root) +
      '/)?' +
      literal(path) +
      '(?=$|[\\s:;,!?\\]\\)}>"\'\x60#”’*~|·]|\\.(?:\\s|$)|[을를에은는의이가와과로])',
    process.platform === 'win32' ? 'iu' : 'u',
  );
  const texts = db.prepare(`
    SELECT instruction text,0 cited FROM runs WHERE id=?
    UNION ALL SELECT body,kind='report' FROM comments WHERE runId=?
    UNION ALL SELECT json_extract(payload,'$.message.text'),0 FROM events WHERE runId=?
    UNION ALL SELECT j.value,1 FROM events e, json_each(e.evidence) j WHERE e.runId=?`);
  let mentioned = false;
  const citations = new Map<number, Set<string>>();
  const prefix = path + ':';
  for (const { text, cited } of texts.iterate(id, id, id, id)) {
    if (typeof text !== 'string') continue;
    const value = normalizeSourcePath(text);
    if (!token.test(value)) continue;
    mentioned = true;
    // A user comment can link to a file, but never supply a relocation hint.
    if (cited) {
      for (const row of value.split(/\r?\n/)) {
        if (!row.startsWith(prefix)) continue;
        const match = /^([1-9]\d{0,6}) · ([0-9a-f]{10})$/.exec(row.slice(prefix.length));
        if (!match) continue;
        const line = Number(match[1]);
        const hashes = citations.get(line) ?? new Set<string>();
        hashes.add(match[2]);
        citations.set(line, hashes);
      }
    }
  }
  return { mentioned, citations };
}

// Explicit local preview only. The server supplies the registered root. No file
// body is persisted in chat or submitted to an AI worker by this request.
export function runSource(db: DatabaseSync, id: string, raw: unknown) {
  const { path: input, line } = fields(raw, ['path', 'line']);
  if (
    typeof input !== 'string' ||
    !input ||
    input.length > 512 ||
    (line !== undefined && (typeof line !== 'number' || !Number.isSafeInteger(line) || line < 1))
  )
    reject('파일 경로와 줄 번호를 확인해 주세요.');
  const path = normalizeSourcePath(input);
  if (path.includes(':') || path.split('/').some((part) => !part || part.startsWith('.')))
    reject('프로젝트 안의 상대 경로만 열 수 있습니다.');
  const run = db
    .prepare(
      `
    SELECT p.projectId,p.boardId,json_extract(r.plan,'$.delivery') delivery
    FROM runs r JOIN posts p ON p.id=r.postId WHERE r.id=?`,
    )
    .get(id);
  if (!run) reject('해당 업무를 찾지 못했습니다.', 404);
  const board = activeBoard(db, String(run.projectId), String(run.boardId));
  const root: string | null = board.folder ? JSON.parse(String(board.folder)).path : null;
  const delivery: Snapshot | null = run.delivery ? JSON.parse(String(run.delivery)) : null;
  if (!root || (delivery && delivery.root !== root))
    reject('연결된 프로젝트 폴더를 확인해 주세요.', 409);
  // The old path may have been reused for an unrelated file. A citation,
  // instruction or comment from this round never grants access to that file.
  if (
    delivery?.appliedAt &&
    delivery.removed?.some((p) => normalize(normalizeSourcePath(p)) === normalize(path))
  )
    reject('이 회차에서 삭제·이동된 파일입니다. 검토한 코드 변경에서 확인하세요.', 404);
  const changed =
    delivery &&
    [...delivery.paths, ...(delivery.added ?? [])].some(
      (file) => normalizeSourcePath(file) === path,
    );
  const { mentioned, citations } = references(db, id, root, path);
  if (!changed && !mentioned) reject('이 회차에서 참조한 파일만 열 수 있습니다.', 404);
  const [file] = readSources(root, [path]);
  if (line === undefined && !citations.size) return file;
  const lines = file.text.split(/\r?\n/);
  const lineHash =
    line !== undefined && line <= lines.length ? digest(lines[line - 1]).slice(0, 10) : undefined;
  // Resolve every cited line against one snapshot. An exact match at its original
  // position is valid even when the same code appears elsewhere in this file.
  const selected = new Set(line === undefined ? undefined : citations.get(line));
  if (lineHash) selected.delete(lineHash);
  if (line !== undefined) citations.delete(line);
  const pending = new Set(selected);
  const related = new Set<number>();
  for (const [original, hashes] of citations) {
    if (original <= lines.length && hashes.has(digest(lines[original - 1]).slice(0, 10))) {
      related.add(original);
      citations.delete(original);
    } else for (const hash of hashes) pending.add(hash);
  }
  const matches = new Map<string, number>();
  if (pending.size) {
    lines.forEach((text, i) => {
      // Use the same minimum quote length and exact digest as the citation policy.
      if (text.trim().length < 4) return;
      const hash = digest(text).slice(0, 10);
      if (pending.has(hash)) matches.set(hash, matches.has(hash) ? 0 : i + 1);
    });
  }
  const unique = [...matches].filter(([hash, position]) => position > 0 && selected.has(hash));
  let unresolved = 0;
  for (const hashes of citations.values()) {
    const current = [...hashes].map((hash) => matches.get(hash)).find(Boolean);
    if (current) related.add(current);
    else unresolved++;
  }
  return {
    ...file,
    ...(lineHash && { lineHash }),
    ...(unique.length && { locations: Object.fromEntries(unique) }),
    ...(related.size && { relatedLines: [...related].sort((a, b) => a - b) }),
    ...(unresolved && { unresolved }),
  };
}
