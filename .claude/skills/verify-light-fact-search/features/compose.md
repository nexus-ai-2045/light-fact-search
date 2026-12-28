# 出典候補を表示する

検索した出典が人による照合を待っていると分かるか確認する。

## Sub-features

- `compose-candidates` は候補の URL と検証状態を示す。
- `compose-partial` は取得に失敗したときに利用者へ知らせる。

## How to get to it (user POV)

`search(query)` が返す `answer` と `hits` を読み比べる。

## Driving it with Node.js

前提条件は検索テストの架空の論文とリリース。`node --test tests/search.test.ts` を実行する。

- `compose-candidates` で各候補が `verification: "candidate"` となり、回答に「未検証」と各 URL が出る。`model` は `null`。
- `compose-partial` で回答に「一部」が出て、取得に失敗したリリースの URL が消える。

## Gotchas

候補数は、主張を独立に支持する資料の数を表さない。
