export const statuses = ["New", "Applying", "Needs review", "Submitted", "OA / Interview", "Closed"] as const;
export type Status = (typeof statuses)[number];

export const transitions: Record<Status, readonly Status[]> = {
  New: ["Needs review", "Closed"],
  Applying: ["New", "Submitted", "Needs review", "Closed"],
  "Needs review": ["New", "Submitted", "Closed"],
  Submitted: ["OA / Interview", "Closed"],
  "OA / Interview": ["Submitted", "Closed"],
  Closed: ["New"],
};

export const LEASE_MS = 90 * 60 * 1000;
export const MAX_ATTEMPTS = 3;
export const STALE_SECONDS = 24 * 60 * 60;
export const PASTED_PREFIX = "Added by the user from a pasted link";
export const PASTED_EVIDENCE = `${PASTED_PREFIX}; the user chose to apply.`;
export const KEEP_NOTE_PREFIX = "Reviewed: keep";

export type Preferences = {
  years: number[];
  excludedCompanies: string[];
  excludedTitles: string[];
  includedTitles: string[];
  bigEmployers: string[];
};

export type Listing = {
  id: string;
  company_name: string;
  title: string;
  url: string;
  active: boolean;
  terms: string[];
  locations: string[];
  degrees: string[];
  sponsorship: string;
  category: string;
  date_updated: number;
  date_posted: number | null;
};

export function boundedText(value: string, name: string, max = 4000): string {
  const text = value.trim();
  if (!text || text.length > max) throw new Error(`${name} must contain 1–${max} characters.`);
  return text;
}

export function canonicalUrl(value: string): string {
  const url = new URL(value);
  if (url.protocol === "http:") url.protocol = "https:";
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new Error("Use an HTTPS application URL without credentials.");
  }
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) {
    if (/^utm_/i.test(key) || key.toLowerCase() === "gh_src") url.searchParams.delete(key);
  }
  url.searchParams.sort();
  return boundedText(url.toString(), "Application URL");
}

export const hasPhrase = (text: string, phrase: string) => {
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, "i").test(text);
};

export const staleListing = (postedAt: number | null, company: string, preferences: Preferences, now: number) =>
  postedAt !== null && postedAt < now / 1000 - STALE_SECONDS && !preferences.bigEmployers.some((name) => hasPhrase(company, name));

const usStates = new Set(
  "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" "),
);

function outsideUS(location: string): boolean {
  if (/\b(united states|usa|u\.s\.)\b/i.test(location)) return false;
  if ([...location.matchAll(/,\s*([A-Z]{2})\b/g)].some((match) => usStates.has(match[1]!))) return false;
  return /\b(canada|united kingdom|uk|england|scotland|ireland|germany|france|india|japan|singapore|australia|netherlands|sweden|switzerland|poland|spain|italy|brazil|mexico|israel|china|taiwan|korea|toronto|vancouver|montreal|waterloo|london|berlin|munich|paris|dublin|bengaluru|bangalore|tokyo|sydney|melbourne|edinburgh)\b/i.test(location);
}

export function parseListing(value: unknown): Listing {
  if (!value || typeof value !== "object") throw new Error("Malformed listing.");
  const row = value as Record<string, unknown>;
  for (const key of ["id", "company_name", "title", "url"]) {
    if (typeof row[key] !== "string" || !row[key].trim()) throw new Error(`Listing is missing ${key}.`);
  }
  if (typeof row.active !== "boolean") throw new Error("Listing is missing its active flag.");
  const strings = (key: string): string[] => {
    const values = row[key] ?? [];
    if (!Array.isArray(values) || values.some((item) => typeof item !== "string")) throw new Error(`Invalid listing ${key}.`);
    return values as string[];
  };
  const seconds = (key: string) => (typeof row[key] === "number" && Number.isFinite(row[key]) && row[key] > 0 ? (row[key] as number) : null);
  return {
    id: boundedText(row.id as string, "Source ID", 200),
    company_name: boundedText(row.company_name as string, "Company", 500),
    title: boundedText(row.title as string, "Title", 1000),
    url: row.url as string,
    active: row.active,
    terms: strings("terms"),
    locations: strings("locations"),
    degrees: strings("degrees"),
    sponsorship: typeof row.sponsorship === "string" ? row.sponsorship : "Unknown",
    category: typeof row.category === "string" ? row.category : "",
    date_updated: seconds("date_updated") ?? 0,
    date_posted: seconds("date_posted"),
  };
}

export function matchListing(job: Listing, preferences: Preferences): string | null {
  if (!job.active || !job.terms.some((term) => preferences.years.some((year) => hasPhrase(term, String(year))))) return null;
  if (job.locations.length && job.locations.every(outsideUS)) return null;
  if (job.degrees.length && !job.degrees.some((degree) => /bachelor|undergraduate/i.test(degree))) return null;
  if (/\b(phd|doctoral|postdoc|mba)\b/i.test(job.title)) return null;
  if (preferences.excludedCompanies.some((word) => hasPhrase(job.company_name, word))) return null;
  if (preferences.excludedTitles.some((word) => hasPhrase(job.title, word))) return null;
  const keyword = preferences.includedTitles.find((word) => hasPhrase(job.title, word));
  if (!keyword && !["Software", "Software Engineering"].includes(job.category)) return null;
  return keyword
    ? `Title matches ${keyword}; employer eligibility and US location require screening.`
    : "Software category; employer eligibility and US location require screening.";
}
