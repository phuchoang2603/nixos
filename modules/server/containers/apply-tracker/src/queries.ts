import type { Database } from "bun:sqlite";
import { boundedText, canonicalUrl, statuses } from "./domain.ts";
import type { Preferences } from "./domain.ts";
import { FIRECRAWL_DISCOVERY_KEY } from "./firecrawl-discovery.ts";
import { CLAIMABLE } from "./jobs.ts";
import { getJob, meta, publicJob, settings } from "./store.ts";
import type { JobRow } from "./store.ts";

type Email = { message_id: string; subject: string; sender: string; kind: string; received_at: number };

export function getJobDetail(db: Database, id: string, history: boolean) {
  const row = getJob(db, id);
  const job = publicJob(row);
  if (!history) {
    return {
      job: {
        id: job.id,
        url: job.url,
        company: job.company,
        title: job.title,
        locations: job.locations,
        terms: job.terms,
        sponsorship: job.sponsorship,
        status: job.status,
        note: job.note.slice(0, 600),
        eligibility_evidence: job.eligibility_evidence,
        outcome: job.outcome,
        thread_url: job.thread_url,
        posted_at: job.posted_at,
        attempts: job.attempts,
        created_at: job.created_at,
        version: job.version,
      },
      paused: settings(db).paused,
    };
  }
  return {
    job,
    description: db.query("SELECT source_url, summary, full_text, saved_at FROM job_descriptions WHERE job_id = ?").get(id),
    events: db.query("SELECT status, note, evidence, created_at FROM job_events WHERE job_id = ? ORDER BY id DESC LIMIT 100").all(id),
    emails: db.query("SELECT message_id, subject, sender, kind, received_at FROM job_emails WHERE job_id = ? ORDER BY received_at DESC").all(id),
    paused: settings(db).paused,
  };
}

export function listJobs(db: Database, input: { status?: string; search?: string; limit: number; cursor?: string }) {
  const clauses = ["id > ?"];
  const bindings: (string | number)[] = [input.cursor ?? ""];
  if (input.status !== undefined) {
    if (!statuses.includes(input.status as (typeof statuses)[number])) throw new Error("Unknown application status.");
    clauses.push("status = ?");
    bindings.push(input.status);
  }
  if (input.search !== undefined) {
    const needle = input.search.toLowerCase();
    clauses.push("(instr(lower(company), ?) > 0 OR instr(lower(title), ?) > 0)");
    bindings.push(needle, needle);
  }
  const rows = db.query(`SELECT * FROM jobs WHERE ${clauses.join(" AND ")} ORDER BY id LIMIT ?`).all(...bindings, input.limit + 1) as JobRow[];
  const page = rows.slice(0, input.limit);
  return { items: page.map(publicJob), nextCursor: rows.length > input.limit ? page.at(-1)!.id : null };
}

export function dashboard(db: Database) {
  const rows = db.query("SELECT * FROM jobs ORDER BY updated_at DESC").all() as JobRow[];
  const emails = new Map<string, Email[]>();
  for (const email of db.query("SELECT job_id, message_id, subject, sender, kind, received_at FROM job_emails ORDER BY received_at DESC").all() as (Email & { job_id: string })[]) {
    emails.set(email.job_id, [...(emails.get(email.job_id) ?? []), email]);
  }
  return {
    counts: db.query("SELECT status, count(*) AS count FROM jobs GROUP BY status").all(),
    rows: rows.map((row) => ({
      id: row.id,
      company: row.company,
      title: row.title,
      status: row.status,
      outcome: row.outcome ?? "",
      note: row.note,
      url: row.url,
      threadUrl: row.thread_url ?? "",
      postedAt: row.posted_at ?? 0,
      emails: (emails.get(row.id) ?? []).map((email) => ({
        messageId: email.message_id,
        subject: email.subject,
        sender: email.sender,
        kind: email.kind,
        receivedAt: email.received_at,
      })),
    })),
  };
}

export function statusReport(db: Database) {
  const last = meta(db, "discovery");
  const firecrawl = meta(db, FIRECRAWL_DISCOVERY_KEY);
  const claimable = db.query(`SELECT count(*) AS count FROM jobs WHERE ${CLAIMABLE}`).get(Date.now()) as { count: number };
  return {
    ...settings(db),
    claimable: claimable.count,
    counts: db.query("SELECT status, count(*) AS count FROM jobs GROUP BY status ORDER BY status").all(),
    discovery: last ? JSON.parse(last) : null,
    firecrawlDiscovery: firecrawl ? JSON.parse(firecrawl) : null,
  };
}

export function linkEmail(db: Database, input: { id: string; messageId: string; subject: string; sender: string; kind: string; receivedAt: number }) {
  getJob(db, input.id);
  db.query(
    `INSERT INTO job_emails (job_id, message_id, subject, sender, kind, received_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (job_id, message_id) DO UPDATE SET subject = excluded.subject, sender = excluded.sender, kind = excluded.kind, received_at = excluded.received_at`,
  ).run(input.id, boundedText(input.messageId, "Message ID", 100), boundedText(input.subject, "Subject", 300), boundedText(input.sender, "Sender", 300), boundedText(input.kind, "Kind", 40), input.receivedAt);
  return { linked: true };
}

export function knownEmails(db: Database, messageIds: string[]): string[] {
  if (!messageIds.length) return [];
  const rows = db.query(`SELECT DISTINCT message_id FROM job_emails WHERE message_id IN (${messageIds.map(() => "?").join(",")})`).all(...messageIds) as { message_id: string }[];
  return rows.map((row) => row.message_id);
}

export function linkThread(db: Database, input: { id: string; url: string }) {
  const url = new URL(input.url);
  if (url.protocol !== "https:") throw new Error("Use an HTTPS thread link.");
  getJob(db, input.id);
  db.query("UPDATE jobs SET thread_url = ? WHERE id = ?").run(url.toString(), input.id);
  return { linked: true };
}

export function setJobDescription(db: Database, input: { id: string; sourceUrl?: string; summary: string; fullText?: string }) {
  getJob(db, input.id);
  const fullText = input.fullText === undefined ? null : boundedText(input.fullText, "Employer job description", 100000);
  const sourceUrl = input.sourceUrl === undefined ? null : canonicalUrl(input.sourceUrl);
  db.query(
    `INSERT INTO job_descriptions (job_id, source_url, summary, full_text, saved_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (job_id) DO UPDATE SET source_url = excluded.source_url, summary = excluded.summary, full_text = excluded.full_text, saved_at = excluded.saved_at`,
  ).run(input.id, sourceUrl, boundedText(input.summary, "JD summary", 6000), fullText, Date.now());
  return { saved: true };
}

export function getProfile(db: Database, fields?: string[]) {
  const row = db.query("SELECT data, updated_at FROM profile WHERE id = 1").get() as { data: string; updated_at: number } | null;
  if (!row) return null;
  const profile: unknown = JSON.parse(row.data);
  if (fields === undefined) return { profile, updatedAt: row.updated_at };
  return {
    profile: Object.fromEntries(
      fields.flatMap((field) => {
        let value = profile;
        for (const key of field.split(".")) {
          if (!value || typeof value !== "object" || !Object.hasOwn(value, key)) return [];
          value = (value as Record<string, unknown>)[key];
        }
        return [[field, value]];
      }),
    ),
    updatedAt: row.updated_at,
  };
}

export function setProfile(db: Database, profile: Record<string, unknown>) {
  const data = JSON.stringify(profile);
  if (data.length > 64000) throw new Error("Profile too large.");
  db.query("INSERT INTO profile (id, data, updated_at) VALUES (1, ?, ?) ON CONFLICT (id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at").run(data, Date.now());
  return { saved: true };
}

export function saveAnswer(db: Database, input: { question: string; answer: string }) {
  const row = db.query("SELECT data FROM profile WHERE id = 1").get() as { data: string } | null;
  const profile = row ? (JSON.parse(row.data) as Record<string, unknown>) : {};
  const saved = { ...((profile.saved_answers as Record<string, string> | undefined) ?? {}), [input.question.trim()]: input.answer.trim() };
  return setProfile(db, { ...profile, saved_answers: saved });
}

export function setPreferences(db: Database, preferences: Preferences) {
  db.query("UPDATE settings SET preferences = ? WHERE id = 1").run(JSON.stringify(preferences));
  db.query("DELETE FROM meta WHERE key = 'feed-etag'").run();
  return settings(db);
}

export function setExecution(db: Database, enabled: boolean) {
  db.query("UPDATE settings SET paused = ? WHERE id = 1").run(enabled ? 0 : 1);
  return settings(db);
}
