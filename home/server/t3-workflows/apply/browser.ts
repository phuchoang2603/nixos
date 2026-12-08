import { setTimeout as delay } from "node:timers/promises";
import { CHROME_VERSION_URL } from "./config.ts";

export const waitForBrowser = async () => {
  const deadline = Date.now() + 5 * 60 * 1000;
  while (Date.now() < deadline) {
    const ready = await fetch(CHROME_VERSION_URL, { signal: AbortSignal.timeout(2000) })
      .then(async (response) => response.ok && Boolean((await response.json()).webSocketDebuggerUrl))
      .catch(() => false);
    if (ready) return true;
    await delay(5000);
  }
  return false;
};
