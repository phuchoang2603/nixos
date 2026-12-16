import { chmodSync, rmSync } from "node:fs";
import { openDatabase } from "./db.ts";
import { discover } from "./discovery.ts";
import { discoverFirecrawl } from "./firecrawl-discovery.ts";
import { tools } from "./tools.ts";
import type { Tool } from "./tools.ts";

const DB_PATH = process.env.DB_PATH ?? "/data/tracker.db";
const API_SOCKET = process.env.API_SOCKET ?? "/run/apply-tracker/api.sock";
const WEB_PORT = Number(process.env.WEB_PORT ?? 8791);
const DISCOVERY_INTERVAL_MS = 2 * 60 * 60 * 1000;

const db = openDatabase(DB_PATH);
const page = Bun.file(new URL("./dashboard.html", import.meta.url));

const json = (body: unknown, status = 200) => Response.json(body, { status });

async function run(name: string, request: Request, allowed: (tool: Tool) => boolean) {
  const tool = tools[name];
  if (!tool || !allowed(tool)) return json({ error: "Unknown tool." }, 404);
  try {
    const body: unknown = request.headers.get("content-length") === "0" ? {} : await request.json();
    return json({ result: await tool.run(db, tool.input.parse(body ?? {}, "input") as never) ?? null });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Request failed." }, 400);
  }
}

const route = (request: Request, allowed: (tool: Tool) => boolean) => {
  const { pathname } = new URL(request.url);
  const name = pathname.match(/^\/tools\/([a-z_]+)$/)?.[1];
  if (request.method === "POST" && name) return run(name, request, allowed);
  return undefined;
};

rmSync(API_SOCKET, { force: true });
Bun.serve({
  unix: API_SOCKET,
  fetch(request) {
    const { pathname } = new URL(request.url);
    if (request.method === "GET" && pathname === "/tools") {
      return json(Object.entries(tools).map(([name, tool]) => ({ name, description: tool.description, input: tool.input.signature })));
    }
    return route(request, () => true) ?? json({ error: "Not found." }, 404);
  },
});
// NOTE: the socket is the only write path for agents, and its directory is private to the workflow user, so connecting needs no further auth.
chmodSync(API_SOCKET, 0o666);

Bun.serve({
  port: WEB_PORT,
  fetch(request) {
    const { pathname } = new URL(request.url);
    if (request.method === "GET" && pathname === "/") return new Response(page, { headers: { "content-type": "text/html; charset=utf-8" } });
    return route(request, (tool) => tool.web) ?? json({ error: "Not found." }, 404);
  },
});

const sweep = async () => {
  await discover(db, false).catch((error: unknown) => console.error("discovery failed:", error instanceof Error ? error.message : error));
  await discoverFirecrawl(db);
};
setTimeout(sweep, 5_000);
setInterval(sweep, DISCOVERY_INTERVAL_MS);

const stop = () => {
  db.close();
  process.exit(0);
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
