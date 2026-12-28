import { readFileSync } from "node:fs";
import { deskConstants, candidateIdentity } from "./search.server.ts";

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("object");
  return value as Record<string, unknown>;
}

function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new TypeError("array");
  return value;
}

function text(value: unknown) {
  if (typeof value !== "string" || !value.trim()) throw new TypeError("text");
  return value.trim();
}

function utc(value: unknown) {
  const stamp = text(value);
  const time = Date.parse(stamp);
  if (!Number.isFinite(time) || new Date(time).toISOString() !== stamp.replace(/(?<=:\d\d)Z$/, ".000Z")) {
    throw new RangeError("UTC");
  }
  return time;
}

function decide(supports: number, contradicts: number, neutral: number) {
  if (supports && contradicts) return "conflicting";
  if (supports >= 2) return "supported";
  if (contradicts >= 2) return "contradicted";
  if (!supports && !contradicts && neutral) return "unsupported";
  return "insufficient";
}

const reasons = {
  conflicting: "支持と反証が併存しています。",
  supported: "申告された別系統の支持が2件以上あります。",
  contradicted: "申告された別系統の反証が2件以上あります。",
  unsupported: "有効な照合はすべて中立です。",
  insufficient: "判定に必要な別系統の照合が足りません。",
};

export function judge(input: unknown, now = Date.now()) {
  const request = object(input);
  const snapshot = object(request.search);
  const fetched = utc(snapshot.fetchedAt);
  const status = text(snapshot.status);
  const expiresAt = snapshot.expiresAt;
  const complete = status === "complete";
  if (!Number.isFinite(now) || fetched > now || !["complete", "partial", "unavailable", "empty"].includes(status)
      || (complete ? utc(expiresAt) !== fetched + deskConstants.CACHE_MS : expiresAt !== null)) {
    throw new RangeError("snapshot");
  }
  const identities = new Set<string>();
  const hits = list(snapshot.hits).map(item => {
    const hit = object(item);
    const sourceKey = text(hit.sourceKey);
    const url = text(hit.url);
    const date = text(hit.date);
    const identity = candidateIdentity(sourceKey, url);
    if (hit.verification !== "candidate" || !identity || identities.has(identity)
        || utc(date + "T00:00:00Z") > fetched) throw new RangeError("candidate");
    identities.add(identity);
    return { sourceKey, url, date, title: text(hit.title) };
  });
  if ((complete || status === "partial") !== Boolean(hits.length)
      || new Set(hits.map(hit => hit.sourceKey)).size !== hits.length) throw new RangeError("hits");

  const ids = new Set<string>();
  const claims = list(request.claims).map(item => {
    const claim = object(item);
    const id = text(claim.id);
    if (ids.has(id)) throw new RangeError("claim id");
    ids.add(id);
    const seen = new Set<string>();
    const origins = { supports: new Set<string>(), contradicts: new Set<string>(), neutral: new Set<string>() };
    const citations = list(claim.evidence).map(row => {
      const evidence = object(row);
      const { stance, review } = evidence;
      const hit = hits.find(h => h.sourceKey === evidence.sourceKey && h.url === evidence.url);
      const checked = utc(evidence.checkedAt);
      const origin = text(evidence.origin).normalize("NFKC").toLowerCase();
      const quote = text(evidence.quote);
      if (!hit || seen.has(hit.sourceKey) || checked > now || quote.replace(/\s+/g, " ") === hit.title
          || (review !== "current" && review !== "superseded")
          || (stance !== "supports" && stance !== "contradicts" && stance !== "neutral")) {
        throw new RangeError("evidence");
      }
      seen.add(hit.sourceKey);
      const excluded = review === "superseded" ? "superseded" : !complete ? "incomplete_search"
        : now >= fetched + deskConstants.CACHE_MS ? "expired" : checked < fetched ? "before_search" : null;
      if (!excluded) origins[stance].add(origin);
      return { ...hit, checkedAt: new Date(checked).toISOString(), origin, quote, stance, review, excluded };
    });
    const counts = { supports: origins.supports.size, contradicts: origins.contradicts.size, neutral: origins.neutral.size };
    const verdict = decide(counts.supports, counts.contradicts, counts.neutral);
    return { id, text: text(claim.text), verdict, reason: reasons[verdict], counts, citations };
  });
  if (!claims.length) throw new RangeError("claims");
  return { asOf: new Date(now).toISOString(), status, fetchedAt: snapshot.fetchedAt, expiresAt, claims };
}

if (import.meta.main) {
  try {
    const args = process.argv.slice(2);
    if (args.length && (args.length !== 2 || args[0] !== "--as-of")) throw new Error();
    const input: unknown = JSON.parse(readFileSync(0, "utf8"));
    const now = args.length ? utc(args[1]) : Date.now();
    if (now > Date.now()) throw new RangeError();
    process.stdout.write(JSON.stringify(judge(input, now), null, 2) + "\n");
  } catch {
    process.stderr.write("入力を確認してください。node src/lib/desk/judge.ts [--as-of UTC日時] < input.json\n");
    process.exitCode = 1;
  }
}
