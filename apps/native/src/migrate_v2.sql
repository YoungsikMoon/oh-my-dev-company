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
 -- The newest events may have been deleted. Keep their high-water mark.
 UPDATE sqlite_sequence SET seq=max(seq,coalesce((SELECT seq FROM sqlite_sequence WHERE name='old_events'),0))
   WHERE name='events';
 DROP TABLE old_events;
