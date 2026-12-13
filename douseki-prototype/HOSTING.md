# 配置メモ（段階2・試作用ホスティング）

このフォルダは、同席モード試作（正本：~/workspace/meta-rc-work/douseki-prototype/）を
https で開けるようにするための配置用コピーです。

- 置き場所：Render 静的サイト `meta-rc-douseki-prototype`
  （リポジトリ meta-rc-navigator-spike のブランチ `douseki-stage2`、
  rootDir = `douseki-prototype`、publishPath = `.`）
- 音声ファイルは、GitHub 連携ツールがテキストのみ対応のため
  `audio/*.mp3.b64`（base64）で置き、Render のビルド時に復元します。
  ビルドコマンド：
  `for f in audio/*.mp3.b64; do base64 -d "$f" > "${f%.b64}"; done`
- 復元後の mp3 は正本とバイト単位で同一です（配置時にサイズ照合済み）。
- 本番LP（meta-rc-pulse.jp）とは無関係の試作用サイトです。お客様には公開しません。
