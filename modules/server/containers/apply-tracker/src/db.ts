import { Database } from "bun:sqlite";
import { statuses } from "./domain.ts";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  url TEXT NOT NULL UNIQUE,
  source_id TEXT UNIQUE,
  company TEXT NOT NULL,
  title TEXT NOT NULL,
  locations TEXT NOT NULL DEFAULT '[]',
  terms TEXT NOT NULL DEFAULT '[]',
  sponsorship TEXT NOT NULL DEFAULT 'Unknown',
  source_active INTEGER NOT NULL DEFAULT 1,
  source_updated_at INTEGER NOT NULL DEFAULT 0,
  posted_at INTEGER,
  status TEXT NOT NULL DEFAULT 'New' CHECK (status IN (${statuses.map((status) => `'${status}'`).join(", ")})),
  note TEXT NOT NULL DEFAULT '',
  eligibility_evidence TEXT,
  submission_evidence TEXT,
  resume_reference TEXT,
  outcome TEXT CHECK (outcome IN ('In progress', 'Uncertain', 'Submitted', 'Not submitted')),
  thread_url TEXT,
  lease_until INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS jobs_queue ON jobs (status, source_active, lease_until);
CREATE INDEX IF NOT EXISTS jobs_employer ON jobs (lower(company), lower(title));

CREATE TABLE IF NOT EXISTS job_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  note TEXT NOT NULL,
  evidence TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS job_events_job ON job_events (job_id, id);

CREATE TABLE IF NOT EXISTS job_emails (
  job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
  message_id TEXT NOT NULL,
  subject TEXT NOT NULL,
  sender TEXT NOT NULL,
  kind TEXT NOT NULL,
  received_at INTEGER NOT NULL,
  PRIMARY KEY (job_id, message_id)
);
CREATE INDEX IF NOT EXISTS job_emails_message ON job_emails (message_id);

CREATE TABLE IF NOT EXISTS job_descriptions (
  job_id TEXT PRIMARY KEY REFERENCES jobs (id) ON DELETE CASCADE,
  source_url TEXT,
  summary TEXT NOT NULL,
  full_text TEXT,
  saved_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS profile (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  data TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  paused INTEGER NOT NULL DEFAULT 1,
  preferences TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

const DEFAULT_PREFERENCES = JSON.stringify({
  years: [2027],
  excludedCompanies: [],
  excludedTitles: [],
  includedTitles: [],
  bigEmployers: [],
});

export function openDatabase(path: string): Database {
  const db = new Database(path, { create: true, strict: true });
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  db.exec(SCHEMA);
  db.query("INSERT OR IGNORE INTO settings (id, paused, preferences) VALUES (1, 1, ?)").run(DEFAULT_PREFERENCES);
  return db;
}
