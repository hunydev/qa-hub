-- QA 허브 공유 데이터
CREATE TABLE IF NOT EXISTS progress (
  tester     TEXT NOT NULL,
  case_id    TEXT NOT NULL,
  status     TEXT NOT NULL CHECK (status IN ('pass', 'fail', 'blocked', 'todo')),
  note       TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tester, case_id)
);

-- 에이전트가 등록한 이슈 요약 (private 저장소라 테스터에게는 여기서 보여준다)
CREATE TABLE IF NOT EXISTS issues (
  number     INTEGER PRIMARY KEY,
  title      TEXT NOT NULL,
  url        TEXT NOT NULL,
  reporter   TEXT NOT NULL,
  case_id    TEXT,
  severity   TEXT,
  area       TEXT,
  state      TEXT NOT NULL DEFAULT 'open',
  reports    INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 채팅 기록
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
