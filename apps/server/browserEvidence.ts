import { createHash, randomUUID } from 'node:crypto';
import { renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  browserModes,
  type BrowserAttempt,
  type BrowserEvidence,
  type BrowserFrame,
  type BrowserSummary,
} from '../../packages/contracts/browser.ts';
import { aiSettings, projectInfo } from './aiSettings.ts';
import { digest } from './analysisPolicy.ts';
import { isBrowserIssue } from './browserIssues.ts';
import { workspacePath, type Snapshot } from './delivery.ts';
import { checkedPath, localRoot, normalizeSourcePath, textFile } from './inventory-files.ts';
import { activeBoard, reject } from './projects.ts';
import { discoveryAllowed, permittedAddition } from './sourceDiscovery.ts';

const file = '.git/omdc-browser.json';
const limit = 2 * 1024 * 1024;
const sha = /^[0-9a-f]{64}$/;
const oid = /^[0-9a-f]{40}$/;
type Owner = Pick<Snapshot, 'root' | 'branch' | 'paths'>;
type RecordFile = Omit<Owner, 'root'> & { runId: string; attempts: BrowserAttempt[] };

function invalid(): never {
  return reject('브라우저 검사 기록과 작업본의 출처를 확인할 수 없습니다.', 409);
}
function guarded<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof Error && 'statusCode' in e && [403, 404, 409].includes(Number(e.statusCode)))
      throw e;
    return invalid();
  }
}

// Only a bounded base64 JPEG is ever rendered, never a URL or data URI from
// the project. Reject oversize canvas dimensions independently of file size.
function jpeg(image: string) {
  if (typeof image !== 'string' || image.length > 120 * 1024 || !image.startsWith('/9j/'))
    return false;
  const bytes = Buffer.from(image, 'base64');
  if (bytes.toString('base64') !== image || bytes.at(-2) !== 255 || bytes.at(-1) !== 217)
    return false;
  let i = 2;
  while (i + 4 < bytes.length && bytes[i] === 255) {
    const kind = bytes[i + 1],
      size = bytes.readUInt16BE(i + 2);
    if (size < 2 || i + size + 2 >= bytes.length) return false;
    if (kind === 0xc0 || kind === 0xc1 || kind === 0xc2) {
      if (size < 8) return false;
      const h = bytes.readUInt16BE(i + 5),
        w = bytes.readUInt16BE(i + 7);
      return w > 0 && h > 0 && w <= 1920 && h <= 1280;
    }
    if (kind === 0xda) return false;
    i += size + 2;
  }
  return false;
}

function frames(input: BrowserFrame[]) {
  if (!Array.isArray(input) || input.length !== browserModes.length) invalid();
  return browserModes.map((mode) => {
    const f = input.find((x) => x.mode === mode);
    if (
      !f ||
      typeof f.ok !== 'boolean' ||
      !Number.isSafeInteger(f.steps) ||
      f.steps < 0 ||
      f.steps > 24 ||
      !(jpeg(f.image) || (!f.ok && f.image === '')) ||
      (f.issue !== undefined && (f.ok || !isBrowserIssue(f.issue))) ||
      (f.visual !== undefined && (typeof f.visual !== 'string' || !sha.test(f.visual)))
    )
      invalid();
    const visual = f.image
      ? createHash('sha256').update(Buffer.from(f.image, 'base64')).digest('hex')
      : undefined;
    if (f.visual !== undefined && f.visual !== visual) invalid();
    return { mode, image: f.image, ok: f.ok, steps: f.steps, issue: f.issue, visual };
  });
}

function selection(items: string[]) {
  if (
    !Array.isArray(items) ||
    !items.length ||
    items.length > 32 ||
    new Set(items).size !== items.length ||
    items.some(
      (p) =>
        typeof p !== 'string' ||
        p.length > 512 ||
        normalizeSourcePath(p)
          .split('/')
          .some((s) => !s || s.startsWith('.')),
    )
  )
    invalid();
  return items;
}

function verify(dir: string, record: RecordFile, root: string, runId: string): RecordFile {
  const { branch, paths, attempts } = record;
  if (
    record.runId !== runId ||
    basename(dir) !== 'development-' + runId ||
    !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(runId) ||
    typeof branch !== 'string' ||
    !branch ||
    !Array.isArray(attempts) ||
    !attempts.length ||
    attempts.length > 2
  )
    invalid();
  const { base, scenarioHash } = attempts[0];
  if (
    typeof base !== 'string' ||
    typeof scenarioHash !== 'string' ||
    !oid.test(base) ||
    !sha.test(scenarioHash) ||
    checkedPath(dir, '.git/commondir') ||
    textFile(dir, '.git/shallow', 41) !== base + '\n' ||
    textFile(dir, '.git/office-source', 64) !==
      digest([localRoot(root), base, branch, selection(paths)])
  )
    invalid();
  const checked = attempts.map((attempt) => {
    const { tree, ok, sources } = attempt;
    if (
      attempt.base !== base ||
      attempt.scenarioHash !== scenarioHash ||
      typeof tree !== 'string' ||
      !oid.test(tree) ||
      typeof ok !== 'boolean'
    )
      invalid();
    const baseline = frames(attempt.baseline),
      candidate = frames(attempt.candidate);
    if (ok !== candidate.every((f) => f.ok)) invalid();
    return { base, scenarioHash, tree, sources: selection(sources), ok, baseline, candidate };
  });
  return { runId, branch, paths, attempts: checked };
}

// Per-run, local-only evidence. Never place images or page content in the
// event stream, task history, delivery manifest or Codex input.
export function saveBrowserEvidence(
  directory: string,
  history: BrowserAttempt[],
  owner: Owner,
): void {
  guarded(() => {
    const dir = localRoot(directory);
    const runId = basename(dir).slice('development-'.length);
    const attempts = history.length > 2 ? [history[0], history.at(-1)!] : history;
    const record = verify(
      dir,
      { runId, paths: owner.paths, branch: owner.branch, attempts },
      owner.root,
      runId,
    );
    const encoded = JSON.stringify(record);
    if (Buffer.byteLength(encoded) > limit) invalid();
    const tmp = '.git/omdc-browser-' + randomUUID() + '.tmp';
    const parent = checkedPath(dir, '.git', true);
    if (!parent || checkedPath(dir, tmp)) invalid();
    checkedPath(dir, file);
    writeFileSync(join(dir, tmp), encoded, { flag: 'wx', mode: 0o600, flush: true });
    try {
      if (checkedPath(dir, '.git', true) !== parent || !checkedPath(dir, tmp)) invalid();
      checkedPath(dir, file);
      renameSync(join(dir, tmp), join(dir, file));
    } catch (e) {
      if (checkedPath(dir, '.git', true) === parent && checkedPath(dir, tmp))
        unlinkSync(join(dir, tmp));
      throw e;
    }
  });
}

export function browserEvidence(
  db: DatabaseSync,
  id: string,
  summary = false,
): BrowserEvidence | BrowserSummary {
  return guarded(() => {
    const row = db
      .prepare(
        "SELECT p.projectId,p.boardId,r.postId,r.round,json_extract(r.plan,'$.delivery') delivery FROM runs r JOIN posts p ON p.id=r.postId WHERE r.id=? AND r.mode='development' AND json_type(r.settings,'$.live')='object' AND r.status IN ('succeeded','failed','cancelled') AND r.closedAt IS NOT NULL",
      )
      .get(id);
    if (!row) reject('이 회차에 브라우저 검사 기록이 없습니다.', 404);
    const projectId = String(row.projectId);
    activeBoard(db, projectId, String(row.boardId));
    const project = aiSettings(db, projectId, false).project;
    const root = projectInfo(db, projectId).path;
    const info = { projectId, postId: String(row.postId), round: Number(row.round), runId: id };
    if (!root || !project.enabled || project.browserChecks !== true) {
      if (summary) return { ...info, available: false };
      reject('프로젝트의 브라우저 QA 허용 여부를 확인하세요.', 403);
    }
    const dir = workspacePath(db, id);
    const path = localRoot(dir);
    const data = textFile(path, file, limit);
    if (!data) {
      if (summary) return { ...info, available: false };
      reject('저장된 브라우저 검사 기록이 없습니다.', 404);
    }
    const record = verify(path, JSON.parse(data), root, id);
    const delivery: Snapshot | null = row.delivery ? JSON.parse(String(row.delivery)) : null;
    const latest = record.attempts.at(-1)!;
    if (
      delivery &&
      (delivery.root !== root ||
        delivery.branch !== record.branch ||
        delivery.base !== latest.base ||
        delivery.tree !== latest.tree ||
        digest(delivery.paths) !== digest(record.paths))
    )
      invalid();
    const selected = record.paths.map(normalizeSourcePath);
    const folders = project.discoveryFolders ?? [];
    const revoked = () => reject('검사한 파일의 허용 범위가 변경됐습니다.', 403);
    for (const p of selected)
      if (!project.sources.includes(p) && !discoveryAllowed(p, folders)) revoked();
    for (const attempt of record.attempts)
      for (const p of attempt.sources) {
        if (
          !selected.includes(p) &&
          !(
            project.createFiles &&
            permittedAddition(p, selected, folders, project.fileOperations === true)
          )
        )
          revoked();
      }
    if (summary)
      return { ...info, available: true, passed: latest.candidate.filter((f) => f.ok).length };
    return {
      ...info,
      attempts: record.attempts.map(({ ok, baseline, candidate }) => ({
        ok,
        baseline: baseline.map(({ visual, ...frame }) => frame),
        candidate: candidate.map(({ visual, ...frame }, i) => ({
          ...frame,
          ...(visual && baseline[i].visual && { changed: visual !== baseline[i].visual }),
        })),
      })),
    };
  });
}
