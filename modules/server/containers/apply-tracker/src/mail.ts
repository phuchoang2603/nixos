import type { Database } from "bun:sqlite";
import { hasPhrase } from "./domain.ts";
import { annotateJob, updateJob } from "./jobs.ts";
import { linkEmail } from "./queries.ts";
import { getJob } from "./store.ts";
import type { JobRow } from "./store.ts";

export type Message = { messageId: string; from: string; subject: string; date: string; snippet: string };

const REJECTION =
  /unfortunately|not (be )?(moving|proceeding)( forward)?|will not be (moving|proceeding)|decided to (move|proceed|pursue)( forward)? with (other|another)|no longer (being )?considered|regret to inform/i;
const ASSESSMENT = /assessment|coding challenge|online test|take-home/i;
const VENDOR = /hackerrank|codility|hirevue|codesignal|karat/i;
const INTERVIEW = /interview|phone screen|schedule a (call|time|meeting)/i;
const CONFIRMATION = /thank(s| you) for (applying|your (application|interest))|received your application|application (has been |was )?(received|submitted)/i;
const SUFFIX = /\b(inc|llc|corp|corporation|co|company|ltd)\b\.?/gi;

export function classify({ subject, snippet }: Message): "rejection" | "assessment" | "interview" | "confirmation" | null {
  const text = `${subject} ${snippet}`;
  if (REJECTION.test(text)) return "rejection";
  if (ASSESSMENT.test(subject) || VENDOR.test(text)) return "assessment";
  if (INTERVIEW.test(subject)) return "interview";
  if (CONFIRMATION.test(text)) return "confirmation";
  return null;
}

function match(db: Database, message: Message): JobRow | null {
  const rows = db.query("SELECT * FROM jobs WHERE status IN ('Submitted', 'OA / Interview')").all() as JobRow[];
  const header = `${message.from} ${message.subject}`;
  let found = rows.filter((row) => {
    const name = row.company.replace(SUFFIX, "").trim();
    return name.length >= 3 && hasPhrase(header, name);
  });
  if (found.length > 1) found = found.filter((row) => hasPhrase(`${message.subject} ${message.snippet}`, row.title));
  return found.length === 1 ? found[0]! : null;
}

export function ingestMail(db: Database, messages: Message[], now = Date.now()) {
  let linked = 0;
  let changed = 0;
  for (const message of messages) {
    const kind = classify(message);
    if (!kind) continue;
    const row = match(db, message);
    if (!row) continue;
    const receivedAt = Date.parse(message.date);
    linkEmail(db, { id: row.id, messageId: message.messageId, subject: message.subject, sender: message.from, kind, receivedAt: Number.isFinite(receivedAt) ? receivedAt : now });
    linked++;
    if (kind === "confirmation") continue;
    const note = `${kind}: ${message.subject} (message ${message.messageId})`;
    const evidence = message.snippet || message.subject;
    const current = getJob(db, row.id);
    if (kind === "rejection") {
      updateJob(db, { id: row.id, version: current.version, status: "Closed", note, evidence }, now);
    } else if (current.status === "Submitted") {
      updateJob(db, { id: row.id, version: current.version, status: "OA / Interview", note, evidence }, now);
    } else {
      annotateJob(db, { id: row.id, version: current.version, note, evidence }, now);
    }
    changed++;
  }
  return { linked, changed };
}
