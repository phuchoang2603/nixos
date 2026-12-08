import { beforeEach, describe, expect, test } from "bun:test";
import { openDatabase } from "./db.ts";
import { LEASE_MS, MAX_ATTEMPTS } from "./domain.ts";
import type { Listing } from "./domain.ts";
import {
  addJob,
  claimJobs,
  releaseJob,
  saveListing,
  startApplication,
  updateJob,
} from "./jobs.ts";
import { setExecution, statusReport } from "./queries.ts";
import { getJob } from "./store.ts";

let db = openDatabase(":memory:");
beforeEach(() => {
  db = openDatabase(":memory:");
  setExecution(db, true);
});

const HOUR = 3_600_000;
const NOW = 1_800_000_000_000;

const listing = (id: string, overrides: Partial<Listing> = {}): Listing => ({
  id,
  company_name: `Company ${id}`,
  title: "Software Engineer Intern",
  url: `https://jobs.example.com/${id}`,
  active: true,
  terms: ["Summer 2027"],
  locations: ["Austin, TX"],
  degrees: [],
  sponsorship: "Unknown",
  category: "Software",
  date_updated: 1,
  date_posted: null,
  ...overrides,
});

const discovered = (id: string, now = NOW, overrides: Partial<Listing> = {}) => {
  saveListing(db, listing(id, overrides), "match", now);
  return (db.query("SELECT id FROM jobs WHERE source_id = ?").get(id) as { id: string }).id;
};

const screened = (id: string) => db.query("UPDATE jobs SET eligibility_evidence = 'listing is open' WHERE id = ?").run(id);

describe("claim_jobs", () => {
  test("hands out screened jobs first, then the oldest", () => {
    const oldest = discovered("a", NOW);
    const newer = discovered("b", NOW + 1);
    const pasted = addJob(db, { url: "https://jobs.example.com/pasted" }, NOW + 2).job.id;
    expect(claimJobs(db, { limit: 3 }, NOW + 3).map((job) => job.id)).toEqual([pasted, oldest, newer]);
  });

  test("a leased job is not handed out again until the lease expires", () => {
    const id = discovered("a");
    expect(claimJobs(db, { limit: 1 }, NOW)).toHaveLength(1);
    expect(claimJobs(db, { limit: 1 }, NOW + LEASE_MS - 1)).toHaveLength(0);
    expect(claimJobs(db, { limit: 1 }, NOW + LEASE_MS + 1).map((job) => job.id)).toEqual([id]);
  });

  test("a job whose attempts are used up is never claimed again", () => {
    discovered("a");
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      expect(claimJobs(db, { limit: 1 }, NOW + attempt * 2 * LEASE_MS)).toHaveLength(1);
    }
    expect(claimJobs(db, { limit: 1 }, NOW + 10 * LEASE_MS)).toHaveLength(0);
  });

  test("a new database is paused and claims nothing until execution is enabled", () => {
    const fresh = openDatabase(":memory:");
    saveListing(fresh, listing("a"), "match", NOW);
    expect(claimJobs(fresh, { limit: 1 }, NOW)).toHaveLength(0);
    setExecution(fresh, true);
    expect(claimJobs(fresh, { limit: 1 }, NOW)).toHaveLength(1);
  });

  test("claiming a job by id does not use up an attempt", () => {
    const id = discovered("a");
    const [claimed] = claimJobs(db, { limit: 1, id }, NOW);
    expect(claimed?.attempts).toBe(0);
    expect(getJob(db, id).lease_until).not.toBeNull();
  });

  test("a delisted job is skipped", () => {
    discovered("a");
    saveListing(db, listing("a", { active: false, date_updated: 2 }), null, NOW);
    expect(claimJobs(db, { limit: 1 }, NOW)).toHaveLength(0);
  });

  test("flags a listing posted over 24 hours ago unless it was pasted", () => {
    const old = discovered("a", NOW, { date_posted: NOW / 1000 - 48 * 3600 });
    const pasted = addJob(db, { url: "https://jobs.example.com/pasted" }, NOW).job.id;
    db.query("UPDATE jobs SET posted_at = ? WHERE id = ?").run(NOW / 1000 - 48 * 3600, pasted);
    const claimed = Object.fromEntries(claimJobs(db, { limit: 2 }, NOW + HOUR).map((job) => [job.id, job.stalePostedAt]));
    expect(claimed[old]).not.toBeNull();
    expect(claimed[pasted]).toBeNull();
  });
});

describe("status", () => {
  test("counts only jobs that can be claimed right now", () => {
    discovered("a");
    discovered("b");
    claimJobs(db, { limit: 1 }, Date.now());
    expect(statusReport(db).claimable).toBe(1);
  });
});

describe("release_job", () => {
  test("an Applying job with no outcome becomes Uncertain instead of staying stuck", () => {
    const id = discovered("a");
    screened(id);
    claimJobs(db, { limit: 1 }, NOW);
    const started = startApplication(db, { id, version: getJob(db, id).version }, NOW);
    const released = releaseJob(db, { id, reason: "agent crashed" }, NOW);
    expect(started.status).toBe("Applying");
    expect(released.status).toBe("Applying");
    expect(released.outcome).toBe("Uncertain");
    expect(released.lease_until).toBeNull();
  });

  test("parks a New job on request", () => {
    const id = discovered("a");
    claimJobs(db, { limit: 1 }, NOW);
    const released = releaseJob(db, { id, reason: "needs a phone number", park: true }, NOW);
    expect(released.status).toBe("Needs review");
  });

  test("parks a New job once its attempts are used up, and not before", () => {
    const id = discovered("a");
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      claimJobs(db, { limit: 1 }, NOW + attempt * 2 * LEASE_MS);
      const released = releaseJob(db, { id, reason: "no progress" }, NOW);
      expect(released.status).toBe(attempt < MAX_ATTEMPTS ? "New" : "Needs review");
    }
  });

  test("reopening a parked job gives it fresh attempts", () => {
    const id = discovered("a");
    claimJobs(db, { limit: 1 }, NOW);
    releaseJob(db, { id, reason: "blocked", park: true }, NOW);
    updateJob(db, { id, version: getJob(db, id).version, status: "New", note: "Felix fixed it" }, NOW);
    expect(claimJobs(db, { limit: 1 }, NOW + 1)).toHaveLength(1);
    expect(getJob(db, id).attempts).toBe(1);
  });
});

describe("start_application", () => {
  test("refuses a second job with the same employer and title", () => {
    const first = discovered("a", NOW, { company_name: "Acme", title: "Backend Intern" });
    const second = discovered("b", NOW, { company_name: "ACME", title: "backend intern" });
    screened(first);
    screened(second);
    startApplication(db, { id: first, version: getJob(db, first).version }, NOW);
    expect(() => startApplication(db, { id: second, version: getJob(db, second).version }, NOW)).toThrow("same employer and title");
  });

  test("refuses a job that already has a submission", () => {
    const id = discovered("a");
    screened(id);
    startApplication(db, { id, version: getJob(db, id).version }, NOW);
    updateJob(db, { id, version: getJob(db, id).version, status: "Submitted", note: "done", evidence: "confirmation page", resumeReference: "resume.pdf sha256:0" }, NOW);
    updateJob(db, { id, version: getJob(db, id).version, status: "Closed", note: "withdrawn" }, NOW);
    updateJob(db, { id, version: getJob(db, id).version, status: "New", note: "reopened" }, NOW);
    expect(() => startApplication(db, { id, version: getJob(db, id).version }, NOW)).toThrow("submission on record");
  });

  test("rejects a stale version", () => {
    const id = discovered("a");
    screened(id);
    expect(() => startApplication(db, { id, version: 99 }, NOW)).toThrow("read it again");
  });
});

describe("update_job", () => {
  test("Submitted needs evidence and the resume reference", () => {
    const id = discovered("a");
    screened(id);
    startApplication(db, { id, version: getJob(db, id).version }, NOW);
    const submit = (extra: object) => updateJob(db, { id, version: getJob(db, id).version, status: "Submitted", note: "done", ...extra }, NOW);
    expect(() => submit({ evidence: "confirmation page" })).toThrow("resume reference");
    expect(submit({ evidence: "confirmation page", resumeReference: "resume.pdf sha256:0" }).outcome).toBe("Submitted");
  });

  test("a New job cannot jump straight to Submitted", () => {
    const id = discovered("a");
    expect(() => updateJob(db, { id, version: getJob(db, id).version, status: "Submitted", note: "x", evidence: "y", resumeReference: "z" }, NOW)).toThrow("Cannot move");
  });
});

describe("discovery refresh", () => {
  test("a changed listing makes a screened job be screened again", () => {
    const id = discovered("a");
    screened(id);
    saveListing(db, listing("a", { title: "Platform Intern", date_updated: 2 }), "match", NOW);
    const job = getJob(db, id);
    expect(job.title).toBe("Platform Intern");
    expect(job.eligibility_evidence).toBeNull();
  });
});
