#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const example = readFileSync("tests/judge.example.json", "utf8");
const cli = "src/lib/desk/judge.ts";

function run(time, input) {
  const args = ["--permission", "--allow-fs-read=src", cli, "--as-of", time];
  const result = spawnSync(process.execPath, args, { input, encoding: "utf8" });
  if (result.error) throw result.error;
  const command = ["node", ...args].join(" ");
  console.log(input === example ? `${command} < tests/judge.example.json` : `echo '{}' | ${command}`);
  console.log({ status: result.status, stdout: result.stdout, stderr: result.stderr });
  return result;
}

function replay(time, verdict, supports, excluded) {
  const result = run(time, example);
  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  const { asOf, claims } = JSON.parse(result.stdout);
  assert.equal(asOf, new Date(time).toISOString());
  assert.deepEqual(claims.map(c => [c.id, c.verdict, c.counts, c.citations.map(row => row.excluded)]), [
    ["c1", verdict, { supports, contradicts: 0, neutral: 0 }, [excluded, excluded]],
    ["c2", "insufficient", { supports: 0, contradicts: 0, neutral: 0 }, []],
  ]);
}

replay("2025-01-01T01:00:00Z", "supported", 2, null);
replay("2025-01-01T06:00:00Z", "insufficient", 0, "expired");

const invalid = run("2025-01-01T01:00:00Z", "{}");
assert.equal(invalid.status, 1);
assert.equal(invalid.stdout, "");
assert.equal(invalid.stderr, `入力を確認してください。node ${cli} [--as-of UTC日時] < input.json\n`);
