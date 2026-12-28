# light-fact-search

軽い一次情報検索

## 目的

公式発表、論文、Git の Release だけを一次にする調査ツール。（旧称: 一次机）

公開リポジトリだが、中に置くのは仕様と、検索・合成・判定の試作（`src/lib/desk/`）とテスト用の架空の例。サービスを起動するための依存宣言・認証接続・配布 package は無い。鍵、セッション、クエリログ、ページ本文は入れない。

## できること

Node.js 24 で `src/lib/desk/search.server.ts` の `search(query)` を呼ぶと、OpenAlex の論文と GitHub の Release を検索する。訂正や速報の再確認には `search(query, { refresh: true })` を使う。同じ検索の古い結果を破棄して取得し直す。再取得が失敗した場合も以前の結果を復活させない。

- `fetchedAt` は検索開始時刻、`expiresAt` は再利用期限。候補の `date` は論文の公表日か Release の公開日で、いずれも UTC。リンク先の本文や更新履歴の照合は人が行う。
- `sourceKey` は DOI、arXiv ID、GitHub リポジトリをもとに作り、同じキーや同じ URL の候補をまとめる。`sourceCount` はまとめた件数。独立した裏付けの数は未判定。すべての候補に `verification: "candidate"` を付ける。`compose` は日付付き候補をローカルで整形し、`model` は常に `null` になる。
- `status` が `complete` のとき、候補のメタデータをプロセス内で最長6時間、最大128件の検索分まで再利用する。検索語を正規化したハッシュをキーにする。通常のキーワードは両サービスへ送る。英数字などの単純な `owner/repository` と、同形式の GitHub URL（単純なタグの `/releases/tag/v1.0` を含む）は GitHub の該当リポジトリだけを検索する。URLのクエリとフラグメントは取得先に渡さず、対応外のURLはキーワード検索にも渡さない。検索語、回答、ページ本文をディスクに保存しない。
- 一部取得失敗（`partial`）、取得不能（`unavailable`）、正常な0件（`empty`）は再利用しない。`cacheHit` は保存済みの候補を再利用したときだけ真になる。

外部通信をモックで置き換えたローカルテストは Node.js 24 で実行できる。CI は TypeScript の構文を検査する。

```console
node --test tests/*.test.ts
```

## 主張ごとの照合

人が本文と訂正履歴を読み、主張ごとに付けた根拠を `judge({ search: result, claims })` で集計する。`result` は `await search(query)` の戻り値。判定は検索結果やキャッシュに書き戻さない。見出しや人気から真偽を推定しない。引用と本文の一致、別系統かどうか、入力した検索結果の真正性は自動では確認できない。

[架空の入力例](tests/judge.example.json)を Node.js 24 で再現する。通信は発生しない。過去の確認時点を再現する場合だけ `--as-of` を指定する。

```console
node src/lib/desk/judge.ts --as-of 2025-01-01T01:00:00Z < tests/judge.example.json
```

- `claims` の各項目に一意の `id`、主張 `text`、照合の配列 `evidence` を入れる。1つの主張につき各候補は1回まで。`sourceKey` と `url` は同じ候補から写す。
- 短い本文引用 `quote`、確認時刻 `checkedAt`（UTC）、立場 `stance`（`supports`、`contradicts`、`neutral`）、現行版か訂正前かを示す `review`（`current`、`superseded`）を入力する。同じ発表の転載や同じ実験を使う資料には同一の `origin` を割り当てる。出所が不明なら照合を保留し、根拠がなければ空配列にする。
- 有効な支持と反証が混在すれば `conflicting`。一方向だけで2系統以上なら `supported` または `contradicted`。中立だけなら `unsupported`、それ以外は `insufficient`。2系統は試作の判定基準で、真偽の保証はない。
- `citations` に公表日、確認時刻、引用、除外理由 `excluded` を残す。訂正前、検索未完了、検索期限切れ、検索より前の照合は数えない。訂正時は `search(query, { refresh: true })` の結果に差し替え、本文を再確認する。古い入力を使い続けると有効期限内の訂正を検知できない。
- 通常の実行は `node src/lib/desk/judge.ts < input.json`。標準出力に主張と引用が含まれる。実際の入出力はリポジトリ外で扱う。

## 制約

入場の予定は、指定アカウントのフォロー、note のフォロー、自分が立てた Discord でロールを持っている人。どれか一本。入場（フォロー確認）に使うXハンドルは env/.enc 等のリポ外で管理する。値はリポに書かない。フォロー確認は未接続のあいだ外に出さない。

公式発表と Hacker News の検索、資料本文と主張の自動照合、公開サービスの起動は未実装。

## 取得

```console
git clone https://github.com/nexus-ai-2045/light-fact-search.git
cd light-fact-search
git diff --check
```

オフラインの判定コマンドは、公開サービスやフォロー確認を起動しない。

## 変更を確かめる

[Verify の手順と機能一覧](.claude/skills/verify-light-fact-search/SKILL.md)に沿って、リポジトリのルートで次を実行する。Node.js 24 の CLI で通常の判定、期限切れ、不正入力を再現し、検索と判定のテストを実行する。外部サービスへの照会は含まない。

```sh
node .claude/skills/verify-light-fact-search/verify-cli.mjs
node --test tests/*.test.ts
ael --no-daemon check --strict
```

3行目には AEL（Agentic Engineering Language、動作確認は 0.3.0）を使う。[設計上の約束](.ael/system.k)とコードを照合し、検索・整形から判定への依存や、関数の定義と検証ファイルの変更を検出する。失敗時は差分を確認し、検証内容と変更理由をレビューしてから固定値を更新する。AEL の検査結果と Node.js の実行結果は別々に記録する。AEL が無ければ設計の検査は未実施とする。
