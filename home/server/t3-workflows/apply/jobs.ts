import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { PROJECT } from "./config.ts";
import { runAgent, task } from "./agents.ts";
import { tracker } from "./tracker.ts";

const { step } = T3;

export const Job = Schema.Struct({
  id: Schema.String,
  company: Schema.String,
  title: Schema.String,
  url: Schema.String,
  version: Schema.Number,
  attempts: Schema.Number,
});
const Outcome = Schema.Struct({
  outcome: Schema.Literals(["submitted", "closed", "uncertain", "skipped", "dry_run"]),
  note: Schema.String,
});
const Thread = Schema.NullOr(Schema.Struct({ threadId: Schema.String }));

const threadUrlPrefix = () => `https://app.t3.codes/${readFileSync(join(homedir(), ".t3/userdata/environment-id"), "utf8").trim()}/`;

const priorThread = async (id) => {
  const { job } = await tracker("get_job", { id });
  const prefix = threadUrlPrefix();
  if (!job.thread_url?.startsWith(prefix)) return null;
  const threadId = job.thread_url.slice(prefix.length);
  return /^workflow:[0-9a-f]{64}$/.test(threadId) ? { threadId } : null;
};

// NOTE: an unreadable tracker counts as worked so a failed read never hands a possibly applied job to another agent.
const jobWorked = (job, dryRun) => () =>
  dryRun
    ? Promise.resolve(true)
    : tracker("get_job", { id: job.id }).then(
        ({ job: current }) => current.version !== job.version,
        () => true,
      );

const GONE = new Set([404, 410]);

const postingStatus = (url) =>
  fetch(url, { headers: { "user-agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(20000) }).then(
    (response) => (GONE.has(response.status) ? response.status : null),
    () => null,
  );

const closeIfGone = (job) => async () => {
  const status = await postingStatus(job.url);
  if (status === null) return false;
  await tracker("update_job", { id: job.id, version: job.version, status: "Closed", note: `dead: posting returned HTTP ${status}`, evidence: `GET ${job.url} returned HTTP ${status}.` });
  return true;
};

const applyBrief = (job, dryRun) =>
  [
    `Use the \`apply\` skill (read .agents/skills/apply/SKILL.md first) for exactly one job: ${job.id} (${job.company}, ${job.title}), tracker version ${job.version}.`,
    ...(dryRun ? ["DRY RUN: screen and prepare, fill the application up to its review page and stop without submitting."] : []),
    "When you finish, submit your result with the outcome and a one-line note.",
  ].join("\n");

export const runJob = (job, dryRun) =>
  Effect.gen(function* () {
    if (!dryRun) {
      const gone = yield* step.try(`alive-${job.id}`, { returns: Schema.Boolean }, task(closeIfGone(job)));
      if (gone.outcome === "done" && gone.value) return false;
    }
    const prior = yield* step.try(`thread-${job.id}`, { returns: Thread }, task(() => priorThread(job.id)));
    const thread = prior.outcome === "done" ? prior.value : null;
    const { result, settled } = yield* runAgent(
      `job-${job.id}`,
      { project: PROJECT, title: `${job.company}: ${job.title}`.slice(0, 80), brief: applyBrief(job, dryRun), returns: Outcome, runtimeMode: "full-access", timeout: "40 minutes" },
      { worked: jobWorked(job, dryRun), thread },
    );
    if (result.thread && result.thread.threadId !== thread?.threadId && (settled || !thread)) {
      yield* step.try(
        `link-${job.id}`,
        { returns: Schema.Boolean },
        task(async () => Boolean(await tracker("link_thread", { id: job.id, url: threadUrlPrefix() + result.thread.threadId }))),
      );
    }
    const failed = result.outcome === "failed";
    const reason = (failed ? `agent failed: ${String(result.reason ?? "unknown")}` : result.value.note).slice(0, 3900) || "no note";
    const park = !failed && !dryRun && settled && result.value.outcome === "skipped";
    yield* step.try(
      `release-${job.id}`,
      { returns: Schema.Boolean },
      task(async () => Boolean(await tracker("release_job", { id: job.id, reason, park }))),
    );
    return failed || !settled;
  });
