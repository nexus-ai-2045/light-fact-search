import ael
import ael.impl
import ael.ref

ael.Component("search") {
    title = "出典候補の検索"
    uses = [ael.Use(ref.component("compose")) { purpose = "候補を回答用に整形する" }]
    statement = "論文とリリースの重複をまとめ、取得時刻とともに候補を返す。"
    forbids = [
        ael.Forbid(ref.component("judge")) { reason = "検索だけでは主張を裏付ける本文の照合が済んでいない。" }
    ]
    preserves = [ref.invariant("candidates_only")]
}
impl.Bind(ref.component("search")) {
    owns = [impl.glob("src/lib/desk/search.server.ts")]
    code = [impl.symbol("search"), impl.symbol("gather"), impl.symbol("candidateIdentity")]
}

ael.Component("compose") {
    title = "候補の整形"
    statement = "渡された候補を未検証と明記して並べる。"
    forbids = [
        ael.Forbid(ref.component("search")) { reason = "整形中に再検索すると、表示内容と元の候補がずれる。" }
        ael.Forbid(ref.component("judge")) { reason = "表示文を作る段階では主張の判定を行わない。" }
    ]
    preserves = [ref.invariant("candidates_only")]
}
impl.Bind(ref.component("compose")) {
    owns = [impl.glob("src/lib/desk/compose.server.ts")]
    code = [impl.symbol("compose")]
}

ael.Component("judge") {
    title = "主張ごとの判定"
    uses = [ael.Use(ref.component("search")) { purpose = "候補の識別方法と検索結果の有効期限を共有する" }]
    statement = "人が照合した根拠を主張ごとに集計し、判定と引用を返す。"
    preserves = [ref.invariant("independent_origins"), ref.invariant("expired_evidence")]
}
impl.Bind(ref.component("judge")) {
    owns = [impl.glob("src/lib/desk/judge.ts")]
    code = [impl.symbol("judge")]
}

ael.Invariant("candidates_only") {
    title = "検索結果は未検証"
    statement = "候補があるとき、各候補に candidate を付け、回答に未検証と各 URL を示す。"
    scope = [ref.component("search"), ref.component("compose")]
}
impl.Bind(ref.invariant("candidates_only")) {
    verified_by = [impl.file("tests/search.test.ts", purpose = "同じ検索を繰り返し、全候補の verification と回答の未検証表示、URL、model が null であることを確かめる。")]
}

ael.Invariant("independent_origins") {
    title = "裏付けの独立性"
    statement = "有効な支持と反証が混在すれば conflicting とし、支持が一系統だけなら supported にしない。"
    scope = [ref.component("judge")]
}
impl.Bind(ref.invariant("independent_origins")) {
    verified_by = [impl.file("tests/judge.test.ts", purpose = "同じ出所の支持二件で insufficient、支持と反証が一件ずつで conflicting になることを確かめる。")]
}

ael.Component("cli_verification") {
    title = "判定 CLI の検査"
    statement = "架空の照合記録を判定 CLI に渡し、期限前後の結果と不正入力時の応答を検査する。"
}
impl.Bind(ref.component("cli_verification")) {
    owns = [impl.glob(".claude/skills/verify-light-fact-search/verify-cli.mjs")]
}

ael.Invariant("expired_evidence") {
    title = "検索期限切れの扱い"
    statement = "検索結果の有効期限に達した時点で、その候補を支持の根拠に数えない。"
    scope = [ref.component("judge")]
}
impl.Bind(ref.invariant("expired_evidence")) {
    verified_by = [
        impl.file(".claude/skills/verify-light-fact-search/verify-cli.mjs", purpose = "同じ入力を CLI で再生し、期限到達時に支持が二件からゼロ件になり、両方の除外理由が expired になることを確かめる。")
    ]
}
