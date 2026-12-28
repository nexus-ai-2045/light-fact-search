import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { deskConstants, gather, search } from "../src/lib/desk/search.server.ts";

function withUser(url: string, name: string) {
  const target = new URL(url);
  target.username = name;
  return target.href;
}

const paper = {
  display_name: "Sample",
  publication_date: "2024-05-01",
  ids: { doi: "https://doi.org/10.1234/sample" },
};
const repo = { full_name: "example/project" };
const release = {
  html_url: "https://github.com/example/project/releases/tag/v1",
  published_at: "2024-05-03T12:00:00Z",
  tag_name: "v1",
};

function providers(t: TestContext) {
  const fixtures: Record<'papers' | 'repositories' | 'latest', () => Response | Promise<Response>> = {
    papers: () => Response.json({ results: [paper] }),
    repositories: () => Response.json({ items: [repo] }),
    latest: () => Response.json(release),
  };
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string, options: RequestInit) => {
    const url = new URL(input);
    calls.push(url.origin + url.pathname);
    assert.equal(options.redirect, "error");
    assert.equal(options.cache, "no-store");
    switch (url.origin + url.pathname) {
      case "https://api.openalex.org/works": return fixtures.papers();
      case "https://api.github.com/search/repositories": return fixtures.repositories();
      case "https://api.github.com/repos/example/project/releases/latest": return fixtures.latest();
      default: throw new Error("unexpected request");
    }
  });
  return { calls, fixtures };
}

test("a normalized repeat uses the original metadata and cannot be poisoned by the caller", async t => {
  const { calls } = providers(t);
  const first = await gather("  example    query ");
  assert.equal(first.status, "complete");
  assert.equal(first.cacheHit, false);
  first.hits[0].title = "edited";
  first.notes[0] = "edited";
  const result = await search("example query");
  assert.equal(calls.length, 3);
  assert.equal(result.cacheHit, true);
  assert.equal(result.fetchedAt, first.fetchedAt);
  assert.equal(result.sourceCount, 2);
  assert.equal(result.hits[0].date, "2024-05-03");
  assert.equal(result.hits[0].sourceKey, "github:example/project");
  assert.equal(result.hits[1].sourceKey, "doi:10.1234/sample");
  assert.ok(result.hits.every(hit => hit.verification === "candidate" && result.answer.includes(hit.url)));
  assert.match(result.answer, /未検証/);
  assert.doesNotMatch(result.answer, /edited/);
  assert.equal(result.model, null);
});

test("a hit never extends the TTL and a correction refresh replaces the previous entry", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2025, 0, 1) });
  const { calls, fixtures } = providers(t);
  const first = await search("ttl");
  assert.equal(first.expiresAt, new Date(Date.now() + deskConstants.CACHE_MS).toISOString());
  t.mock.timers.tick(deskConstants.CACHE_MS - 1);
  assert.equal((await search("ttl")).cacheHit, true);
  t.mock.timers.tick(1);
  assert.equal((await search("ttl")).cacheHit, false);
  fixtures.papers = () => Response.json({ results: [{ ...paper, display_name: "Correction" }] });
  const refreshed = await search("ttl", { refresh: true });
  assert.equal(refreshed.cacheHit, false);
  assert.match((await search("ttl")).answer, /Correction/);
  assert.equal(calls.length, 9);
});

test("failed refresh discards stale data and partial results are retried", async t => {
  const { calls, fixtures } = providers(t);
  await search("partial");
  fixtures.latest = () => new Response(null, { status: 503 });
  for (const refresh of [true, false]) {
    const result = await search("partial", { refresh });
    assert.equal(result.status, "partial");
    assert.equal(result.cacheHit, false);
    assert.equal(result.expiresAt, null);
    assert.equal(result.upstream, "openalex");
    assert.match(result.answer, /一部/);
    assert.doesNotMatch(result.answer, /github.com/);
  }
  assert.equal(calls.length, 9);
});

test("invalid payloads, outages and valid empty searches stay distinct and uncached", async t => {
  const { calls, fixtures } = providers(t);
  fixtures.papers = () => Response.json({ results: {} });
  fixtures.repositories = () => { throw new Error("timeout"); };
  assert.equal((await search("retry")).status, "unavailable");
  fixtures.papers = () => Response.json({ results: [] });
  fixtures.repositories = () => Response.json({ items: [] });
  for (let i = 0; i < 2; i++) {
    const result = await search("retry");
    assert.equal(result.status, "empty");
    assert.equal(result.cacheHit, false);
    assert.equal(result.sourceCount, 0);
    assert.equal(result.expiresAt, null);
  }
  await assert.rejects(search("   "), RangeError);
  await assert.rejects(search("x".repeat(181)), RangeError);
  await assert.rejects(search("\ud800"), RangeError);
  assert.equal(calls.length, 6);
});

test("publication date and release URL must match the candidate", async t => {
  const { fixtures } = providers(t);
  fixtures.papers = () => Response.json({ results: [
    { ...paper, ids: {}, open_access: { oa_url: "https://arxiv.org.invalid/abs/2401.12345" } },
    { ...paper, publication_date: "2024-02-30" },
    { ...paper, publication_date: "2099-01-01" },
    { ...paper, ids: { doi: withUser("https://other.example/10.1234/work", "doi.org") } },
  ] });
  fixtures.latest = () => Response.json({ ...release, html_url: "https://github.com/example/other/releases/tag/v1" });
  assert.equal((await search("reject")).sourceCount, 0);
  fixtures.latest = () => Response.json({ ...release, published_at: null });
  fixtures.repositories = () => Response.json({ items: [{ ...repo, pushed_at: release.published_at }] });
  assert.equal((await search("reject")).sourceCount, 0);
});

test("multiple versions of a single source supply one candidate and one note", async t => {
  const { fixtures } = providers(t);
  fixtures.papers = () => Response.json({ results: [
    paper,
    { ...paper, display_name: "Replacement", publication_date: "2024-05-02" },
    { ...paper, ids: {}, open_access: { oa_url: "https://arxiv.org/pdf/2401.12345v1.pdf" } },
    { ...paper, ids: {}, open_access: { oa_url: "https://arxiv.org/abs/2401.12345v2" } },
  ] });
  fixtures.repositories = () => Response.json({ items: [repo, repo] });
  const result = await search("sources");
  assert.equal(result.sourceCount, 3);
  assert.equal(result.notes.length, 3);
  assert.equal(result.hits[1].title, "Replacement");
  assert.equal(result.hits[2].sourceKey, "arxiv:2401.12345");
  assert.equal(result.hits.every(hit => hit.verification === "candidate"), true);
});

test("the oldest query is evicted once the limit is reached", async t => {
  const { fixtures } = providers(t);
  fixtures.repositories = () => Response.json({ items: [] });
  for (let i = 0; i <= deskConstants.MAX_ENTRIES; i++) await gather("bound " + i);
  assert.equal((await gather("bound " + deskConstants.MAX_ENTRIES)).cacheHit, true);
  assert.equal((await gather("bound 0")).cacheHit, false);
});

test("a delayed pre-correction search cannot put the old answer back", async t => {
  const { fixtures } = providers(t);
  const started = Promise.withResolvers<void>();
  const delayed = Promise.withResolvers<Response>();
  fixtures.papers = () => {
    started.resolve();
    return delayed.promise;
  };
  const old = search("race");
  await started.promise;
  fixtures.papers = () => Response.json({ results: [{ ...paper, display_name: "Revised" }] });
  const updated = await search("race", { refresh: true });
  assert.match(updated.answer, /Revised/);
  delayed.resolve(Response.json({ results: [paper] }));
  await old;
  const cached = await search("race");
  assert.equal(cached.cacheHit, true);
  assert.match(cached.answer, /Revised/);
});

test("an exact repository resolves its own release without keyword search", async t => {
  const { calls } = providers(t);
  const result = await search("example/project");
  assert.deepEqual(calls, ["https://api.github.com/repos/example/project/releases/latest"]);
  assert.equal(result.sourceCount, 1);
  assert.equal(result.hits[0].url, release.html_url);
  assert.equal((await search("example/project")).cacheHit, true);
});

test("a mismatched tag never falls back to a nearby release", async t => {
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    calls.push(url);
    return Response.json(release);
  });
  const result = await search("https://github.com/example/project/releases/tag/v2");
  assert.equal(result.sourceCount, 0);
  assert.equal(result.status, "unavailable");
  assert.deepEqual(calls, ["https://api.github.com/repos/example/project/releases/tags/v2"]);
});

test("release tags preserve case and strip tracking before leaving the process", async t => {
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    calls.push(url);
    return Response.json({ ...release, tag_name: "v2+Build",
      html_url: "https://github.com/Example/Project/releases/tag/v2%2BBuild" });
  });
  const result = await search("https://github.com/example/project/releases/tag/v2%2BBuild?ref=feed#details");
  assert.equal(result.status, "complete");
  assert.equal(result.hits[0].sourceKey, "github:example/project");
  assert.equal((await search("https://github.com/example/project/releases/tag/v2%2Bbuild")).status, "unavailable");
  assert.deepEqual(calls, ["https://api.github.com/repos/example/project/releases/tags/v2%2BBuild",
                          "https://api.github.com/repos/example/project/releases/tags/v2%2Bbuild"]);
});

test("unsupported URLs are never sent to keyword search", async t => {
  const { calls } = providers(t);
  for (const raw of ["https://github.com/example/project/issues/2", "https://github.com/example/project/releases/tag/%",
                     "https://example.com/private", withUser("https://github.com/u/r", "example"), "https://github.com/u/a/../r",
                     "https://github.com/u/b/releases/tag/v1%2Ftest", "https://github.com/u/r/releases/tag/.."]) {
    await assert.rejects(search(raw), RangeError);
  }
  assert.deepEqual(calls, []);
});

test("a DOI and two arXiv forms join using either identifier", async t => {
  const { fixtures } = providers(t);
  fixtures.repositories = () => Response.json({ items: [] });
  fixtures.papers = () => Response.json({ results: [
    paper,
    { ...paper, ids: {}, publication_date: "2024-05-03", open_access: { oa_url: "https://arxiv.org/pdf/2401.12345v2.pdf" } },
    { ...paper, open_access: { oa_url: "https://arxiv.org/abs/2401.12345v1" } },
  ] });
  const result = await search("source aliases");
  assert.equal(result.sourceCount, 1);
  assert.equal(result.hits[0].date, "2024-05-03");
});

test("URLs without a scheme or embedded in keywords do not leak into search", async t => {
  const { calls } = providers(t);
  for (const raw of ["//example.org/path?ref=abc", "www.example.com/link", "see https://example.org/secret",
                     "other.com/path?key=example", "https:/github.com/a/b", "x/y/releases/tag/%"]) {
    await assert.rejects(search(raw), RangeError);
  }
  assert.deepEqual(calls, []);
});

test("punctuation in keywords is preserved, but a URL within a phrase stops before dispatch", async t => {
  const { calls } = providers(t);
  for (const raw of ["詳細 www.example.org/path?ref=abc", "調べる：example.org/q?a=b", "see //example.org/path",
                     "check user/repo?ref=feed", "追記 https://github.com/org/proj#private"]) {
    await assert.rejects(search(raw), RangeError);
  }
  assert.equal(calls.length, 0);
  for (const raw of ["C#", "C# 14", "what?", "F# types"]) {
    assert.equal((await search(raw)).query, raw);
  }
});

test("bare release references allow dots in repository names", async t => {
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    calls.push(url);
    return Response.json({ ...release, html_url: "https://github.com/example/project.js/releases/tag/v1" });
  });
  const result = await search("example/project.js/releases/tag/v1");
  assert.equal(result.status, "complete");
  assert.deepEqual(calls, ["https://api.github.com/repos/example/project.js/releases/tags/v1"]);
  await assert.rejects(search("see example/project.js/releases/tag/v1"), RangeError);
  assert.equal(calls.length, 1);
});
