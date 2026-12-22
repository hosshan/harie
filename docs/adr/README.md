# ADR（Architecture Decision Records）

アーキテクチャや開発方針に関する**重要な判断とその理由**を 1 件 1 ファイルで残す。コードやドキュメントは「今どうなっているか」しか語らないので、「なぜそうしたか」「何を捨てたか」はここに残す。人間にとっても、後から参加する AI エージェントにとっても、判断の経緯を再調査せずに済むようにするのが目的。

## 運用ルール

- **書くタイミング**: 後から変えるのが高くつく判断（技術選定、ファイル形式、データの持ち方、セキュリティ方針、開発プロセス）をするとき。迷ったら書く。
- **番号**: 4 桁の連番。欠番は作らない。ファイル名は `NNNN-kebab-case-title.md`。
- **テンプレート**: [`template.md`](./template.md) をコピーして使う。
- **ステータス**: `提案中` → `承認` / `却下`。承認後に覆すときは、新しい ADR を書いて旧 ADR を `廃止（ADR-XXXX により置換）` にする。
- **承認済み ADR の本文は書き換えない**（誤字・リンク修正は可）。判断が変わったら新しい ADR を書く。これが判断の履歴になる。
- **PR との関係**: ADR は PR で追加する。PR のマージをもって `承認` とする。マージ前にステータスを `承認` に更新すること。
- **AI エージェント**: 判断を伴う変更をするとき、関連 ADR を読み、矛盾する実装をしない。矛盾が必要なら実装ではなく新しい ADR を提案する。

## 一覧

| # | タイトル | ステータス |
|---|---|---|
| [0001](./0001-record-architecture-decisions.md) | ADR で設計判断を記録する | 承認 |
| [0002](./0002-app-platform.md) | アプリ基盤に TypeScript Web コア + Tauri 2 を採用する | 承認 |
| [0003](./0003-monorepo-tooling.md) | pnpm モノレポと TypeScript ツールチェーン | 承認 |
| [0004](./0004-image-container-format.md) | 画像保存形式: XMP 記述子 + JUMBF ペイロード埋め込み | 承認 |
| [0005](./0005-rendering-pipeline.md) | 描画パイプライン: 注釈 → SVG → resvg（WASM） | 承認 |
| [0006](./0006-file-naming.md) | 保存ファイル名の規則（`<名前>.harie.jpg`） | 承認 |
| [0007](./0007-pii-masking.md) | PII 加工はベース画像に不可逆に適用する | 承認 |
| [0008](./0008-ai-development-harness.md) | AI 駆動開発のハーネス（CLAUDE.md / docs / ADR） | 承認 |
| [0009](./0009-pii-mask-editable-until-save.md) | 個人情報のマスクは保存するまで選んで外せるようにする | 承認 |
| [0010](./0010-ui-components.md) | UI 部品に shadcn/ui（Tailwind CSS + Radix UI）を使う | 承認 |
| [0011](./0011-badge-anchor.md) | 番号バッジを枠に紐付け、描画時に枠の左上へ置く | 承認 |
| [0012](./0012-openrouter-oauth.md) | AI の接続先に OpenRouter（OAuth PKCE）を加え、API キーを貼らずに使えるようにする | 承認 |
| [0013](./0013-script-fonts.md) | 日本語以外の文字のフォントを、注釈に現れたときだけ読み込んで描画に加える | 承認 |
| [0014](./0014-arrow-heads.md) | 矢印の矢じりを始端・終端それぞれに付け外しできるよう、`style.head` に `start` を加える | 承認 |
| [0015](./0015-annotation-rotation.md) | 注釈の回転を、範囲の中心を軸にした角度 `rotation` として持つ | 承認 |
| [0016](./0016-import-other-image-formats.md) | JPEG / PNG 以外の画像は、取り込むときに一度だけ PNG / JPEG に変換してベース画像にする | 提案中 |
| [0017](./0017-image-frame.md) | 保存する画像の仕上げ（余白・影・枠線）を注釈ドキュメントの `frame` に持ち、描画時に画像の外側へ描く | 承認 |
| [0018](./0018-output-size.md) | 画像のサイズ変更は、ベース画像を残したまま保存する画像の大きさ `canvas.output` として持つ | 提案中 |
| [0019](./0019-claude-artifact-host.md) | Claude のアーティファクトの中では、ホストの機能で AI・みんなの画像・コメント・Google Drive を使えるようにする | 提案中 |
