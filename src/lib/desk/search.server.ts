import { compose } from "./compose.server.ts";

export type Hit = {
  url: string;
  title: string;
  date: string;
  kind: "paper" | "git" | "announce";
  upstream: string;
  sourceKey: string;
  verification: "candidate";
};

export type DeskAnswer = {
  id: string;
  query: string;
  answer: string;
  hits: Hit[];
  cacheHit: boolean;
  model: string | null;
  upstream: string;
  tokensLeft: number;
  vote: string | null;
};

const FREE_PER_DAY = 3;
const CACHE_MS = 6 * 60 * 60 * 1000;
const MAX_ENTRIES = 128;
const GATE = "preview-login";

function todayJst(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo" }).format(new Date());
}

export function normalizeQuery(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

function record(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  return {};
}

function label(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, 400) : "";
}

function publicationDay(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)?$/.test(value)) return null;
  const day = value.slice(0, 10);
  const time = Date.parse(value);
  if (!Number.isFinite(time) || time > Date.now() || new Date(time).toISOString().slice(0, 10) !== day) return null;
  return day;
}

async function getJson(url: string): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "light-fact-search" },
      signal: AbortSignal.timeout(8000),
      redirect: "error",
      cache: "no-store",
    });
    if (!res.ok) return null;
    return record(await res.json());
  } catch {
    return null;
  }
}

type Batch = { hits: Hit[]; complete: boolean };

const arxivUrl = /^https:\/\/arxiv\.org\/(?:abs|pdf)\/((?:[a-z.-]+\/\d{7}|\d{4}\.\d{4,5}))(?:v\d+)?(?:\.pdf)?$/i;
const doiUrl = /^https:\/\/doi\.org\/(10\.\d{4,9}\/[^\s?#\\]+)$/i;

function paperHit(value: unknown): Hit | null {
  const work = record(value);
  const title = label(work.display_name);
  const date = publicationDay(work.publication_date);
  if (!title || !date) return null;
  const oa = record(work.open_access).oa_url;
  const doi = record(work.ids).doi;
  const preprint = typeof oa === "string" ? arxivUrl.exec(oa.split(/[?#]/)[0]) : null;
  const published = typeof doi === "string" ? doiUrl.exec(doi.split(/[?#]/)[0]) : null;
  const paper = preprint ?? published;
  if (!paper || paper[0].length > 2048 || (published && published[0].length > 2048)) return null;
  const url = paper[0];
  if (new URL(url).href !== url) return null;
  const sourceKey = published ? "doi:" + published[1].toLowerCase() : "arxiv:" + paper[1].toLowerCase();
  return { url, title, date, kind: "paper", upstream: "openalex", sourceKey, verification: "candidate" };
}

async function fromPapers(query: string): Promise<Batch> {
  const data = await getJson(`https://api.openalex.org/works?search=${encodeURIComponent(query)}&per-page=4&select=display_name,publication_date,ids,open_access`);
  if (!Array.isArray(data?.results)) return { hits: [], complete: false };
  const works = data.results.slice(0, 4);
  const valid = works.map(paperHit).filter(hit => hit !== null);
  // A single work may join a DOI-only result to an arXiv-only result.
  const groups: { ids: Set<string>; newest: Hit }[] = [];
  for (const hit of valid) {
    const ids = new Set([hit.sourceKey]);
    const arxiv = arxivUrl.exec(hit.url);
    if (arxiv) ids.add("arxiv:" + arxiv[1].toLowerCase());
    let newest = hit;
    for (let i = groups.length - 1; i >= 0; i--) {
      const group = groups[i];
      if (![...ids].some(id => group.ids.has(id))) continue;
      for (const id of group.ids) ids.add(id);
      if (group.newest.date >= newest.date) newest = group.newest;
      groups.splice(i, 1);
    }
    groups.push({ ids, newest });
  }
  return { hits: groups.map(group => group.newest), complete: valid.length === works.length };
}

function isReleaseUrl(value: unknown, name: string, tag: string): value is string {
  if (typeof value !== "string" || value.length > 2048 || /[\s?#\\]/.test(value)) return false;
  try {
    const parsed = new URL(value);
    const path = /^\/([^/]+\/[^/]+)\/releases\/tag\/(.+)$/.exec(parsed.pathname);
    return parsed.origin === "https://github.com" && !parsed.username && !parsed.password
      && parsed.href === value && !!path && path[1].toLowerCase() === name.toLowerCase()
      && decodeURIComponent(path[2]) === tag;
  } catch {
    return false;
  }
}

function exactRepo(query: string) {
  const isUrl = /^[a-z][\w+.-]*:\/\//i.test(query) || /^(?:www\.)?github\.com\//i.test(query);
  let path = query;
  if (isUrl) {
    try {
      const url = new URL(query);
      if (!/^https:\/\/github\.com\//i.test(query) || url.origin !== "https://github.com" ||
          url.username || url.password || /[\s\\]/.test(query) ||
          query.split(/[?#]/)[0].slice("https://github.com".length) !== url.pathname) throw new Error();
      if (/%2f/i.test(url.pathname)) throw new Error();
      path = decodeURIComponent(url.pathname.slice(1));
    } catch {
      throw new RangeError("検索には正規の公開GitHubリポジトリまたはリリースURLを指定してください。");
    }
  }
  const match = /^([A-Za-z0-9][A-Za-z0-9-]*\/[\w.-]+)(?:\/releases\/tag\/([A-Za-z0-9._+-]+))?\/?$/.exec(path);
  const hasLink = query.split(/\s+/u).some(word =>
    /\/\/|\bwww\.|https?:|[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}(?:[/?#]|:\d+\/)|\w+\/[\w.-]+[?#]/i.test(word));
  if (!isUrl && !match?.[2] && hasLink) {
    throw new RangeError("URLは公開GitHubリポジトリまたはリリースだけを指定してください。");
  }
  if (!match || [".", ".."].includes(match[1].split("/")[1]) || [".", ".."].includes(match[2])) {
    if (isUrl || query.includes("/releases/tag/")) throw new RangeError("未対応のリリースURLです。");
    return null;
  }
  return { name: match[1], tag: match[2] };
}

async function releaseHit(name: string, wantedTag?: string): Promise<Hit | null> {
  const path = wantedTag ? "tags/" + encodeURIComponent(wantedTag) : "latest";
  const release = await getJson(`https://api.github.com/repos/${name}/releases/${path}`);
  const date = publicationDay(release?.published_at);
  const tag = label(release?.tag_name);
  const url = release?.html_url;
  if (!date || !tag || (wantedTag && wantedTag !== tag) || !isReleaseUrl(url, name, tag)
      || release?.draft === true || release?.prerelease === true) return null;
  const title = [name, tag, label(release?.name)].filter(Boolean).join(" ");
  return { url, title, date, kind: "git", upstream: "github", sourceKey: "github:" + name.toLowerCase(), verification: "candidate" };
}

async function fromGithub(query: string): Promise<Batch> {
  const data = await getJson(`https://api.github.com/search/repositories?q=${encodeURIComponent(query)}&sort=updated&order=desc&per_page=3`);
  if (!Array.isArray(data?.items)) return { hits: [], complete: false };
  const hits: Hit[] = [];
  let complete = data.incomplete_results !== true;
  for (const item of data.items.slice(0, 2)) {
    const name = record(item).full_name;
    if (typeof name !== "string" || !/^[\w.-]+\/[\w.-]+$/.test(name) || name.split("/").some(part => part === "." || part === "..")) {
      complete = false;
      continue;
    }
    const hit = await releaseHit(name);
    if (hit) hits.push(hit);
    else complete = false;
  }
  return { hits, complete };
}

type Snapshot = {
  hits: Hit[];
  fetchedAt: string;
  expiresAt: string | null;
  status: "complete" | "partial" | "unavailable" | "empty";
};

const cache = new Map<string, Snapshot | Promise<Snapshot>>();

async function collect(query: string, now: number): Promise<Snapshot> {
  const exact = exactRepo(query);
  let batches: Batch[];
  if (exact) {
    const hit = await releaseHit(exact.name, exact.tag);
    batches = [{ hits: hit ? [hit] : [], complete: Boolean(hit) }];
  } else {
    batches = await Promise.all([fromPapers(query), fromGithub(query)]);
  }
  const bySource = new Map<string, Hit>();
  for (const hit of batches.flatMap(batch => batch.hits)) {
    const prev = bySource.get(hit.sourceKey);
    if (!prev || hit.date > prev.date) bySource.set(hit.sourceKey, hit);
  }
  const ordered = [...bySource.values()].sort((a, b) => b.date.localeCompare(a.date));
  const hits = ordered.filter((hit, index) => ordered.findIndex(other => other.url === hit.url) === index);
  const complete = batches.every(batch => batch.complete);
  const status = complete ? (hits.length ? "complete" : "empty") : (hits.length ? "partial" : "unavailable");
  return {
    hits,
    status,
    fetchedAt: new Date(now).toISOString(),
    expiresAt: status === "complete" ? new Date(now + CACHE_MS).toISOString() : null,
  };
}

async function lookup(query: string, refresh: boolean) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(query));
  const key = Array.from(new Uint8Array(digest)).join(".");
  const now = Date.now();
  const existing = cache.get(key);
  if (!refresh && existing) {
    if (existing instanceof Promise) return { ...await existing, cacheHit: false };
    if (existing.expiresAt && now >= Date.parse(existing.fetchedAt) && now < Date.parse(existing.expiresAt)) {
      return { ...existing, cacheHit: true };
    }
  }

  cache.delete(key);
  if (cache.size >= MAX_ENTRIES) {
    const oldest = cache.keys().next();
    if (!oldest.done) cache.delete(oldest.value);
  }
  const pending = collect(query, now);
  cache.set(key, pending);
  try {
    const result = await pending;
    if (cache.get(key) === pending && result.status === "complete") cache.set(key, result);
    return { ...result, cacheHit: false };
  } finally {
    if (cache.get(key) === pending) cache.delete(key);
  }
}

export async function gather(raw: string, { refresh = false } = {}) {
  const query = normalizeQuery(raw);
  if (!query || Array.from(query).length > 180 || !query.isWellFormed()) throw new RangeError("検索語は1〜180文字で指定してください。");
  const snapshot = await lookup(query, refresh);
  const hits = snapshot.hits.map(hit => ({ ...hit }));
  return {
    ...snapshot,
    query,
    hits,
    notes: hits.map(hit => `${hit.title} (${hit.date})\n${hit.url}`),
    sourceCount: hits.length,
    upstream: ["openalex", "github"].filter(provider => hits.some(hit => hit.upstream === provider)).join("+") || "none",
  };
}

export async function search(raw: string, options?: { refresh?: boolean }) {
  const result = await gather(raw, options);
  const { text, model } = await compose(result.query, result.notes);
  const warning = result.status === "partial" ? "一部の取得に失敗しました。\n" : "";
  const answer = result.status === "unavailable" ? "取得に失敗しました。" : warning + text;
  return { ...result, answer, model };
}

export const deskConstants = { FREE_PER_DAY, CACHE_MS, MAX_ENTRIES, GATE, todayJst };

export function candidateIdentity(sourceKey: string, url: string): string | null {
  if (url.length > 2048) return null;
  const doi = doiUrl.exec(url);
  const arxiv = arxivUrl.exec(url);
  if (doi || arxiv) {
    if (new URL(url).href !== url) return null;
    if (doi) return sourceKey === "doi:" + doi[1].toLowerCase() ? sourceKey : null;
    // OpenAlex can link an arXiv copy to a published DOI.
    const key = "arxiv:" + arxiv?.[1].toLowerCase();
    const published = sourceKey.startsWith("doi:") && sourceKey === sourceKey.toLowerCase()
      && doiUrl.test("https://doi.org/" + sourceKey.slice(4));
    return sourceKey === key || published ? key : null;
  }
  const release = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/releases\/tag\/(.+)$/.exec(url);
  if (!release || sourceKey !== "github:" + release[1].toLowerCase()) return null;
  try {
    return isReleaseUrl(url, release[1], decodeURIComponent(release[2])) ? sourceKey : null;
  } catch {
    return null;
  }
}
