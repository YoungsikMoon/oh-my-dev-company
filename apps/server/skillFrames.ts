import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { LiveChoice } from '../../packages/contracts/index.ts';
import { aiSettings, projectInfo } from './aiSettings.ts';
import { checkedImages } from './codex.ts';
import { fields, reject } from './projects.ts';

const pendingLifetime = 15 * 60_000;
const runLifetime = 24 * 60 * 60_000;
const missing = '첨부 장면이 만료되었거나 이 업무에 속하지 않습니다. 장면을 다시 첨부하세요.';

function hasTable(db: DatabaseSync) {
  return !!db
    .prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='skill_frames'")
    .get();
}

export function pruneSkillFrames(db: DatabaseSync) {
  if (hasTable(db)) db.prepare('DELETE FROM skill_frames WHERE expiresAt <= ?').run(Date.now());
}

export function clearSkillFrames(db: DatabaseSync, runId: string) {
  if (runId && hasTable(db)) db.prepare('DELETE FROM skill_frames WHERE runId=?').run(runId);
}

function checkScope(db: DatabaseSync, projectId: string, version: number) {
  const info = projectInfo(db, projectId);
  const data = aiSettings(db, projectId, false);
  const { project } = data;
  if (
    info.archived ||
    version !== data.version ||
    project.enabled !== true ||
    project.autoSkills !== true ||
    project.skillAutomation?.media !== true
  )
    reject(
      '프로젝트의 최신 AI 실행과 스킬 자동 선택, 이미지·영상 장면 전송 설정을 확인하세요.',
      409,
    );
  return info.executionVersion;
}

function frames(input: unknown) {
  if (!Array.isArray(input) || !input.length) reject('첨부할 장면을 선택하세요.');
  try {
    return checkedImages(input);
  } catch {
    reject('JPEG 이미지를 최대 6장, 전체 2 MiB 이내로 첨부하세요.');
  }
}

// Keep the bytes outside commands, posts, settings, event payloads and HTTP responses.
export function saveSkillFrames(db: DatabaseSync, body: unknown): { id: string } {
  const { projectId, version, images } = fields(body, ['projectId', 'version', 'images']);
  if (
    typeof projectId !== 'string' ||
    !projectId.trim() ||
    projectId.length > 200 ||
    typeof version !== 'number' ||
    !Number.isSafeInteger(version) ||
    version < 1
  )
    reject('첨부할 프로젝트와 설정 버전을 확인하세요.');
  const projectVersion = checkScope(db, projectId, version);
  const value = frames(images);
  db.exec(
    'CREATE TABLE IF NOT EXISTS skill_frames (' +
      'id TEXT PRIMARY KEY, projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, ' +
      'version INTEGER NOT NULL, projectVersion INTEGER NOT NULL, runId TEXT UNIQUE, ' +
      'expiresAt INTEGER NOT NULL, images TEXT NOT NULL) STRICT',
  );
  pruneSkillFrames(db);
  const id = randomUUID();
  db.prepare(
    'INSERT INTO skill_frames(id,projectId,version,projectVersion,expiresAt,images) VALUES(?,?,?,?,?,?)',
  ).run(
    id,
    projectId,
    version,
    projectVersion,
    Date.now() + pendingLifetime,
    JSON.stringify(value),
  );
  return { id };
}

function scope(db: DatabaseSync, projectId: string, live: LiveChoice, runId: string) {
  if (
    typeof live.framesId !== 'string' ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(live.framesId) ||
    !runId ||
    !hasTable(db)
  )
    reject(missing, 409);
  const projectVersion = checkScope(db, projectId, live.version);
  return [live.framesId, projectId, live.version, projectVersion, Date.now()] as const;
}

const match = 'id=? AND projectId=? AND version=? AND projectVersion=? AND expiresAt>?';

// The caller claims the reference inside the same transaction as the new run.
// Rolling that transaction back must leave the pending upload available for retry.
export function claimSkillFrames(
  db: DatabaseSync,
  projectId: string,
  live: LiveChoice,
  runId: string,
) {
  if (live.framesId === undefined) return;
  const args = scope(db, projectId, live, runId);
  const result = db
    .prepare(
      'UPDATE OR IGNORE skill_frames SET runId=?,expiresAt=? WHERE ' + match + ' AND runId IS NULL',
    )
    .run(runId, Date.now() + runLifetime, ...args);
  if (!result.changes) reject(missing, 409);
}

export function readSkillFrames(
  db: DatabaseSync,
  projectId: string,
  live: LiveChoice,
  runId: string,
): string[] {
  if (live.framesId === undefined) return [];
  const args = scope(db, projectId, live, runId);
  const row = db
    .prepare('SELECT images FROM skill_frames WHERE ' + match + ' AND runId=?')
    .get(...args, runId);
  if (!row) reject(missing, 409);
  return frames(JSON.parse(String(row.images)));
}
