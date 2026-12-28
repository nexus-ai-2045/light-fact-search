# light-fact-search

軽い一次情報検索

## 目的

公式発表、論文、Git の Release だけを一次にする調査ツール。（旧称: 一次机）

公開リポジトリだが、中に置くのは仕様と、検索・合成処理の試作 source（`src/lib/desk/`）だけ。サービスを起動するための依存宣言・認証接続・配布 package は無い。鍵、セッション、クエリログ、ページ本文は入れない。

## できること

Node.js 24 で `src/lib/desk/search.server.ts` の `search(query)` を呼ぶと、OpenAlex の論文と GitHub の Release を検索する。訂正や速報の再確認には `search(query, { refresh: true })` を使う。同じ検索の古い結果を破棄して取得し直す。再取得が失敗した場合も以前の結果を復活させない。

- `fetchedAt` は検索開始時刻、`expiresAt` は再利用期限。候補の `date` は論文の公表日か Release の公開日で、いずれも UTC。リンク先の本文や更新履歴の照合は人が行う。
- `sourceKey` は DOI、arXiv ID、GitHub リポジトリをもとに作り、同じキーや同じ URL の候補をまとめる。`sourceCount` はまとめた件数。独立した裏付けの数は未判定。すべての候補に `verification: "candidate"` を付ける。`compose` は日付付き候補をローカルで整形し、`model` は常に `null` になる。
- `status` が `complete` のとき、候補のメタデータをプロセス内で最長6時間、最大128件の検索分まで再利用する。検索語を正規化したハッシュをキーにする。通常のキーワードは両サービスへ送る。英数字などの単純な `owner/repository` と、同形式の GitHub URL（単純なタグの `/releases/tag/v1.0` を含む）は GitHub の該当リポジトリだけを検索する。URLのクエリとフラグメントは取得先に渡さず、対応外のURLはキーワード検索にも渡さない。検索語、回答、ページ本文をディスクに保存しない。
- 一部取得失敗（`partial`）、取得不能（`unavailable`）、正常な0件（`empty`）は再利用しない。`cacheHit` は保存済みの候補を再利用したときだけ真になる。

外部通信をモックで置き換えたローカルテストは Node.js 24 で実行できる。CI は TypeScript の構文を検査する。

```console
node --test tests/search.test.ts
```

## 制約

入場の予定は、指定アカウントのフォロー、note のフォロー、自分が立てた Discord でロールを持っている人。どれか一本。入場（フォロー確認）に使うXハンドルは env/.enc 等のリポ外で管理する。値はリポに書かない。フォロー確認は未接続のあいだ外に出さない。

公式発表と Hacker News の検索、資料本文と主張の照合、公開サービスの起動は未実装。

## 取得

```console
git clone https://github.com/nexus-ai-2045/light-fact-search.git
cd light-fact-search
git diff --check
```

source は参考断片で、単独で起動するコマンドは無い。外部サービスへの接続やフォロー確認ができあがっているという意味でもない。
