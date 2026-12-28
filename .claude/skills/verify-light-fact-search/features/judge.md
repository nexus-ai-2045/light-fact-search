# 主張を判定する

同じ架空の照合記録を異なる時点で読み、判定に使えた引用を確かめる。

## Sub-features

- `judge-current` は主張ごとに支持を数える。
- `judge-expired` は期限に達した検索の引用を集計から外す。
- `judge-invalid` は必須項目が欠けた入力を拒む。

## How to get to it (user POV)

`node src/lib/desk/judge.ts --as-of 2025-01-01T01:00:00Z < tests/judge.example.json` で当時の判定を再現する。

## Driving it with Node.js

前提条件は Node.js 24 と同梱の架空の入力。`node .claude/skills/verify-light-fact-search/verify-cli.mjs` で次の結果を確認する。

- `judge-current` では終了 0。01:00 UTC の c1 は `supported` で支持2件、c2 は `insufficient` で引用0件。
- `judge-expired` では終了 0。06:00 UTC で c1 の判定が `insufficient` になり、支持0件。引用2件はどちらも `excluded: "expired"`。
- `judge-invalid` は `{}` を渡すと終了 1。標準出力は空で、標準エラーに入力方法を1行表示する。

## Gotchas

`--as-of` を省くと現在時刻で判定する。例の有効期限は 2025-01-01 06:00 UTC。
