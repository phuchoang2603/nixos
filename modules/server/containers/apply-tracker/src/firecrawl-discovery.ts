import type { Database } from "bun:sqlite";
import { atsPosting } from "./ats.ts";
import { hasPhrase, matchListing, staleListing } from "./domain.ts";
import type { Listing } from "./domain.ts";
import { saveListing } from "./jobs.ts";
import { meta, setMeta, settings } from "./store.ts";

export const FIRECRAWL_DISCOVERY_KEY = "firecrawl-discovery";
const DAY = 24 * 60 * 60 * 1000;
const RESULT_LIMIT = 10;
const SEARCH = "https://api.firecrawl.dev/v2/search";
const ATS_DOMAINS = ["job-boards.greenhouse.io", "jobs.ashbyhq.com"];
const ROLE_QUERIES = [
  "(software engineering OR backend OR distributed systems)",
  "(platform OR cloud infrastructure OR DevOps OR site reliability)",
  "(machine learning OR data engineering OR AI engineering)",
];

type Posting = NonNullable<ReturnType<typeof atsPosting>>;
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
type Job = { title: string; company: string; locations: string[]; description: string; published: string };
type GreenhouseJob = {
  id: number;
  title: string;
  company_name: string;
  location: { name: string };
  content: string;
  first_published: string;
};
type AshbyJob = {
  id: string;
  title: string;
  location: string;
  secondaryLocations?: { location: string }[];
  descriptionPlain: string;
  publishedAt: string;
  isListed: boolean;
};

async function readPosting(posting: Posting, request: Fetch): Promise<Job | null> {
  const { provider, board, id } = posting;
  const api = provider === "greenhouse"
    ? `https://boards-api.greenhouse.io/v1/boards/${board}/jobs/${id}`
    : `https://api.ashbyhq.com/posting-api/job-board/${board}`;
  const response = await request(api, { signal: AbortSignal.timeout(10000) });
  if (response.status === 404 || response.status === 410) return null;
  if (!response.ok) throw new Error(`Employer listing lookup returned HTTP ${response.status}.`);
  if (provider === "greenhouse") {
    const job = await response.json() as GreenhouseJob;
    if (String(job.id) !== id) return null;
    return {
      title: job.title, company: job.company_name, locations: [job.location.name],
      description: job.content, published: job.first_published,
    };
  }
  const boardJobs = await response.json() as { jobs: AshbyJob[] };
  const job = boardJobs.jobs.find((candidate) => candidate.id === id && candidate.isListed === true);
  return job ? {
    title: job.title, company: board.replaceAll("-", " "),
    locations: [job.location, ...(job.secondaryLocations ?? []).map(({ location }) => location)],
    description: job.descriptionPlain, published: job.publishedAt,
  } : null;
}

function asListing(job: Job, posting: Posting, years: number[]): (Omit<Listing, "id"> & { id: null }) | null {
  if (!job.company?.trim() || !/\b(intern(?:ship)?|co[- ]?op)\b/i.test(job.title)) return null;
  const description = (job.description ?? "").replace(/<(?:[^>]+)>|&(?:lt|gt|nbsp|#160);/gi, " ").replace(/\s+/g, " ");
  const terms = years.filter((year) => hasPhrase(job.title, String(year)) ||
    new RegExp(`\\b(?:(?:summer|spring|fall|winter) ${year}|${year} (?:summer|spring|fall|winter))\\b`, "i").test(description));
  const published = Date.parse(job.published);
  return {
    id: null, company_name: job.company, title: job.title, url: posting.url, active: true,
    terms: terms.map(String), locations: job.locations.filter(Boolean), degrees: [], sponsorship: "Unknown",
    category: "", date_updated: 0, date_posted: Number.isFinite(published) ? Math.floor(published / 1000) : null,
  };
}

function seenPostings(db: Database) {
  const rows = db.query("SELECT url FROM jobs").all() as { url: string }[];
  return new Set(rows.map(({ url }) => atsPosting(url)?.url));
}

export async function discoverFirecrawl(db: Database, now = Date.now(), request: Fetch = fetch) {
  const prior = meta(db, FIRECRAWL_DISCOVERY_KEY);
  if (prior && now - JSON.parse(prior).startedAt < DAY) return;
  const { preferences } = settings(db);
  const role = ROLE_QUERIES[Math.floor(now / DAY) % ROLE_QUERIES.length];
  const years = preferences.years.map((year) => `"${year}"`).join(" OR ");
  const query = `US (${years}) (internship OR co-op) ${role}`;
  const stats = { startedAt: now, found: 0, inserted: 0, failedChecks: 0 };
  setMeta(db, FIRECRAWL_DISCOVERY_KEY, JSON.stringify(stats));
  try {
    const response = await request(SEARCH, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, limit: RESULT_LIMIT, tbs: "qdr:w", includeDomains: ATS_DOMAINS }),
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) throw new Error(`Firecrawl free search returned HTTP ${response.status}.`);
    const result = await response.json() as { success: boolean; data?: { web?: { url: string }[] } };
    if (result.success !== true || !Array.isArray(result.data?.web)) throw new Error("Invalid Firecrawl search response.");
    const hits = result.data.web.slice(0, RESULT_LIMIT);
    stats.found = hits.length;
    const seen = seenPostings(db);
    const candidates: Posting[] = [];
    for (const hit of hits) {
      const posting = typeof hit?.url === "string" ? atsPosting(hit.url) : null;
      if (!posting || seen.has(posting.url)) continue;
      seen.add(posting.url);
      candidates.push(posting);
    }

    const checks = await Promise.allSettled(candidates.map(async (posting) => {
      const job = await readPosting(posting, request);
      return job && asListing(job, posting, preferences.years);
    }));
    db.transaction(() => {
      const current = seenPostings(db);
      for (const check of checks) {
        if (check.status === "rejected") {
          stats.failedChecks++;
          continue;
        }
        const listing = check.value;
        if (!listing || current.has(listing.url) || staleListing(listing.date_posted, listing.company_name, preferences, now)) continue;
        const reason = matchListing(listing, preferences);
        if (reason && saveListing(db, listing, `Firecrawl. ${reason}`, now) === "inserted") stats.inserted++;
      }
    })();
    setMeta(db, FIRECRAWL_DISCOVERY_KEY, JSON.stringify({ ...stats, ok: true, finishedAt: Date.now() }));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Firecrawl discovery failed.";
    setMeta(db, FIRECRAWL_DISCOVERY_KEY, JSON.stringify({ ...stats, ok: false, error: message, finishedAt: Date.now() }));
  }
}
