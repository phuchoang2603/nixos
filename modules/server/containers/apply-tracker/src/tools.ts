import type { Database } from "bun:sqlite";
import { discover } from "./discovery.ts";
import {
  addJob,
  annotateJob,
  claimJobs,
  discardJob,
  markApplicationUncertain,
  releaseJob,
  resolveJob,
  startApplication,
  updateJob,
} from "./jobs.ts";
import {
  dashboard,
  getJobDetail,
  getProfile,
  knownEmails,
  linkEmail,
  linkThread,
  listJobs,
  setExecution,
  setJobDescription,
  setPreferences,
  saveAnswer,
  setProfile,
  statusReport,
} from "./queries.ts";
import { ingestMail } from "./mail.ts";
import { flag, integer, list, object, optional, record, text } from "./schema.ts";
import type { Parser } from "./schema.ts";

export type Tool = {
  description: string;
  input: Parser<unknown>;
  run: (db: Database, input: never) => unknown;
  web: boolean;
};

const tool = <I>(description: string, input: Parser<I>, run: (db: Database, input: I) => unknown, web = false): Tool => ({
  description,
  input: input as Parser<unknown>,
  run: run as Tool["run"],
  web,
});

const id = text(100);
const version = integer(1, Number.MAX_SAFE_INTEGER);
const none = object({});

export const tools: Record<string, Tool> = {
  claim_jobs: tool(
    "Lease the next New jobs to work on, screened and oldest first. A lease lasts 90 minutes and counts one attempt; a job is parked after 3. Pass id to lease one specific New job without counting an attempt. Closes listings posted over 24 hours ago unless the employer is a big one. Returns nothing while execution is paused.",
    object({ limit: optional(integer(1, 10)), id: optional(id) }),
    (db, { limit, id }) => claimJobs(db, { limit: limit ?? 1, id }),
  ),
  release_job: tool(
    "End the lease after an agent run. An Applying job with no recorded outcome becomes Uncertain; a New job is parked in Needs review when park is true or its attempts are used up.",
    object({ id, reason: text(3900), park: optional(flag) }),
    (db, input) => releaseJob(db, input),
  ),
  get_job: tool(
    "Read a job's current state and version before screening and before every write. history: true adds the description, events and linked emails.",
    object({ id, history: optional(flag) }),
    (db, { id, history }) => getJobDetail(db, id, history === true),
  ),
  list_jobs: tool(
    "List jobs by status or company/title search, ordered by id with a cursor. limit defaults to 25, at most 100.",
    object({ status: optional(text(40)), search: optional(text(200)), limit: optional(integer(1, 100)), cursor: optional(text(100)) }),
    (db, { status, search, limit, cursor }) => listJobs(db, { status, search, limit: limit ?? 25, cursor }),
  ),
  start_application: tool(
    "Move a New job with eligibility evidence to Applying, passing screening evidence when the job has none. Refused when the job or the same employer and title already has a submission or an application in progress.",
    object({ id, version, evidence: optional(text(16000)) }),
    (db, input) => startApplication(db, input),
  ),
  update_job: tool(
    "Record screening, closure or a verified submission. Statuses: New, Applying, Needs review, Submitted, OA / Interview, Closed. Resolving an Applying job needs evidence; Submitted also needs resumeReference.",
    object({ id, version, status: text(40), note: text(), evidence: optional(text(16000)), resumeReference: optional(text(2000)) }),
    (db, input) => updateJob(db, input),
  ),
  annotate_job: tool(
    "Record a note and evidence without changing the status, for follow-ups such as an assessment or interview.",
    object({ id, version, note: text(16000), evidence: text(16000) }),
    (db, input) => annotateJob(db, input),
  ),
  mark_application_uncertain: tool(
    "Record an unknown outcome after a browser interruption near submit. The job stays Applying and is never retried automatically.",
    object({ id, version, note: text() }),
    (db, input) => markApplicationUncertain(db, input),
  ),
  set_job_description: tool(
    "Save the employer's job description summary, and optionally its source URL and full text, for a job.",
    object({ id, sourceUrl: optional(text()), summary: text(6000), fullText: optional(text(100000)) }),
    (db, input) => setJobDescription(db, input),
  ),
  link_email: tool(
    "Attach a Gmail message to a job. kind is code, confirmation, assessment, interview, rejection or other; receivedAt is in milliseconds. Safe to repeat.",
    object({ id, messageId: text(100), subject: text(300), sender: text(300), kind: text(40), receivedAt: integer(0, Number.MAX_SAFE_INTEGER) }),
    (db, input) => linkEmail(db, input),
  ),
  known_emails: tool(
    "Which of these Gmail message ids are already linked to a job.",
    object({ messageIds: list(text(100), 200) }),
    (db, { messageIds }) => knownEmails(db, messageIds),
  ),
  ingest_mail: tool(
    "Link new Gmail messages to the single submitted job they are about and move it on: a rejection closes it, an assessment or interview invite moves it to OA / Interview, a confirmation is only linked. Unmatched or ambiguous messages are skipped.",
    object({
      messages: list(object({ messageId: text(100), from: text(300), subject: text(300), date: text(100), snippet: text(1000) }), 200),
    }),
    (db, { messages }) => ingestMail(db, messages),
  ),
  link_thread: tool(
    "Record the T3 thread where an agent worked on a job.",
    object({ id, url: text() }),
    (db, input) => linkThread(db, input),
  ),
  add_job: tool(
    "Queue a pasted job link first, as New with eligibility evidence. An existing New or Needs review job is requeued; others are left alone. company and title rename an existing job.",
    object({ url: text(), company: optional(text(200)), title: optional(text(300)) }),
    (db, input) => addJob(db, input),
    true,
  ),
  resolve_job: tool(
    "Mark a Needs review job done (back to New) or an OA / Interview job done (back to Submitted).",
    object({ id }),
    (db, { id }) => resolveJob(db, id),
    true,
  ),
  discard_job: tool("Close a job and remove it from the dashboard.", object({ id }), (db, { id }) => discardJob(db, id), true),
  dashboard: tool("Counts and job rows for the dashboard.", none, (db) => dashboard(db), true),
  get_profile: tool(
    "Read applicant facts. Pass dotted field paths for the current form section; without fields it returns the whole profile.",
    object({ fields: optional(list(text(160), 30)) }),
    (db, { fields }) => {
      if (fields?.some((field) => !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/i.test(field))) throw new Error("Use dotted profile field paths.");
      return getProfile(db, fields);
    },
  ),
  set_profile: tool("Store the private applicant profile. Never include credentials.", object({ profile: record }), (db, { profile }) => setProfile(db, profile)),
  save_answer: tool(
    "Remember Felix's answer to a recurring application question so later forms reuse it. Stored under saved_answers in the profile; question is the generic wording, not the employer's.",
    object({ question: text(300), answer: text(2000) }),
    (db, input) => saveAnswer(db, input),
  ),
  set_preferences: tool(
    "Update discovery filters and the big-employer list. Filters only prefilter candidates; the agent still screens eligibility and US location. A stale listing (posted over 24 hours ago) is closed at claim time unless its employer is in bigEmployers.",
    object({
      years: list(integer(2026, 2100), 5),
      excludedCompanies: list(text(100), 100),
      excludedTitles: list(text(100), 100),
      includedTitles: list(text(100), 100),
      bigEmployers: list(text(100), 500),
    }),
    (db, input) => {
      if (!input.years.length) throw new Error("Choose at least one internship year.");
      return setPreferences(db, input);
    },
  ),
  set_execution: tool("Resume (true) or pause (false) claiming and starting applications.", object({ enabled: flag }), (db, { enabled }) => setExecution(db, enabled)),
  discover_jobs: tool(
    "Fetch the SimplifyJobs feed now and save matching candidates. force skips the ETag check.",
    object({ force: optional(flag) }),
    (db, { force }) => discover(db, force === true),
  ),
  status: tool("Counts per status, pause state, discovery preferences and the last discovery run.", none, (db) => statusReport(db)),
};
