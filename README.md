# きもちメモ

パートナーの機嫌（気持ち）を記録して、きっかけや効果があった対応の傾向を整理するアプリ。

- **記録・編集・削除**: 機嫌（5段階）、思い当たるきっかけ、自分がしたこと、その結果、メモ
- **傾向**: 直近30日の推移、曜日別の平均、機嫌が悪いときのきっかけ、効果があった対応のランキング
- **ホーム画面に追加（PWA）**: オフラインでも開ける
- **ふたりで共有**: Firebase に保存し、共有コードで夫婦の端末を同期
- **リマインダー**: カレンダーに毎日の通知を登録。記録がない日はアプリ内でもお知らせ
- **バックアップ**: JSON で書き出し・読み込み

## 使い始め方

公開と共有の設定は [docs/SETUP.md](docs/SETUP.md) を参照してください。

Firebase の設定をしなくても、`public/` を任意の HTTPS サーバーに置けば
「この端末だけ」に保存するアプリとして使えます。

## 構成

| ファイル | 内容 |
| --- | --- |
| `public/index.html` | 画面 |
| `public/app.js` | 画面の動き |
| `public/store.js` | 保存先（端末内 / Firebase） |
| `public/firebase-config.js` | Firebase の設定値（初期値は `null` = 共有なし） |
| `public/sw.js`, `public/manifest.webmanifest`, `public/icons/` | PWA |
| `firestore.rules` | 共有データのアクセスルール |
| `tests/` | Firebase エミュレーターでの通しテスト |
