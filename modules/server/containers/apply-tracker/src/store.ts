import type { Database } from "bun:sqlite";
import type { Preferences } from "./domain.ts";

export type JobRow = {
  id: string;
  url: string;
  source_id: string | null;
  company: string;
  title: string;
  locations: string;
  terms: string;
  sponsorship: string;
  source_active: number;
  source_updated_at: number;
  posted_at: number | null;
  status: string;
  note: string;
  eligibility_evidence: string | null;
  submission_evidence: string | null;
  resume_reference: string | null;
  outcome: string | null;
  thread_url: string | null;
  lease_until: number | null;
  attempts: number;
  version: number;
  created_at: number;
  updated_at: number;
};

export type Column = string | number | null;

export const meta = (db: Database, key: string) => (db.query("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | null)?.value ?? null;
export const setMeta = (db: Database, key: string, value: string) =>
  db.query("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(key, value);

export function settings(db: Database) {
  const row = db.query("SELECT paused, preferences FROM settings WHERE id = 1").get() as { paused: number; preferences: string };
  return { paused: row.paused === 1, preferences: { bigEmployers: [], ...JSON.parse(row.preferences) } as Preferences };
}

export function getJob(db: Database, id: string): JobRow {
  const row = db.query("SELECT * FROM jobs WHERE id = ?").get(id) as JobRow | null;
  if (!row) throw new Error("Job not found.");
  return row;
}

export const publicJob = (row: JobRow) => ({
  ...row,
  locations: JSON.parse(row.locations) as string[],
  terms: JSON.parse(row.terms) as string[],
});

export function requireVersion(row: JobRow, version: number) {
  if (row.version !== version) throw new Error("Job changed; read it again before updating.");
}

export function logEvent(db: Database, id: string, status: string, note: string, evidence: string | null, now: number) {
  db.query("INSERT INTO job_events (job_id, status, note, evidence, created_at) VALUES (?, ?, ?, ?, ?)").run(id, status, note, evidence, now);
}

// NOTE: column names come only from this service's own call sites, never from request input.
export function change(db: Database, id: string, columns: Record<string, Column>, now: number) {
  const names = Object.keys(columns);
  db.query(`UPDATE jobs SET ${names.map((name) => `${name} = ?`).join(", ")}, version = version + 1, updated_at = ? WHERE id = ?`).run(
    ...Object.values(columns),
    now,
    id,
  );
}
