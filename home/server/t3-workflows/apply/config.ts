import { homedir } from "node:os";
import { join } from "node:path";

export const MAX_JOBS_PER_RUN = 3;
export const PARALLEL_AGENTS = 2;
export const JOB_BUDGET_MS = 75 * 60 * 1000;
export const PROJECT = join(homedir(), "repos/resume");
export const CHROME_VERSION_URL = "http://127.0.0.1:9222/json/version";
export const VAULT_SERVER = "https://vaultwarden.phuchoang.sbs";
export const VAULT_CREDENTIALS = "/run/agenix/apply-vault.json";

const AGY_OPTIONS = [{ id: "thought_level", value: "low" }];
export const MODELS = [
  { instanceId: "phucxhoang", model: "gemini-4-hydrogen", options: AGY_OPTIONS },
  { instanceId: "xuanphuca1", model: "gemini-4-hydrogen", options: AGY_OPTIONS },
  { instanceId: "codex", model: "gpt-6.1-terra", options: [{ id: "reasoningEffort", value: "medium" }] },
  // NOTE: the dotted id is served by Kiro through CLIProxyAPI; claude-sonnet-5-5 would bill the Anthropic account.
  { instanceId: "claudeAgent", model: "claude-sonnet-5.5" },
];
