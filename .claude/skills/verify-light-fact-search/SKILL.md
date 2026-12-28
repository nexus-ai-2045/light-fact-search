---
name: verify-light-fact-search
description: light-fact-search の判定 CLI、検索、キャッシュ、候補の整形を手元で検証するときに使う。
---

# light-fact-search をオフラインで検証する

リポジトリのルートで、専用のターミナルを開く。架空の入力と検索の模擬応答だけを使う。鍵、サーバー、追加パッケージは不要。

## 起動前の確認（Doctor）

最初にこのコマンドを実行する。異常時もここから始める。

```sh
node -e 'const fs = require("node:fs"); console.log(process.cwd(), process.version); if (process.versions.node.split(".")[0] !== "24") process.exit(1); for (const f of ["src/lib/desk/judge.ts", "tests/judge.example.json", "tests/judge.test.ts", "tests/search.test.ts"]) fs.accessSync(f, fs.constants.R_OK)'
```

対象のルート、Node.js 24、終了コード 0 を確認する。前提が欠けたら、対象と不足した条件を記録する。

## 操作と証拠

[機能一覧](features/README.md)を開く。全件を検証する場合は次の順で実行し、各手順の期待値と照らす。

```sh
node .claude/skills/verify-light-fact-search/verify-cli.mjs
node --test tests/*.test.ts
```

CLI 検査は [検査スクリプト](verify-cli.mjs) で実際の判定コマンドを3回起動する。両コマンドが終了コード 0 で、各テストが実行され、失敗とスキップが 0 件なら合格。

Agentic Engineering Language の CLI があれば `ael --no-daemon check --strict` も実行する。設計とコードの対応、検査ファイルの参照を確認し、結果を別に記録する。未導入なら AEL は未実施と記す。

## 終了と報告

機能 ID、コマンド、架空の出力、標準エラー、終了コードを作業報告に残す。未確認の入口や失敗理由を明記する。各プロセスは自動終了し、キャッシュも消える。専用のターミナルを閉じた後も報告から結果を読めることを確かめる。
