# 候補を検索して読み直す

検索結果を再利用できる期間と、訂正時の再取得を確認する。

## Sub-features

- `search-sources` は同じ資料の別表記をまとめる。
- `search-cache` は期限と更新結果を確かめる。

## How to get to it (user POV)

`search(query)` で検索する。訂正時は `search(query, { refresh: true })` で取り直す。

## Driving it with Node.js

前提条件は外部への取得を模擬する [検索テスト](../../../../tests/search.test.ts)。`node --test tests/search.test.ts` を実行する。

- `search-sources` で DOI と arXiv の別表記が1候補にまとまる。
- `search-cache` で期限直前は `cacheHit: true`、期限到達時は `false` になる。再取得に一部失敗すると `partial` になり、古い候補を再利用しない。

## Gotchas

キャッシュを共有するのは同じプロセス内だけ。直接の検索は外部通信を伴う。
