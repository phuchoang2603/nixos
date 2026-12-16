import { expect, test } from "bun:test";
import { openDatabase } from "./db.ts";
import { discoverFirecrawl, FIRECRAWL_DISCOVERY_KEY } from "./firecrawl-discovery.ts";
import { saveListing } from "./jobs.ts";
import { setPreferences } from "./queries.ts";
import { meta } from "./store.ts";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 16);
const GREENHOUSE = "https://job-boards.greenhouse.io/acme/jobs/123";
const LEGACY_GREENHOUSE = "https://boards.greenhouse.io/acme/jobs/123";
const ASHBY = "https://jobs.ashbyhq.com/data-lab/f657c2f5-125e-42b6-a68a-646bbea3d155";
const SEARCH = "https://api.firecrawl.dev/v2/search";

test("imports live internship listings without granting eligibility or duplicating ATS URLs", async () => {
  using db = openDatabase(":memory:");
  setPreferences(db, { years: [2027], includedTitles: ["software", "data engineering"], excludedTitles: [], excludedCompanies: [], bigEmployers: [] });
  const requested: string[] = [];
  const response = (value: unknown) => Promise.resolve(Response.json(value));
  await discoverFirecrawl(db, NOW, (url, options) => {
    requested.push(url);
    if (url === SEARCH) {
      expect(new Headers(options?.headers).has("Authorization")).toBe(false);
      expect(JSON.parse(String(options?.body))).toMatchObject({ limit: 10 });
      return response({ success: true, data: { web: [
        { url: GREENHOUSE + "?gh_src=search" }, { url: LEGACY_GREENHOUSE },
        { url: ASHBY + "/application" }, { url: "https://jobs.ashbyhq.com.evil.example/board/listing" },
      ] } });
    }
    if (url === "https://boards-api.greenhouse.io/v1/boards/acme/jobs/123") {
      return response({ id: 123, title: "Software Engineer Intern", company_name: "Acme", content: "Join us in Summer 2027.", first_published: new Date(NOW).toISOString(), location: { name: "Austin, TX" } });
    }
    expect(url).toBe("https://api.ashbyhq.com/posting-api/job-board/data-lab");
    return response({ jobs: [{
      id: ASHBY.split("/").at(-1), title: "Data Engineering Intern 2027", isListed: true,
      location: "Miami, FL", publishedAt: new Date(NOW - 2 * DAY).toISOString(),
    }] });
  });
  expect(requested).toHaveLength(3);
  expect(JSON.parse(meta(db, FIRECRAWL_DISCOVERY_KEY)!)).toMatchObject({ ok: true, found: 4, inserted: 1 });
  expect(db.query("SELECT url, status, source_id, eligibility_evidence FROM jobs").all()).toEqual([
    { url: GREENHOUSE, status: "New", source_id: null, eligibility_evidence: null },
  ]);

  const original = saveListing(db, {
    id: "simplify-source", url: LEGACY_GREENHOUSE, company_name: "ACME", title: "Software Engineer Intern",
    active: true, terms: ["Summer 2027"], locations: ["Austin, TX"], degrees: [], sponsorship: "Unknown",
    category: "Software", date_updated: NOW / 1000, date_posted: NOW / 1000,
  }, "match", NOW + 1);
  expect(original).toBe("refreshed");
  expect(db.query("SELECT url, source_id FROM jobs").all()).toEqual([{ url: LEGACY_GREENHOUSE, source_id: "simplify-source" }]);
});

test("a free API rate limit records the daily attempt and waits a day to retry", async () => {
  using db = openDatabase(":memory:");
  let attempts = 0;
  const request = () => {
    attempts++;
    return Promise.resolve(new Response(null, { status: 429 }));
  };
  await discoverFirecrawl(db, NOW, request);
  await discoverFirecrawl(db, NOW + DAY - 1, request);
  expect(attempts).toBe(1);
  expect(JSON.parse(meta(db, FIRECRAWL_DISCOVERY_KEY)!)).toMatchObject({ ok: false, error: expect.stringContaining("429") });
  await discoverFirecrawl(db, NOW + DAY, request);
  expect(attempts).toBe(2);
});
