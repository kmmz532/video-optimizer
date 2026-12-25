# Video Optimizer

![Video Optimizer の画面](assets/screenshot.svg)

ブラウザ内で動作する動画圧縮・画質補正・切り取り・形式変換ツール。

- MP4・M4V・MOV・MKV・WebM・TS・M2T出力、互換形式（AVI・FLV・WMV・ASF・MPG・MPEG・3GP・3G2・MTS・M2TS・OGV）
- 自動品質（元の解像度・FPSを維持）・5段階品質、時間範囲の指定、解像度、映像・音声ビットレート、フレームレート、音声削除
- Real-ESRGANによるAI画質補正（試験的・既定では無効。選択時のみモデルと実行環境を取得）
- Web Worker + Mediabunny / WebCodecs。対応時は端末内のOPFSに出力し、メモリ使用量を抑える
- サムネイル付きタイムライン、目標容量指定、元動画と結果のプレビュー、処理進捗、キャンセル、容量比較
- PWAインストール、初回読込後のオフライン利用（通常ライブラリ取得済みの場合。互換ライブラリの保存は任意）

## 開発

Node.js 22、HTTPSまたはlocalhostを使用する。ビルド不要。

```sh
npm test
python3 -m http.server 8765
```

ブラウザで http://localhost:8765 を開く。動画データは送信しないが、初回はバージョン固定のMediabunnyをCDNから取得する。互換形式・画質補正ではFFmpeg.wasm coreを追加取得する（入力256 MiB、出力128 MiBの制限）。

GitHub Pagesで静的配信できる。公開設定はリポジトリ側で行う。

## 制約

端末のコーデック対応状況によって利用可能な形式は異なる。主映像・主音声のみを出力し、字幕や追加トラックは対象外。切り取りモードは可能な場合にパケットコピーを利用するが、常に無劣化・高速とは限らない。OPFSが利用できなければ出力をメモリに保持する。推定容量は保証値ではない。中断や強制終了時にOPFSの一時ファイルが残る場合がある。

[設計・検証](docs/README.md)
