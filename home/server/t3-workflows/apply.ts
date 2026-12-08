import { waitForBrowser } from "./apply/browser.ts";
import { MAX_JOBS_PER_RUN, PARALLEL_AGENTS, PROJECT } from "./apply/config.ts";
import { runAgent, task } from "./apply/agents.ts";
import { Job, runJob } from "./apply/jobs.ts";
import { MailResult, Message, mailBrief, scanMail } from "./apply/mail.ts";
import { exec } from "./apply/shell.ts";
import { tracker } from "./apply/tracker.ts";
import { syncVault } from "./apply/vault.ts";

const { workflow, step, stop, skip, title, every, store } = T3;

const lastChecked = store.entry("mail/checked-at", Schema.Number);

workflow(
  "apply",
  {
    version: 26,
    payload: Schema.Struct({
      scheduledAt: Schema.String,
      dryRun: Schema.optional(Schema.Boolean),
      jobId: Schema.optional(Schema.String),
    }),
    triggers: [every("20 minutes")],
    concurrency: 1,
  },
  Effect.fn(function* (payload) {
    const stamp = payload.scheduledAt.slice(0, 16);
    yield* title(`Apply ${stamp}`);
    if (payload.dryRun === true && payload.jobId === undefined) return yield* stop("a dry run needs a jobId");

    const mail = payload.jobId === undefined ? yield* step(
      "mail-scan",
      { returns: Schema.Struct({ messages: Schema.Array(Message), checkedAt: Schema.Number }) },
      Effect.gen(function* () {
        const saved = yield* lastChecked.get;
        const since = Option.isSome(saved) ? saved.value : Date.now() - 24 * 3600 * 1000;
        const checkedAt = Date.now();
        return { messages: yield* task(() => scanMail(since)), checkedAt };
      }),
    ) : null;

    const pending = yield* step(
      "pending",
      { returns: Schema.Number },
      task(async () => {
        const report = await tracker("status");
        return report.paused ? 0 : payload.jobId === undefined ? report.claimable : 1;
      }),
    );

    // NOTE: five minutes of overlap so mail arriving mid-scan is never missed; linked mail is skipped anyway.
    const markChecked = mail && step("mail-checked", { returns: Schema.Void }, lastChecked.set(mail.checkedAt - 5 * 60 * 1000));

    if (!mail?.messages.length && pending === 0) {
      if (markChecked) yield* markChecked;
      return yield* skip("nothing to do");
    }

    yield* step.try("sources", { returns: Schema.String }, task(async () => (await exec("git", ["-C", PROJECT, "pull", "--ff-only"], { timeout: 120000 })).trim()));

    if (mail?.messages.length) {
      const { result: sorted } = yield* runAgent(
        "mail",
        { project: PROJECT, title: `Mail: ${mail.messages.length} new`, brief: mailBrief(mail.messages), returns: MailResult, runtimeMode: "full-access", timeout: "30 minutes" },
        {},
      );
      if (sorted.outcome === "failed") return yield* stop("mail agent failed; the same messages are checked again next run");
    }
    if (markChecked) yield* markChecked;

    if (pending === 0) return yield* skip("mail sorted; no jobs to apply to");
    const vault = yield* step.try("vault", { returns: Schema.Boolean }, task(syncVault));
    if (vault.outcome === "failed") return yield* stop("Bitwarden vault recovery failed; applications remain queued");
    const browser = yield* step("browser", { returns: Schema.Boolean }, task(waitForBrowser));
    if (!browser) return yield* stop("Shared Chrome did not become ready; applications remain queued");

    const queue = yield* step(
      "claim",
      { returns: Schema.Array(Job) },
      task(() => tracker("claim_jobs", payload.jobId === undefined ? { limit: MAX_JOBS_PER_RUN } : { id: payload.jobId })),
    );
    if (queue.length === 0) return yield* skip(payload.jobId === undefined ? "no job could be claimed" : "the requested job is not queued");
    yield* title(`Apply ${stamp}: ${queue.length} jobs`);

    const results = yield* Effect.all(
      queue.map((job) => runJob(job, payload.dryRun === true)),
      { concurrency: PARALLEL_AGENTS },
    );
    const failed = results.filter(Boolean).length;
    if (failed === results.length) return yield* stop(`all ${failed} agents failed`);
    return { jobs: queue.length, failed };
  }),
);
