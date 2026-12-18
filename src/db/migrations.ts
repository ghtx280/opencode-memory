export interface Migration {
  readonly version: number
  readonly name: string
  readonly sql: string
}

/**
 * Schema migrations, applied in order inside one transaction each.
 * `PRAGMA user_version` stores the last applied version.
 */
export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: "initial memory schema",
    sql: `
CREATE TABLE memories (
  id                 INTEGER PRIMARY KEY,
  scope              TEXT NOT NULL CHECK (scope IN ('global','project')),
  project_id         TEXT,
  category           TEXT NOT NULL,
  content            TEXT NOT NULL,
  key                TEXT,
  content_hash       TEXT NOT NULL,
  importance         INTEGER NOT NULL DEFAULT 3,
  confidence         REAL NOT NULL DEFAULT 0.8,
  status             TEXT NOT NULL DEFAULT 'active'
                     CHECK (status IN ('active','conflicted','superseded','deleted')),
  source_type        TEXT NOT NULL DEFAULT 'conversation',
  source_session_id  TEXT,
  source_message_id  TEXT,
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL,
  last_used_at       INTEGER,
  use_count          INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX idx_memories_scope_project ON memories(scope, project_id, status);
CREATE INDEX idx_memories_category ON memories(category, status);
CREATE INDEX idx_memories_key ON memories(scope, IFNULL(project_id,''), key);
CREATE UNIQUE INDEX idx_memories_live_hash
  ON memories(scope, IFNULL(project_id,''), content_hash)
  WHERE status IN ('active','conflicted');

CREATE VIRTUAL TABLE memories_fts USING fts5(
  content,
  content='memories',
  content_rowid='id',
  tokenize='unicode61 remove_diacritics 2'
);

CREATE TRIGGER memories_ai AFTER INSERT ON memories BEGIN
  INSERT INTO memories_fts(rowid, content) VALUES (new.id, new.content);
END;

CREATE TRIGGER memories_ad AFTER DELETE ON memories BEGIN
  INSERT INTO memories_fts(memories_fts, rowid, content) VALUES ('delete', old.id, old.content);
END;

CREATE TRIGGER memories_au AFTER UPDATE ON memories BEGIN
  INSERT INTO memories_fts(memories_fts, rowid, content) VALUES ('delete', old.id, old.content);
  INSERT INTO memories_fts(rowid, content) VALUES (new.id, new.content);
END;

CREATE TABLE memory_history (
  id           INTEGER PRIMARY KEY,
  memory_id    INTEGER NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
  action       TEXT NOT NULL,
  old_content  TEXT,
  new_content  TEXT,
  reason       TEXT,
  created_at   INTEGER NOT NULL
);

CREATE INDEX idx_memory_history_memory ON memory_history(memory_id, created_at);

CREATE TABLE sessions (
  session_id       TEXT PRIMARY KEY,
  project_id       TEXT NOT NULL,
  title            TEXT,
  summary          TEXT,
  topics           TEXT,
  message_count    INTEGER NOT NULL DEFAULT 0,
  chunk_count      INTEGER NOT NULL DEFAULT 0,
  indexed_through  TEXT,
  created_at       INTEGER,
  updated_at       INTEGER
);

CREATE VIRTUAL TABLE sessions_fts USING fts5(
  title, summary, topics,
  content='sessions',
  content_rowid='rowid',
  tokenize='unicode61 remove_diacritics 2'
);

CREATE TRIGGER sessions_ai AFTER INSERT ON sessions BEGIN
  INSERT INTO sessions_fts(rowid, title, summary, topics)
  VALUES (new.rowid, new.title, new.summary, new.topics);
END;

CREATE TRIGGER sessions_ad AFTER DELETE ON sessions BEGIN
  INSERT INTO sessions_fts(sessions_fts, rowid, title, summary, topics)
  VALUES ('delete', old.rowid, old.title, old.summary, old.topics);
END;

CREATE TRIGGER sessions_au AFTER UPDATE ON sessions BEGIN
  INSERT INTO sessions_fts(sessions_fts, rowid, title, summary, topics)
  VALUES ('delete', old.rowid, old.title, old.summary, old.topics);
  INSERT INTO sessions_fts(rowid, title, summary, topics)
  VALUES (new.rowid, new.title, new.summary, new.topics);
END;

CREATE TABLE topics (
  id                 INTEGER PRIMARY KEY,
  session_id         TEXT,
  project_id         TEXT NOT NULL,
  title              TEXT NOT NULL,
  summary            TEXT,
  kind               TEXT NOT NULL DEFAULT 'topic'
                     CHECK (kind IN ('topic','fact','decision','conclusion')),
  rationale          TEXT,
  source_message_id  TEXT,
  created_at         INTEGER NOT NULL
);

CREATE INDEX idx_topics_project ON topics(project_id, kind);
CREATE INDEX idx_topics_session ON topics(session_id);

CREATE VIRTUAL TABLE topics_fts USING fts5(
  title, summary, rationale,
  content='topics',
  content_rowid='id',
  tokenize='unicode61 remove_diacritics 2'
);

CREATE TRIGGER topics_ai AFTER INSERT ON topics BEGIN
  INSERT INTO topics_fts(rowid, title, summary, rationale)
  VALUES (new.id, new.title, new.summary, new.rationale);
END;

CREATE TRIGGER topics_ad AFTER DELETE ON topics BEGIN
  INSERT INTO topics_fts(topics_fts, rowid, title, summary, rationale)
  VALUES ('delete', old.id, old.title, old.summary, old.rationale);
END;

CREATE TRIGGER topics_au AFTER UPDATE ON topics BEGIN
  INSERT INTO topics_fts(topics_fts, rowid, title, summary, rationale)
  VALUES ('delete', old.id, old.title, old.summary, old.rationale);
  INSERT INTO topics_fts(rowid, title, summary, rationale)
  VALUES (new.id, new.title, new.summary, new.rationale);
END;

CREATE TABLE chunks (
  id             INTEGER PRIMARY KEY,
  session_id     TEXT NOT NULL,
  project_id     TEXT NOT NULL,
  message_id     TEXT NOT NULL,
  message_index  INTEGER NOT NULL,
  role           TEXT NOT NULL,
  summary        TEXT NOT NULL,
  preview        TEXT,
  start_offset   INTEGER,
  end_offset     INTEGER,
  created_at     INTEGER NOT NULL
);

CREATE INDEX idx_chunks_session ON chunks(session_id, message_index);
CREATE INDEX idx_chunks_project ON chunks(project_id);

CREATE VIRTUAL TABLE chunks_fts USING fts5(
  summary, preview,
  content='chunks',
  content_rowid='id',
  tokenize='unicode61 remove_diacritics 2'
);

CREATE TRIGGER chunks_ai AFTER INSERT ON chunks BEGIN
  INSERT INTO chunks_fts(rowid, summary, preview) VALUES (new.id, new.summary, new.preview);
END;

CREATE TRIGGER chunks_ad AFTER DELETE ON chunks BEGIN
  INSERT INTO chunks_fts(chunks_fts, rowid, summary, preview)
  VALUES ('delete', old.id, old.summary, old.preview);
END;

CREATE TRIGGER chunks_au AFTER UPDATE ON chunks BEGIN
  INSERT INTO chunks_fts(chunks_fts, rowid, summary, preview)
  VALUES ('delete', old.id, old.summary, old.preview);
  INSERT INTO chunks_fts(rowid, summary, preview) VALUES (new.id, new.summary, new.preview);
END;

CREATE TABLE indexed_messages (
  message_id   TEXT PRIMARY KEY,
  session_id   TEXT NOT NULL,
  hash         TEXT NOT NULL,
  indexed_at   INTEGER NOT NULL
);

CREATE INDEX idx_indexed_messages_session ON indexed_messages(session_id);

CREATE TABLE pending_writes (
  id               INTEGER PRIMARY KEY,
  kind             TEXT NOT NULL,
  payload          TEXT NOT NULL,
  attempts         INTEGER NOT NULL DEFAULT 0,
  next_attempt_at  INTEGER NOT NULL,
  created_at       INTEGER NOT NULL,
  last_error       TEXT
);

CREATE INDEX idx_pending_writes_due ON pending_writes(next_attempt_at);

CREATE TABLE kv (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
);
`,
  },
  {
    version: 2,
    name: "session metadata for indexing",
    sql: `
ALTER TABLE sessions ADD COLUMN parent_id TEXT;
ALTER TABLE sessions ADD COLUMN fork_of TEXT;
ALTER TABLE sessions ADD COLUMN agent TEXT;
ALTER TABLE sessions ADD COLUMN model TEXT;

CREATE INDEX idx_sessions_parent ON sessions(parent_id);
CREATE INDEX idx_sessions_project_updated ON sessions(project_id, updated_at);

CREATE INDEX idx_topics_message ON topics(session_id, source_message_id);
CREATE INDEX idx_chunks_message ON chunks(session_id, message_id);
`,
  },
  {
    version: 3,
    name: "forgotten terms",
    sql: `
CREATE TABLE forgotten_terms (
  term       TEXT PRIMARY KEY COLLATE NOCASE,
  created_at INTEGER NOT NULL
);
`,
  },
  {
    version: 4,
    name: "analyzed messages",
    sql: `
CREATE TABLE analyzed_messages (
  message_id  TEXT PRIMARY KEY,
  analyzed_at INTEGER NOT NULL
);

CREATE INDEX idx_analyzed_messages_at ON analyzed_messages(analyzed_at);
`,
  },
]
