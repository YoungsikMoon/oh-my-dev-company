import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import {
  icons,
  presets,
  workflows,
  type Board,
  type Project,
  type FolderInfo,
  type Managed,
  type Workflow,
  type Role,
  type PolicyInput,
  type RunSettings,
  type DomainCommand,
} from '../../packages/contracts/index.ts';
import { inspectFolder, assertDistinct } from './folders.ts';
import { initializeWorkspace, roster } from './migration.ts';
import { builtIn } from './localDefaults.ts';
import { changeDomain, domains, requireDomain, positions } from './domains.ts';
import { parseDomain } from './domainInput.ts';

export function reject(message: string, statusCode = 422): never {
  throw Object.assign(new Error(message), { statusCode });
}
export function fields(raw: unknown, allowed: string[]) {
  if (
    !raw ||
    typeof raw !== 'object' ||
    Array.isArray(raw) ||
    Object.keys(raw).some((k) => !allowed.includes(k))
  )
    return reject('요청 항목을 확인해 주세요.');
  return raw as Record<string, unknown>;
}
function str(v: unknown, max = 60, required = true) {
  if (typeof v !== 'string' || v.includes('\0') || v.length > max || (required && !v.trim()))
    return reject('필수 내용과 글자 수를 확인해 주세요.');
  return v.trim();
}
function flag(v: unknown) {
  if (typeof v !== 'boolean') return reject('사용 여부를 확인해 주세요.');
  return v;
}
export function workflow(v: unknown): Workflow {
  if (typeof v !== 'string' || !Object.hasOwn(workflows, v))
    return reject('업무 유형을 확인해 주세요.');
  return v as Workflow;
}
function appearance(b: Record<string, unknown>) {
  const icon = str(b.icon);
  if (!icons.some((i) => i === icon)) return reject('아이콘을 선택해 주세요.');
  return { name: str(b.name), icon, description: str(b.description ?? '', 500, false) };
}
function project(b: Record<string, unknown>) {
  const color = str(b.color);
  if (!/^#[a-f0-9]{6}$/i.test(color)) reject('색상을 확인해 주세요.');
  return { ...appearance(b), color };
}
function conflict(message: string): never {
  return reject(message, 409);
}
function missing(): never {
  return reject('항목을 찾을 수 없습니다.', 404);
}
type Action = 'create' | 'delete' | 'settings' | 'boards' | 'order' | 'members' | 'domains';
const common = ['name', 'description', 'icon'];
const allowed: Record<Exclude<Action, 'domains'>, string[]> = {
  create: [...common, 'path', 'color', 'presets'],
  settings: [...common, 'color', 'archived', 'version'],
  delete: ['version', 'confirmName'],
  boards: [
    ...common,
    'active',
    'archived',
    'workflow',
    'collaboration',
    'boardId',
    'domainId',
    'version',
  ],
  order: ['ids', 'version'],
  members: ['member', 'version'],
};
const inheritAutonomy = readFileSync(
  new URL('../../packages/contracts/inherit-autonomy.sql', import.meta.url),
  'utf8',
);
const boardTotals = readFileSync(
  new URL('../../packages/contracts/board-totals.sql', import.meta.url),
  'utf8',
);
// Only configuration data is materialized. Task totals come from aggregate queries.
export function projects(db: DatabaseSync) {
  const rows = db.prepare('SELECT * FROM projects ORDER BY rowid').all();
  const all = new Map<string, Project>();
  for (const r of rows) {
    const item: Project = {
      id: String(r.id),
      name: String(r.name),
      icon: String(r.icon),
      color: String(r.color),
      description: String(r.description),
      version: Number(r.version),
      folder: r.folder ? JSON.parse(String(r.folder)) : null,
      archived: !!r.archived,
      total: 0,
      running: 0,
      unread: 0,
      unreadReports: 0,
      boards: [],
      domains: [],
      members: [],
    };
    all.set(item.id, item);
  }
  for (const member of roster(db)) all.get(member.projectId)!.members.push(member);
  for (const domain of domains(db)) all.get(domain.projectId)!.domains!.push(domain);
  const boards = db.prepare(boardTotals).all();
  for (const b of boards) {
    const owner = all.get(String(b.projectId))!;
    const board: Board = {
      id: String(b.id),
      name: String(b.name),
      description: String(b.description),
      projectId: owner.id,
      domainId: b.domainId === null ? null : String(b.domainId),
      icon: String(b.icon),
      position: Number(b.position),
      workflow: workflow(b.workflow),
      collaboration: String(b.collaboration),
      total: Number(b.total),
      running: Number(b.running),
      unread: Number(b.unread),
      unreadReports: Number(b.unreadReports),
      domainCounts: {
        running: Number(b.domainRunning),
        unreadReports: Number(b.domainUnreadReports),
      },
      archived: !!b.archived,
      active: !!b.active,
    };
    owner.boards.push(board);
    owner.total = Number(b.projectTotal);
    owner.running = Number(b.projectRunning);
    owner.unread = Number(b.projectUnread);
    owner.unreadReports = Number(b.projectUnreadReports);
  }
  return [...all.values()];
}

function updateMember(db: DatabaseSync, id: string, value: unknown) {
  const b = fields(value, [
    'id',
    'name',
    'role',
    'position',
    'projectId',
    'manager',
    'specialty',
    'responsibility',
    'skills',
    'instructions',
    'active',
  ]);
  const all = roster(db, id);
  const m = all.find(
    (member) => member.id === b.id && member.role === b.role && member.projectId === b.projectId,
  );
  if (!m) return missing();
  const active = flag(b.active);
  const manager = b.manager === null ? null : (str(b.manager) as Role);
  if (m.role === 'lead' && (!active || manager !== null))
    reject('기술이사는 활성 상태로 유지하고 상급자를 두지 않습니다.');
  if (m.role !== 'lead' && !manager) reject('상위 책임자를 선택해 주세요.');
  let current = manager;
  const seen = new Set<Role>([m.role]);
  while (current) {
    if (seen.has(current)) reject('본인 또는 하위 직원에게 보고할 수 없습니다.');
    const parent = all.find((member) => member.role === current);
    if (!parent) return missing();
    seen.add(current);
    current = parent.manager;
  }
  if (!Array.isArray(b.skills) || b.skills.length > 20)
    reject('스킬은 20개까지 설정할 수 있습니다.');
  const profile = {
    name: str(b.name, 40),
    position: str(b.position, 40),
    specialty: str(b.specialty, 500, false),
    responsibility: str(b.responsibility, 500, false),
    instructions: str(b.instructions, 2000, false),
    active,
    manager,
    skills: [...new Set(b.skills.map((s) => str(s, 80)))],
  };
  db.prepare('UPDATE members SET profile=? WHERE projectId=? AND id=?').run(
    JSON.stringify(profile),
    id,
    m.id,
  );
}
function boardSave(db: DatabaseSync, id: string, b: Record<string, unknown>) {
  const { name, icon, description } = appearance(b);
  const boardId = b.boardId === undefined ? randomUUID() : str(b.boardId);
  const active = flag(b.active),
    archived = flag(b.archived);
  const existing =
    b.boardId === undefined
      ? undefined
      : db.prepare('SELECT domainId FROM boards WHERE projectId=? AND id=?').get(id, boardId);
  if (b.boardId !== undefined && !existing) missing();
  const domainId =
    b.domainId === undefined
      ? ((existing?.domainId as string | null) ?? null)
      : b.domainId === null
        ? null
        : str(b.domainId);
  if (existing && existing.domainId !== domainId)
    conflict('채널 위치는 이동 메뉴에서 변경해 주세요.');
  if (!domainId) reject('채널이 속할 도메인을 선택해 주세요.');
  requireDomain(db, id, domainId);
  if (
    db
      .prepare('SELECT 1 FROM boards WHERE projectId=? AND name=? AND id<>? AND domainId IS ?')
      .get(id, name, boardId, domainId)
  )
    conflict('같은 이름의 채널이 있습니다. 보관된 채널도 확인해 주세요.');
  if (archived || !active) {
    if (
      !db
        .prepare(
          'SELECT 1 FROM boards WHERE projectId=? AND id<>? AND active=1 AND archived=0 AND (domainId IS NULL OR domainId IN (SELECT id FROM domains WHERE archived=0))',
        )
        .get(id, boardId)
    )
      conflict('사용 중인 채널을 하나 이상 남겨 주세요.');
    if (db.prepare('SELECT 1 FROM active_work WHERE boardId=?').get(boardId))
      conflict('진행 중인 업무가 있는 채널은 닫을 수 없습니다.');
  }
  const style = workflow(b.workflow),
    collaboration = str(b.collaboration, 500);
  if (b.boardId === undefined) {
    db.prepare(
      `INSERT INTO boards(name,description,icon,active,archived,workflow,collaboration,id,projectId,position,domainId)
   VALUES(?,?,?,?,?,?,?,?,?,(SELECT count(*) FROM boards WHERE projectId=?),?)`,
    ).run(
      name,
      description,
      icon,
      +active,
      +archived,
      style,
      collaboration,
      boardId,
      id,
      id,
      domainId,
    );
  } else
    db.prepare(
      'UPDATE boards SET name=?,description=?,icon=?,active=?,archived=?,workflow=?,collaboration=? WHERE id=? AND projectId=?',
    ).run(name, description, icon, +active, +archived, style, collaboration, boardId, id);
  return boardId;
}

function reorder(db: DatabaseSync, id: string, ids: unknown) {
  if (!Array.isArray(ids) || ids.some((i) => typeof i !== 'string'))
    reject('현재 프로젝트의 모든 채널을 한 번씩 선택해 주세요.');
  positions(db, id, 'boards', ids);
}
function projectName(db: DatabaseSync, name: string, id: string) {
  if (db.prepare('SELECT 1 FROM projects WHERE name=? COLLATE NOCASE AND id<>?').get(name, id))
    conflict('같은 이름의 프로젝트가 있습니다.');
}
function hasOpenRun(db: DatabaseSync, id: string) {
  return db.prepare('SELECT 1 FROM active_work WHERE projectId=?').get(id);
}

// Runs inside configure's write transaction. Only remove records held by this app.
function deleteArchivedProject(db: DatabaseSync, id: string) {
  const posts = '(SELECT id FROM posts WHERE projectId=?)';
  // Keep consumed request keys without their payloads or references. A late retry
  // of the original registration must never recreate the project.
  db.prepare(
    `UPDATE project_commands SET hash='',result='{}' WHERE json_extract(result,'$.projectId')=?`,
  ).run(id);
  db.prepare(
    `INSERT INTO project_commands(key,hash,result)
    SELECT key,'','{}' FROM commands WHERE postId IN ${posts}`,
  ).run(id);
  for (const table of ['commands', 'events', 'comments', 'runs']) {
    db.prepare(`DELETE FROM ${table} WHERE postId IN ${posts}`).run(id);
  }
  for (const table of ['events', 'posts', 'boards', 'domains', 'members', 'ai_profiles']) {
    db.prepare(`DELETE FROM ${table} WHERE projectId=?`).run(id);
  }
  db.prepare('DELETE FROM projects WHERE id=?').run(id);
}

function save(
  db: DatabaseSync,
  action: Action,
  id: string,
  b: Record<string, unknown>,
  folder?: FolderInfo,
  domain?: DomainCommand,
): Managed {
  if (action === 'create' && folder) {
    const { name, description, icon, color } = project(b);
    const selected = b.presets;
    if (
      !Array.isArray(selected) ||
      !selected.length ||
      selected.length > Object.keys(presets).length ||
      new Set(selected).size !== selected.length
    )
      reject('기본 채널을 하나 이상 중복 없이 선택해 주세요.');
    const types = selected.map(workflow);
    projectName(db, name, id);
    assertDistinct(
      folder,
      db
        .prepare('SELECT folder FROM projects WHERE folder IS NOT NULL')
        .all()
        .map((r) => JSON.parse(String(r.folder))),
    );
    db.prepare(
      'INSERT INTO projects(id,name,description,folder,icon,color) VALUES(?,?,?,?,?,?)',
    ).run(id, name, description, JSON.stringify(folder), icon, color);
    initializeWorkspace(db, id, types);
    db.prepare(inheritAutonomy).run(id);
    return { projectId: id, version: 1 };
  }
  const origin = db.prepare('SELECT version,archived,name FROM projects WHERE id=?').get(id);
  if (!origin) return missing();
  if (!Number.isSafeInteger(b.version)) reject('설정 버전이 필요합니다.');
  if (origin.version !== b.version)
    conflict('다른 창에서 설정이 바뀌었습니다. 최신 내용을 확인해 주세요.');
  if (action === 'delete') {
    if (!origin.archived) conflict('보관함에 있는 프로젝트만 영구 삭제할 수 있습니다.');
    if (b.confirmName !== origin.name) reject('프로젝트 이름을 정확히 입력해 주세요.');
    if (hasOpenRun(db, id)) conflict('진행 중인 업무가 있는 프로젝트는 삭제할 수 없습니다.');
    deleteArchivedProject(db, id);
    return { projectId: id, version: Number(origin.version) + 1 };
  }
  if (origin.archived && action !== 'settings')
    conflict('보관된 프로젝트입니다. 복원한 뒤 변경해 주세요.');
  let boardId: string | undefined;
  let domainId: string | undefined;
  // Classify moves before changing their parent, under the same write lock.
  const ordering =
    action === 'order' ||
    domain?.op === 'order' ||
    (domain?.op === 'move' &&
      !!db
        .prepare('SELECT 1 FROM boards WHERE projectId=? AND id=? AND domainId IS ?')
        .get(id, domain.boardId, domain.targetId));
  if (action === 'settings') {
    const { name, description, icon, color } = project(b),
      archived = flag(b.archived);
    projectName(db, name, id);
    if (archived && hasOpenRun(db, id))
      conflict('진행 중인 업무가 있는 프로젝트는 보관할 수 없습니다.');
    db.prepare('UPDATE projects SET name=?,description=?,color=?,icon=?,archived=? WHERE id=?').run(
      name,
      description,
      color,
      icon,
      +archived,
      id,
    );
  } else if (action === 'boards') boardId = boardSave(db, id, b);
  else if (action === 'order') reorder(db, id, b.ids);
  else if (action === 'members') updateMember(db, id, b.member);
  else if (domain) domainId = changeDomain(db, id, domain);
  db.prepare('UPDATE projects SET version=version+1,orderChanges=orderChanges+? WHERE id=?').run(
    +ordering,
    id,
  );
  return {
    projectId: id,
    version: Number(origin.version) + 1,
    ...(boardId ? { boardId } : {}),
    ...(domainId ? { domainId } : {}),
  };
}

export function configure(
  db: DatabaseSync,
  transaction: <T>(work: () => T) => T,
  key: string,
  action: Action,
  projectId: string | undefined,
  raw: unknown,
): Managed {
  const domain = action === 'domains' ? parseDomain(raw) : undefined;
  const b: Record<string, unknown> =
    action === 'domains' ? { version: domain!.version } : fields(raw, allowed[action]);
  const hash = createHash('sha256')
    .update(
      JSON.stringify([action, projectId, raw], (_key, value: unknown) => {
        if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
        const row = value as Record<string, unknown>;
        return Object.fromEntries(
          Object.keys(row)
            .sort()
            .map((k) => [k, row[k]]),
        );
      }),
    )
    .digest('hex');
  const prior = (): Managed | undefined => {
    const row = db.prepare('SELECT hash,result FROM project_commands WHERE key=?').get(key);
    if (!row) return;
    if (row.hash === '') conflict('영구 삭제된 프로젝트의 요청입니다.');
    if (row.hash !== hash) conflict('같은 요청 키에 다른 설정이 전달됐습니다.');
    return JSON.parse(String(row.result));
  };
  const replay = prior();
  if (replay) return replay;
  // File-system checks must not block a SQLite writer. Recheck ownership under lock.
  const folder = action === 'create' ? inspectFolder(str(b.path, 1024)) : undefined;
  return transaction(() => {
    const existing = prior();
    if (existing) return existing;
    if (db.prepare('SELECT 1 FROM commands WHERE key=?').get(key))
      conflict('이미 사용한 요청 키입니다.');
    const id = projectId ?? randomUUID();
    const result = save(db, action, id, b, folder, domain);
    db.prepare('INSERT INTO project_commands VALUES(?,?,?)').run(key, hash, JSON.stringify(result));
    if (action !== 'delete')
      db.prepare("INSERT INTO events(projectId,kind,createdAt) VALUES(?,'project.changed',?)").run(
        id,
        new Date().toISOString(),
      );
    return result;
  });
}

export function activeBoard(db: DatabaseSync, projectId: string, boardId?: string) {
  const board = db
    .prepare(
      `SELECT b.id,b.domainId,b.name,b.workflow,b.collaboration,b.active,b.archived,
      d.name AS domainName,(p.archived OR d.archived) AS inactive,p.folder FROM boards b
 JOIN projects p ON b.projectId=p.id JOIN domains d ON d.id=b.domainId AND d.projectId=p.id
 WHERE p.id=? AND ${boardId !== undefined ? 'b.id=?' : 'b.position=0'}`,
    )
    .get(projectId, ...(boardId !== undefined ? [boardId] : []));
  if (!board || (!boardId && board.folder)) return missing();
  if (!board.active || board.archived || board.inactive)
    conflict('보관 또는 사용 중지된 업무 공간입니다. 설정에서 복원해 주세요.');
  return board;
}

export function snapshot(
  db: DatabaseSync,
  projectId: string,
  boardId: string | undefined,
  input: PolicyInput,
): RunSettings {
  const board = activeBoard(db, projectId, boardId);
  const flow = workflow(input.workflow ?? board.workflow);
  return {
    boardId: String(board.id),
    boardName: String(board.name),
    route: {
      domainId: String(board.domainId),
      domainName: String(board.domainName),
      boardId: String(board.id),
      boardName: String(board.name),
    },
    workflow: flow,
    collaboration:
      flow === board.workflow ? String(board.collaboration) : builtIn(presets[flow].collaboration),
    criteria: input.criteria ?? '',
    restrictions: input.restrictions ?? '',
    members: roster(db, projectId).filter((m) => m.active),
  };
}
