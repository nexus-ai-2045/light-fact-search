import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import example from "./judge.example.json" with { type: "json" };
import { judge } from "../src/lib/desk/judge.ts";
import { search } from "../src/lib/desk/search.server.ts";

const now = Date.parse("2025-01-01T01:00:00Z");
const [first, second] = example.claims[0].evidence;
const verdict = (...evidence: unknown[]) => judge({
  search: example.search, claims: [{ ...example.claims[0], evidence }],
}, now).claims[0].verdict;

test("CLI replays a dated review and isolates claims", () => {
  const run = spawnSync(process.execPath, ["src/lib/desk/judge.ts", "--as-of", new Date(now).toISOString()],
    { input: JSON.stringify(example), encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const { claims } = JSON.parse(run.stdout);
  assert.equal(claims[0].verdict, "supported");
  assert.equal(claims[0].citations[0].date, "2024-12-28");
  assert.equal(claims[0].citations[0].url, first.url);
  assert.equal(claims[1].verdict, "insufficient");
  assert.deepEqual(claims[1].citations, []);
});

test("two independent origins per direction, disagreement overrides counts", () => {
  const against = { ...second, stance: "contradicts" };
  assert.equal(verdict(first, { ...second, origin: " PROJECT " }), "insufficient");
  assert.equal(verdict(first, against), "conflicting");
  assert.equal(verdict({ ...first, stance: "contradicts" }, against), "contradicted");
  assert.equal(verdict({ ...first, stance: "neutral" }), "unsupported");
  assert.equal(verdict(first, { ...second, review: "superseded" }), "insufficient");
});

test("invalid reviews cannot manufacture support", () => {
  for (const change of [{ stance: "true" }, { quote: " " }, { origin: null }, { review: null },
    { checkedAt: "2025-02-30T00:00:00Z" }, { checkedAt: "2025-01-01T02:00:00Z" },
    { url: second.url }, { quote: example.search.hits[0].title }]) {
    assert.throws(() => verdict({ ...first, ...change }, second));
  }
  assert.throws(() => verdict(first, { ...first, origin: "other" }));
  assert.throws(() => judge({ ...example, claims: [example.claims[0], example.claims[0]] }, now));
});

test("cached candidates do not renew reviews, and a refresh requires new readings", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(example.search.fetchedAt) });
  t.mock.method(globalThis, "fetch", async () => Response.json({
    html_url: first.url, published_at: "2024-12-28T00:00:00Z", tag_name: "v1",
  }));
  const query = "example/project";
  await search(query);
  t.mock.timers.tick(3600000);
  const cached = await search(query);
  assert.equal(cached.cacheHit, true);
  const claims = [{ id: "one", text: "CSV", evidence: [first] }];
  assert.equal(judge({ search: cached, claims }).claims[0].citations[0].excluded, null);
  const refreshed = await search(query, { refresh: true });
  assert.equal(judge({ search: refreshed, claims }).claims[0].citations[0].excluded, "before_search");
  assert.equal(judge(example, Date.parse(example.search.expiresAt)).claims[0].verdict, "insufficient");
  assert.equal(judge({ ...example, search: { ...example.search, status: "partial", expiresAt: null } }).claims[0].verdict, "insufficient");
});

test("two arXiv versions, including a DOI alias, cannot count twice", () => {
  const hits = example.search.hits.map((hit, i) => ({
    ...hit, url: "https://arxiv.org/abs/2401.12345v" + (i + 1),
    sourceKey: i === 0 ? "arxiv:2401.12345" : hit.sourceKey,
  }));
  assert.throws(() => judge({ search: { ...example.search, hits }, claims: [example.claims[1]] }, now), /candidate/);
});
