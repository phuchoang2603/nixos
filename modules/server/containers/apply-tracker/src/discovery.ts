import type { Database } from "bun:sqlite";
import { canonicalUrl, matchListing, parseListing } from "./domain.ts";
import { saveListing } from "./jobs.ts";
import { settings } from "./store.ts";

const FEED_URL = "https://raw.githubusercontent.com/SimplifyJobs/Summer2027-Internships/dev/.github/scripts/listings.json";
const BATCH = 50;

let running = false;

const meta = (db: Database, key: string) => (db.query("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | null)?.value ?? null;
const setMeta = (db: Database, key: string, value: string) =>
  db.query("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(key, value);

export async function discover(db: Database, force: boolean) {
  if (running) throw new Error("Discovery is already running.");
  running = true;
  const startedAt = Date.now();
  const stats = { scanned: 0, matched: 0, inserted: 0, refreshed: 0, unchanged: false };
  try {
    const etag = meta(db, "feed-etag");
    const response = await fetch(FEED_URL, {
      headers: !force && etag ? { "If-None-Match": etag } : {},
      signal: AbortSignal.timeout(90_000),
    });
    if (response.status === 304) {
      stats.unchanged = true;
    } else {
      if (!response.ok) throw new Error(`Discovery source returned HTTP ${response.status}.`);
      const body: unknown = await response.json();
      if (!Array.isArray(body) || !body.length || body.length > 100_000) throw new Error("Discovery source returned an invalid or empty listing collection.");
      const { preferences } = settings(db);
      const tracked = new Set((db.query("SELECT source_id FROM jobs WHERE source_id IS NOT NULL").all() as { source_id: string }[]).map((row) => row.source_id));
      const listings = body
        .map(parseListing)
        .map((listing) => ({ listing, reason: matchListing(listing, preferences) }))
        .filter(({ listing, reason }) => reason !== null || tracked.has(listing.id));
      for (const { listing } of listings) canonicalUrl(listing.url);
      stats.scanned = body.length;
      const save = db.transaction((batch: typeof listings) => {
        for (const { listing, reason } of batch) {
          if (reason) stats.matched++;
          const result = saveListing(db, listing, reason, Date.now());
          if (result === "inserted") stats.inserted++;
          if (result === "refreshed") stats.refreshed++;
        }
      });
      for (let offset = 0; offset < listings.length; offset += BATCH) save(listings.slice(offset, offset + BATCH));
      const next = response.headers.get("etag");
      if (next) setMeta(db, "feed-etag", next);
    }
    setMeta(db, "discovery", JSON.stringify({ ...stats, ok: true, startedAt, finishedAt: Date.now() }));
    return stats;
  } catch (error) {
    setMeta(db, "discovery", JSON.stringify({ ...stats, ok: false, error: error instanceof Error ? error.message.slice(0, 500) : "Discovery failed.", startedAt, finishedAt: Date.now() }));
    throw error;
  } finally {
    running = false;
  }
}
