import { JOB_BUDGET_MS, MODELS } from "./config.ts";

const { step, agent } = T3;

export const task = (run) => Effect.tryPromise({ try: run, catch: (error) => error });

const clock = (name) => step(name, { returns: Schema.Number }, Effect.sync(() => Date.now()));

// NOTE: an agent that reports any outcome without writing to the tracker did no work (for example it lacked the browser tools), so the next model gets the job.
// NOTE: a retry is safe because the apply skill stops on any job that is no longer New, so work an earlier agent started is never repeated.
export const runAgent = (name, { brief, returns, timeout, ...launch }, { worked, thread }) =>
  Effect.gen(function* () {
    const attempts = MODELS.map((model, index) => ({
      label: index === 0 ? name : `${name}-${model.instanceId}`,
      target: { ...launch, model },
    }));
    if (thread) attempts.unshift({ label: `${name}-continue`, target: { thread } });
    const started = yield* clock(`${name}-started`);
    let result = null;
    let settled = false;
    for (const { label, target } of attempts) {
      if (result && (yield* clock(`${label}-clock`)) - started > JOB_BUDGET_MS) break;
      result = yield* agent.try(label, { brief, returns, timeout, ...target });
      if (result.outcome === "failed") continue;
      settled = worked ? yield* step(`worked-${label}`, { returns: Schema.Boolean }, task(worked)) : true;
      if (settled) break;
    }
    return { result, settled };
  });
