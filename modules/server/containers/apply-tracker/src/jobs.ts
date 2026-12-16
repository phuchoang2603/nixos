import type { Database } from "bun:sqlite";
import { atsPosting } from "./ats.ts";
import {
  KEEP_NOTE_PREFIX,
  LEASE_MS,
  MAX_ATTEMPTS,
  PASTED_EVIDENCE,
  PASTED_PREFIX,
  boundedText,
  canonicalUrl,
  staleListing,
  statuses,
  transitions,
} from "./domain.ts";
import type { Listing, Status } from "./domain.ts";
import { change, getJob, logEvent, publicJob, requireVersion, settings } from "./store.ts";
import type { JobRow } from "./store.ts";

const statusOf = (value: string): Status => {
  if (!statuses.includes(value as Status)) throw new Error("Unknown application status.");
  return value as Status;
};

const isPasted = (row: JobRow) => row.eligibility_evidence?.startsWith(PASTED_PREFIX) === true;

export const CLAIMABLE = `status = 'New' AND source_active = 1 AND attempts < ${MAX_ATTEMPTS} AND (lease_until IS NULL OR lease_until < ?)`;

export function claimJobs(db: Database, input: { limit: number; id?: string }, now = Date.now()) {
  return db.transaction(() => {
    const { paused, preferences } = settings(db);
    if (paused) return [];
    const manual = input.id !== undefined;
    const candidates = (
      manual
        ? db.query("SELECT * FROM jobs WHERE id = ? AND status = 'New' AND (lease_until IS NULL OR lease_until < ?)").all(input.id!, now)
        : db.query(`SELECT * FROM jobs WHERE ${CLAIMABLE} ORDER BY eligibility_evidence IS NULL, created_at, id`).all(now)
    ) as JobRow[];
    const rows: JobRow[] = [];
    for (const row of candidates) {
      if (rows.length === input.limit) break;
      if (!manual && !isPasted(row) && !row.note.startsWith(KEEP_NOTE_PREFIX) && staleListing(row.posted_at, row.company, preferences, now)) {
        closeStale(db, row, now);
      } else {
        rows.push(row);
      }
    }
    const lease = db.query(`UPDATE jobs SET lease_until = ?, attempts = attempts + ? WHERE id = ?`);
    return rows.map((row) => {
      lease.run(now + LEASE_MS, manual ? 0 : 1, row.id);
      return {
        id: row.id,
        company: row.company,
        title: row.title,
        url: row.url,
        version: row.version,
        attempts: row.attempts + (manual ? 0 : 1),
      };
    });
  })();
}

function closeStale(db: Database, row: JobRow, now: number) {
  const note = "stale: not applied within a day";
  change(db, row.id, { status: "Closed", note, lease_until: null }, now);
  logEvent(db, row.id, "Closed", note, `Posted ${new Date(row.posted_at! * 1000).toISOString()}.`, now);
}

function markUncertain(db: Database, row: JobRow, note: string, now: number) {
  change(db, row.id, { outcome: "Uncertain", note }, now);
  logEvent(db, row.id, "Applying", `Outcome uncertain: ${note}`, null, now);
}

function park(db: Database, row: JobRow, reason: string, now: number) {
  change(db, row.id, { status: "Needs review", note: `Parked: ${reason}`, lease_until: null }, now);
  logEvent(db, row.id, "Needs review", `Parked: ${reason}`, `The agent could not finish this job: ${reason}`, now);
}

export function releaseJob(db: Database, input: { id: string; reason: string; park?: boolean }, now = Date.now()) {
  const reason = boundedText(input.reason, "Reason", 3900);
  return db.transaction(() => {
    const row = getJob(db, input.id);
    db.query("UPDATE jobs SET lease_until = NULL WHERE id = ?").run(row.id);
    if (row.status === "Applying" && row.outcome !== "Uncertain") {
      markUncertain(db, row, `The agent ended before recording the outcome (${reason}). Verify the employer portal before retrying.`, now);
    } else if (row.status === "New" && (input.park === true || row.attempts >= MAX_ATTEMPTS)) {
      park(db, row, input.park === true ? reason : `${reason} (gave up after ${row.attempts} attempts)`, now);
    }
    return publicJob(getJob(db, row.id));
  })();
}

export function startApplication(db: Database, input: { id: string; version: number; evidence?: string }, now = Date.now()) {
  return db.transaction(() => {
    if (settings(db).paused) throw new Error("Application execution is paused.");
    const row = getJob(db, input.id);
    requireVersion(row, input.version);
    const evidence = input.evidence === undefined ? row.eligibility_evidence : boundedText(input.evidence, "Evidence", 16000);
    if (row.status === "Applying") throw new Error("This job already has an application in progress.");
    if (row.status !== "New" || !evidence) throw new Error("Only a New job with eligibility evidence can be started.");
    const submitted = db.query("SELECT count(*) AS count FROM job_events WHERE job_id = ? AND status = 'Submitted'").get(row.id) as { count: number };
    if (submitted.count || row.submission_evidence || row.outcome === "Submitted") {
      throw new Error("This job already has a submission on record; do not apply again.");
    }
    const twin = db
      .query(
        `SELECT id FROM jobs
         WHERE id != ? AND lower(company) = lower(?) AND lower(title) = lower(?) AND status IN ('Applying', 'Submitted', 'OA / Interview')`,
      )
      .get(row.id, row.company, row.title);
    if (twin) throw new Error("Another job with the same employer and title is already applied to or in progress.");
    change(db, row.id, { status: "Applying", eligibility_evidence: evidence, outcome: "In progress" }, now);
    logEvent(db, row.id, "Applying", "Started the application.", null, now);
    return publicJob(getJob(db, row.id));
  })();
}

export function markApplicationUncertain(db: Database, input: { id: string; version: number; note: string }, now = Date.now()) {
  const note = boundedText(input.note, "Reason");
  return db.transaction(() => {
    const row = getJob(db, input.id);
    requireVersion(row, input.version);
    if (row.status !== "Applying") throw new Error("Only an active application can have an uncertain outcome.");
    markUncertain(db, row, note, now);
    return publicJob(getJob(db, row.id));
  })();
}

export type Update = { id: string; version: number; status: string; note: string; evidence?: string; resumeReference?: string };

export function updateJob(db: Database, input: Update, now = Date.now()) {
  const status = statusOf(input.status);
  const note = boundedText(input.note, "Reason");
  const evidence = input.evidence === undefined ? null : boundedText(input.evidence, "Evidence", 16000);
  const resume = input.resumeReference === undefined ? null : boundedText(input.resumeReference, "Resume reference", 2000);
  return db.transaction(() => {
    const row = getJob(db, input.id);
    requireVersion(row, input.version);
    const before = statusOf(row.status);
    if (!transitions[before].includes(status)) {
      throw new Error(`Cannot move ${before} to ${status}. Use start_application to start an application.`);
    }
    if (before === "New" && status === "Needs review" && !evidence) throw new Error("Parking a job during screening requires evidence of the blocker.");
    if (before === "Applying" && !evidence) {
      throw new Error("Resolve an active application only with evidence of submission or evidence that it was not submitted. Use mark_application_uncertain if the outcome is unknown.");
    }
    if (before === "Applying" && status === "New" && row.outcome === "Uncertain") {
      throw new Error("Reconcile the uncertain outcome before requeuing an application.");
    }
    const firstSubmission = status === "Submitted" && before !== "OA / Interview";
    if (firstSubmission && (!evidence || !resume)) throw new Error("Submitted requires confirmation evidence and the resume reference used.");
    change(
      db,
      row.id,
      {
        status,
        note,
        submission_evidence: firstSubmission ? evidence : row.submission_evidence,
        resume_reference: resume ?? row.resume_reference,
        outcome: before === "Applying" ? (status === "Submitted" ? "Submitted" : "Not submitted") : row.outcome,
        lease_until: null,
        ...(status === "New" && before !== "Applying" ? { attempts: 0 } : {}),
      },
      now,
    );
    logEvent(db, row.id, status, note, evidence, now);
    return publicJob(getJob(db, row.id));
  })();
}

export function annotateJob(db: Database, input: { id: string; version: number; note: string; evidence: string }, now = Date.now()) {
  const note = boundedText(input.note, "Update", 16000);
  const evidence = boundedText(input.evidence, "Evidence", 16000);
  return db.transaction(() => {
    const row = getJob(db, input.id);
    requireVersion(row, input.version);
    change(db, row.id, { note }, now);
    logEvent(db, row.id, row.status, note, evidence, now);
    return publicJob(getJob(db, row.id));
  })();
}

export function addJob(db: Database, input: { url: string; company?: string; title?: string }, now = Date.now()) {
  const url = canonicalUrl(input.url);
  return db.transaction(() => {
    const found = db.query("SELECT * FROM jobs WHERE url = ?").get(url) as JobRow | null;
    if (found) {
      const company = input.company === undefined ? found.company : boundedText(input.company, "Company", 200);
      const title = input.title === undefined ? found.title : boundedText(input.title, "Title", 300);
      const requeue = ["New", "Needs review"].includes(found.status) && !found.submission_evidence;
      if (!requeue && company === found.company && title === found.title) return { added: false, job: publicJob(found) };
      if (requeue) {
        const note = "Manual: queued from a pasted link.";
        change(db, found.id, { company, title, status: "New", source_active: 1, note, eligibility_evidence: PASTED_EVIDENCE, attempts: 0, lease_until: null }, now);
        logEvent(db, found.id, "New", note, PASTED_EVIDENCE, now);
      } else {
        change(db, found.id, { company, title }, now);
      }
      return { added: false, job: publicJob(getJob(db, found.id)) };
    }
    const id = crypto.randomUUID();
    const company = boundedText(input.company ?? new URL(url).hostname.replace(/^www\./, ""), "Company", 200);
    const title = boundedText(input.title ?? "Pasted job", "Title", 300);
    const note = "Manual: queued from a pasted link.";
    db.query(
      "INSERT INTO jobs (id, url, company, title, note, eligibility_evidence, source_updated_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(id, url, company, title, note, PASTED_EVIDENCE, now, now, now);
    logEvent(db, id, "New", note, PASTED_EVIDENCE, now);
    return { added: true, job: publicJob(getJob(db, id)) };
  })();
}

export function resolveJob(db: Database, id: string, now = Date.now()) {
  return db.transaction(() => {
    const row = getJob(db, id);
    const next = row.status === "OA / Interview" ? "Submitted" : row.status === "Needs review" ? "New" : null;
    if (!next) throw new Error("Only a job in Needs review or OA / Interview can be marked done.");
    change(db, id, { status: next, ...(next === "New" ? { attempts: 0, lease_until: null } : {}) }, now);
    logEvent(db, id, next, "Marked done from the dashboard.", "Marked done by Felix from the dashboard.", now);
    return publicJob(getJob(db, id));
  })();
}

export function discardJob(db: Database, id: string, now = Date.now()) {
  const row = getJob(db, id);
  return updateJob(db, { id, version: row.version, status: "Closed", note: "Removed from the dashboard.", evidence: "Removed by Felix from the dashboard." }, now);
}

export function saveListing(db: Database, listing: Omit<Listing, "id"> & { id: string | null }, reason: string | null, now: number): "inserted" | "refreshed" | "skipped" {
  const url = canonicalUrl(listing.url);
  const bySource = listing.id === null ? null : db.query("SELECT * FROM jobs WHERE source_id = ?").get(listing.id) as JobRow | null;
  const exactUrl = db.query("SELECT * FROM jobs WHERE url = ?").get(url) as JobRow | null;
  const atsUrl = bySource || exactUrl ? null : atsPosting(url)?.url;
  const byUrl = exactUrl ?? (atsUrl && atsUrl !== url
    ? db.query("SELECT * FROM jobs WHERE url = ? AND source_id IS NULL").get(atsUrl) as JobRow | null
    : null);
  if (bySource && byUrl && bySource.id !== byUrl.id) {
    throw new Error("Conflicting source identity and application URL; reconcile before continuing discovery.");
  }
  const existing = bySource ?? byUrl;
  if (existing && listing.id === null) return "skipped";
  const columns = {
    url,
    company: listing.company_name,
    title: listing.title,
    locations: JSON.stringify(listing.locations),
    terms: JSON.stringify(listing.terms),
    sponsorship: listing.sponsorship,
    source_active: listing.active ? 1 : 0,
  };
  if (!existing) {
    if (!reason) return "skipped";
    const id = crypto.randomUUID();
    db.query(
      `INSERT INTO jobs (id, url, source_id, company, title, locations, terms, sponsorship, source_active, source_updated_at, posted_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, url, listing.id, columns.company, columns.title, columns.locations, columns.terms, columns.sponsorship, columns.source_active, listing.date_updated, listing.date_posted, now, now);
    logEvent(db, id, "New", `Discovered. ${reason}`, null, now);
    return "inserted";
  }
  if (existing.source_id === null) db.query("UPDATE jobs SET source_id = ? WHERE id = ?").run(listing.id, existing.id);
  if (listing.date_posted !== null && existing.posted_at !== listing.date_posted) {
    db.query("UPDATE jobs SET posted_at = ? WHERE id = ?").run(listing.date_posted, existing.id);
  }
  if (existing.source_updated_at <= listing.date_updated) {
    const changed = Object.entries(columns).some(([key, value]) => existing[key as keyof JobRow] !== value);
    db.query("UPDATE jobs SET source_updated_at = ? WHERE id = ?").run(listing.date_updated, existing.id);
    if (changed) {
      const rescreen = existing.status === "New" && existing.eligibility_evidence !== null && !isPasted(existing);
      change(db, existing.id, { ...columns, ...(rescreen ? { eligibility_evidence: null } : {}) }, now);
      if (rescreen) logEvent(db, existing.id, "New", "Listing changed; screen employer eligibility again.", null, now);
    }
  }
  return "refreshed";
}
