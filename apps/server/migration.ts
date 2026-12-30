import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import {
  presets,
  type Member,
  type Role,
  type Workflow,
  type RunSettings,
} from '../../packages/contracts/index.ts';
import { defaultTeam, legacyTeamNames } from '../../packages/contracts/team.ts';
import { builtIn } from './localDefaults.ts';
import { displayLanguage } from './responseLanguage.ts';

export function initializeWorkspace(
  db: DatabaseSync,
  id: string,
  workflows: Workflow[],
  legacy = false,
) {
  const member = db.prepare('INSERT INTO members(id,projectId,role,profile) VALUES(?,?,?,?)');
  const useEnglish = !legacy && displayLanguage() === 'en';
  for (const [role, profile] of Object.entries(defaultTeam)) {
    member.run(
      randomUUID(),
      id,
      role,
      JSON.stringify({
        ...profile,
        name: legacy ? legacyTeamNames[role as Role] : builtIn(profile.name, useEnglish),
        position: builtIn(profile.position, useEnglish),
        specialty: builtIn(profile.specialty, useEnglish),
        responsibility: builtIn(profile.responsibility, useEnglish),
        instructions: '',
        skills: [],
        active: true,
      }),
    );
  }
  // During v0 -> v2 the domain table doesn't exist yet. v4 attaches its channels.
  const parent = legacy ? [] : [randomUUID()];
  if (!legacy)
    db.prepare(
      readFileSync(new URL('../../packages/contracts/default-domain.sql', import.meta.url), 'utf8'),
    ).run(parent[0], id);
  if (useEnglish)
    db.prepare('UPDATE domains SET name=? WHERE id=? AND projectId=?').run(
      builtIn('기본'),
      parent[0],
      id,
    );
  const add = db.prepare(
    legacy
      ? 'INSERT INTO boards(id,projectId,name,position,icon,workflow,collaboration) VALUES(?,?,?,?,?,?,?)'
      : 'INSERT INTO boards(id,projectId,name,position,icon,workflow,collaboration,domainId) VALUES(?,?,?,?,?,?,?,?)',
  );
  workflows.forEach((flow, i) => {
    const p = presets[flow];
    add.run(
      randomUUID(),
      id,
      builtIn(p.name, useEnglish),
      i,
      p.icon,
      flow,
      builtIn(p.collaboration, useEnglish),
      ...parent,
    );
  });
}
export function roster(db: DatabaseSync, id?: string): Member[] {
  return db
    .prepare('SELECT * FROM members' + (id ? ' WHERE projectId=?' : '') + ' ORDER BY rowid')
    .all(...(id ? [id] : []))
    .map(({ profile, ...row }) => ({ ...row, ...JSON.parse(String(profile)) }));
}

// Caller owns BEGIN IMMEDIATE. New installs and the original unversioned DB use the same upgrade.
export function migrateWorkspace(db: DatabaseSync) {
  if (!db.isTransaction) {
    db.exec('BEGIN IMMEDIATE');
    try {
      migrateWorkspace(db);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return;
  }
  const v = db.prepare('PRAGMA user_version').get()!.user_version;
  const routes = readFileSync(
    new URL('../../packages/contracts/task-routes.sql', import.meta.url),
    'utf8',
  );
  const extensions = [
    'task-completion',
    'director-messages',
    'report-addenda',
    'task-goals',
    'knowledge',
    'drafts',
    'team-usage',
  ]
    .map((name) =>
      readFileSync(new URL(`../../packages/contracts/${name}.sql`, import.meta.url), 'utf8'),
    )
    .join('\n');
  if (v === 4) {
    db.exec(routes);
    return db.exec(extensions);
  }
  if (v === 0) migrateLegacy(db);
  else if (v !== 2 && v !== 3) throw new Error('이 앱에서 지원하지 않는 저장 형식입니다.');
  if (v !== 3)
    db.exec(
      readFileSync(new URL('../../packages/contracts/migrate-v3.sql', import.meta.url), 'utf8'),
    );
  db.exec(
    readFileSync(new URL('../../packages/contracts/migrate-v4.sql', import.meta.url), 'utf8'),
  );
  db.exec(routes);
  db.exec(extensions);
  if (db.prepare('PRAGMA foreign_key_check').get())
    throw new Error('기존 채널과 업무의 연결을 확인할 수 없습니다.');
}

function migrateLegacy(db: DatabaseSync) {
  db.exec(`
 ALTER TABLE projects ADD COLUMN description TEXT NOT NULL DEFAULT '';
 ALTER TABLE projects ADD COLUMN icon TEXT NOT NULL DEFAULT 'folder';
 ALTER TABLE projects ADD COLUMN color TEXT NOT NULL DEFAULT '#4f46e5';
 ALTER TABLE projects ADD COLUMN folder TEXT CHECK(folder IS NULL OR json_valid(folder));
 ALTER TABLE projects ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1));
 ALTER TABLE projects ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
 CREATE TABLE members(
   id TEXT PRIMARY KEY,projectId TEXT NOT NULL REFERENCES projects(id),role TEXT NOT NULL,
   profile TEXT NOT NULL CHECK(json_valid(profile)),UNIQUE(projectId,role)
 ) STRICT;
 CREATE TABLE boards(
   id TEXT PRIMARY KEY,projectId TEXT NOT NULL REFERENCES projects(id),
   name TEXT NOT NULL COLLATE NOCASE,description TEXT NOT NULL DEFAULT '',icon TEXT NOT NULL,
   position INTEGER NOT NULL,workflow TEXT NOT NULL,collaboration TEXT NOT NULL,
   active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)),archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),
   UNIQUE(projectId,name),UNIQUE(projectId,position),UNIQUE(projectId,id)
 ) STRICT;
 CREATE TRIGGER fixed_board BEFORE UPDATE OF projectId,id ON boards BEGIN SELECT RAISE(ABORT,'fixed owner'); END;
 ALTER TABLE posts ADD COLUMN boardId TEXT REFERENCES boards(id);
 ALTER TABLE posts ADD COLUMN workflow TEXT NOT NULL DEFAULT 'general';
 ALTER TABLE posts ADD COLUMN criteria TEXT NOT NULL DEFAULT '';
 ALTER TABLE posts ADD COLUMN restrictions TEXT NOT NULL DEFAULT '';
 CREATE INDEX scope_order ON posts(projectId,boardId,updatedAt DESC,id DESC);
 CREATE TRIGGER post_board BEFORE INSERT ON posts
 WHEN NOT EXISTS(SELECT 1 FROM boards WHERE id=NEW.boardId AND projectId=NEW.projectId)
 BEGIN SELECT RAISE(ABORT,'invalid board'); END;
 ALTER TABLE runs ADD COLUMN settings TEXT CHECK(settings IS NULL OR json_valid(settings));
 CREATE TABLE project_commands(key TEXT PRIMARY KEY,hash TEXT NOT NULL,result TEXT NOT NULL CHECK(json_valid(result))) STRICT;
 -- Retain the exact SSE cursor and the event payloads. Project settings have no parent post.
 ALTER TABLE events RENAME TO old_events;
 CREATE TABLE events (
   id INTEGER PRIMARY KEY AUTOINCREMENT,
   postId TEXT REFERENCES posts(id),runId TEXT,seq INTEGER,kind TEXT NOT NULL,createdAt TEXT NOT NULL,
   payload TEXT,evidence TEXT,projectId TEXT REFERENCES projects(id),
   UNIQUE(runId,seq), FOREIGN KEY(postId,runId) REFERENCES runs(postId,id),
   CHECK ((runId IS NULL)=(seq IS NULL)),CHECK ((runId IS NULL)=(payload IS NULL)),
   CHECK ((postId IS NOT NULL AND projectId IS NULL) OR
         (projectId IS NOT NULL AND postId IS NULL AND runId IS NULL AND kind='project.changed'))
 ) STRICT;
 INSERT INTO events(id,postId,runId,seq,kind,createdAt,payload,evidence)
 SELECT id,postId,runId,seq,kind,createdAt,payload,evidence FROM old_events;
 UPDATE sqlite_sequence SET seq=max(seq,coalesce((SELECT seq FROM sqlite_sequence WHERE name='old_events'),0))
   WHERE name='events';
 DROP TABLE old_events;
 `);
  const colors = ['#4f46e5', '#008674', '#bf6312'];
  for (const [i, row] of db.prepare('SELECT id FROM projects ORDER BY rowid').all().entries()) {
    const id = String(row.id);
    initializeWorkspace(db, id, Object.keys(presets) as Workflow[], true);
    db.prepare('UPDATE projects SET color=? WHERE id=?').run(colors[i % colors.length], id);
    const board = db
      .prepare('SELECT id,name FROM boards WHERE projectId=? AND position=0')
      .get(id)!;
    db.prepare(
      "UPDATE posts SET boardId=?,workflow=CASE WHEN mode='development' THEN 'development' ELSE 'analysis' END WHERE projectId=?",
    ).run(board.id, id);
    const members = roster(db, id).map((m) => (m.role === 'dev' ? { ...m, position: '개발' } : m));
    for (const workflow of ['development', 'analysis'] as const) {
      const settings: RunSettings = {
        boardId: String(board.id),
        boardName: String(board.name),
        workflow,
        collaboration: presets[workflow].collaboration,
        criteria: '',
        restrictions: '',
        members,
      };
      db.prepare(
        'UPDATE runs SET settings=? WHERE mode=? AND postId IN(SELECT id FROM posts WHERE projectId=?)',
      ).run(JSON.stringify(settings), workflow, id);
    }
  }
  if (
    db
      .prepare(
        'SELECT 1 FROM posts WHERE boardId IS NULL UNION ALL SELECT 1 FROM runs WHERE settings IS NULL LIMIT 1',
      )
      .get() ||
    db.prepare('PRAGMA foreign_key_check').get()
  )
    throw new Error('이전 업무의 연결을 확인할 수 없습니다.');
  db.exec(`
 CREATE TRIGGER fixed_scope BEFORE UPDATE OF projectId,boardId ON posts BEGIN SELECT RAISE(ABORT,'fixed scope'); END;
 CREATE TRIGGER frozen_settings BEFORE UPDATE OF settings ON runs BEGIN SELECT RAISE(ABORT,'fixed snapshot'); END;
 PRAGMA user_version=2;`);
}
