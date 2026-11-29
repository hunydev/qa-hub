-- qa-hub D1 schema (v0.1). Safe to re-run.

-- Hub content published by the developer's agent (service info, guide, spec, areas, cases)
CREATE TABLE IF NOT EXISTS hub_content (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Testers seen on the hub
CREATE TABLE IF NOT EXISTS testers (
  client_id  TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  first_seen TEXT NOT NULL,
  last_seen  TEXT NOT NULL
);

-- Test case progress per tester
CREATE TABLE IF NOT EXISTS progress (
  tester     TEXT NOT NULL,
  case_id    TEXT NOT NULL,
  status     TEXT NOT NULL CHECK (status IN ('pass', 'fail', 'blocked', 'todo')),
  note       TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tester, case_id)
);

-- Chat history (tester ↔ sub-session)
CREATE TABLE IF NOT EXISTS messages (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id  TEXT NOT NULL,
  tester     TEXT NOT NULL,
  role       TEXT NOT NULL CHECK (role IN ('tester', 'agent', 'system')),
  text       TEXT NOT NULL,
  shots      TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_client ON messages (client_id, id);

-- Questions from sub-sessions to the supervisor (async)
CREATE TABLE IF NOT EXISTS questions (
  id             TEXT PRIMARY KEY,
  client_id      TEXT NOT NULL,
  tester         TEXT NOT NULL,
  question       TEXT NOT NULL,
  context        TEXT NOT NULL DEFAULT '',
  status         TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'answered', 'expired')),
  decision       TEXT CHECK (decision IN ('intended', 'bug', 'undecided')),
  note           TEXT,
  tester_message TEXT,
  decided_by     TEXT,
  created_at     TEXT NOT NULL,
  answered_at    TEXT
);
CREATE INDEX IF NOT EXISTS idx_questions_status ON questions (status, created_at);

-- Tickets. Source of truth for the builtin tracker, a mirror for GitHub.
CREATE TABLE IF NOT EXISTS tickets (
  key        TEXT PRIMARY KEY,           -- "QA-3" (builtin) or "gh-12" (github)
  tracker    TEXT NOT NULL,
  number     INTEGER NOT NULL,
  url        TEXT,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL DEFAULT '',
  reporter   TEXT NOT NULL,
  client_id  TEXT,
  case_id    TEXT,
  area       TEXT,
  severity   TEXT,
  needs_spec INTEGER NOT NULL DEFAULT 0,
  state      TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'fix-ready', 'verified', 'closed', 'reopened')),
  reports    INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ticket_comments (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_key TEXT NOT NULL,
  author     TEXT NOT NULL,
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ticket_comments ON ticket_comments (ticket_key, id);

CREATE TABLE IF NOT EXISTS counters (
  name  TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);

-- Per-tester access codes (qa-hub invite). Only a hash of the code is stored.
CREATE TABLE IF NOT EXISTS invites (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  code_hash  TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  revoked_at TEXT,
  last_used  TEXT
);
