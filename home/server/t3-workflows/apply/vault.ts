import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { VAULT_CREDENTIALS, VAULT_SERVER } from "./config.ts";
import { exec } from "./shell.ts";

const runBitwarden = (args, env) =>
  exec("bw", args, { env, timeout: 30000 }).then(
    (stdout) => stdout.trim(),
    (error) => {
      const authenticationFailed = /\b401\b|unauthorized|invalid_grant|invalid refresh token|not logged in/i.test(error.stderr ?? "");
      throw Object.assign(new Error(`Bitwarden ${args[0]} failed`), { authenticationFailed });
    },
  );

const readPrivateFile = (file) => {
  const stat = statSync(file);
  if (!stat.isFile() || stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0) {
    throw new Error("Vault file must be private and owned by the workflow user");
  }
  return readFileSync(file, "utf8");
};

const sameServer = (state) => state.serverUrl?.replace(/\/$/, "") === VAULT_SERVER;

export const syncVault = async () => {
  const runtime = process.env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid()}`;
  const sessionFile = join(runtime, "apply-vault-session");
  const env = { ...process.env, BITWARDENCLI_APPDATA_DIR: join(homedir(), ".config/bitwarden-applications"), BW_SESSION: "" };
  const status = async (sessionEnv) => JSON.parse(await runBitwarden(["status"], sessionEnv));
  const syncUnlocked = async (sessionEnv) => {
    const state = await status(sessionEnv);
    if (state.status !== "unlocked" || !sameServer(state)) throw new Error("Bitwarden vault is locked or configured for another server");
    await runBitwarden(["sync"], sessionEnv);
  };

  if (existsSync(sessionFile)) {
    const session = readPrivateFile(sessionFile).trim();
    const reused = await syncUnlocked({ ...env, BW_SESSION: session }).then(() => true, () => false);
    if (reused) return true;
  }

  const { clientId, clientSecret, password } = JSON.parse(readPrivateFile(VAULT_CREDENTIALS));
  if (![clientId, clientSecret, password].every((value) => typeof value === "string" && value.length > 0)) {
    throw new Error("Bitwarden recovery credentials are incomplete");
  }
  const login = async () => {
    await runBitwarden(["config", "server", VAULT_SERVER], env);
    await runBitwarden(["login", "--apikey"], { ...env, BW_CLIENTID: clientId, BW_CLIENTSECRET: clientSecret });
  };
  const unlock = async () => {
    const session = await runBitwarden(["unlock", "--raw", "--passwordenv", "BW_PASSWORD"], { ...env, BW_PASSWORD: password });
    if (!session) throw new Error("Bitwarden did not return an unlock session");
    await syncUnlocked({ ...env, BW_SESSION: session });
    return session;
  };

  const state = await status(env);
  if (state.status === "unauthenticated") {
    await login();
  } else if (!sameServer(state)) {
    throw new Error("Bitwarden is signed in to another server");
  }
  const session = await unlock().catch(async (error) => {
    if (state.status === "unauthenticated" || !error.authenticationFailed) throw error;
    await runBitwarden(["logout"], env);
    await login();
    return unlock();
  });

  const temp = mkdtempSync(join(runtime, "apply-vault-"));
  try {
    const pending = join(temp, "session");
    writeFileSync(pending, session + "\n", { mode: 0o600, flag: "wx" });
    renameSync(pending, sessionFile);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  return true;
};
