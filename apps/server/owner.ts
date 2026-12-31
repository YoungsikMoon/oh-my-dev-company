import type { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { ownerSections, type OwnerPage } from '../../packages/contracts/owner.ts';
import { reject } from './projects.ts';

const query = readFileSync(new URL('../../packages/contracts/owner.sql', import.meta.url), 'utf8');
const qualityQuery = readFileSync(
  new URL('../../packages/contracts/owner-quality.sql', import.meta.url),
  'utf8',
);
export function ownerQuality(db: DatabaseSync, projectId?: string) {
  if (projectId !== undefined && (!projectId || projectId.length > 200))
    reject('대표실 조회 조건을 확인해 주세요.');
  const row = db.prepare(qualityQuery).get({ $project: projectId ?? null });
  if (!row?.result) reject('활성 프로젝트를 찾을 수 없습니다.', 404);
  return JSON.parse(String(row.result));
}
export type OwnerFilter = { section?: string; projectId?: string; offset?: number; limit?: number };
export function ownerPage(
  db: DatabaseSync,
  { section = 'overview', projectId, offset = 0, limit = 12 }: OwnerFilter,
): OwnerPage {
  if (
    !ownerSections.some((item) => item === section) ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    (projectId !== undefined && (!projectId || projectId.length > 200))
  )
    reject('대표실 조회 조건을 확인해 주세요.');
  const row = db
    .prepare(query)
    .get({ $section: section, $project: projectId ?? null, $size: limit, $skip: offset });
  if (!row?.result) reject('활성 프로젝트를 찾을 수 없습니다.', 404);
  return JSON.parse(String(row.result));
}
