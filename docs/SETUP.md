# きもちメモ　公開と「ふたりで共有」の設定手順

所要時間は 15 分ほどです。費用はかかりません（Firebase の無料プラン「Spark」で動きます）。

## 1. Firebase プロジェクトを作る

1. <https://console.firebase.google.com/> に Google アカウントでログイン
2. 「プロジェクトを作成」→ 名前は例えば `kimochi-memo` → Google アナリティクスは **オフ** でOK

## 2. 匿名ログインを有効にする

ふたりの端末を見分けるために使います（メールアドレスやパスワードの登録は不要です）。

1. 左メニュー「構築」→「Authentication」→「始める」
2. 「ログイン方法」タブ →「匿名」→ **有効にする** → 保存

## 3. データベースを作る

1. 左メニュー「構築」→「Firestore Database」→「データベースを作成」
2. ロケーションは `asia-northeast1 (Tokyo)`
3. 「本番環境モードで開始」を選んで作成
   （アクセスルールは手順 5 でこのリポジトリの `firestore.rules` を反映します）

## 4. 設定値をアプリに入れる

1. 左上の歯車 →「プロジェクトの設定」→ 下の「マイアプリ」→ ウェブ（`</>`）アイコン
2. アプリのニックネームを入れて登録（Firebase Hosting のチェックは不要）
3. 表示された `firebaseConfig = { ... }` の中身を、`public/firebase-config.js` に貼り付けます

```js
export const firebaseConfig = {
  apiKey: "AIza...",
  authDomain: "kimochi-memo-xxxx.firebaseapp.com",
  projectId: "kimochi-memo-xxxx",
  storageBucket: "kimochi-memo-xxxx.firebasestorage.app",
  messagingSenderId: "1234567890",
  appId: "1:1234567890:web:abcdef",
};
```

> この値は秘密情報ではありません（Webアプリに埋め込む前提の値です）。
> データを守っているのは `firestore.rules` のアクセスルールです。

## 5. 公開する（Firebase Hosting）

Node.js が入ったパソコンで、このリポジトリのフォルダから実行します。

```sh
npx firebase-tools login
npx firebase-tools use --add          # 作ったプロジェクトを選ぶ（別名は default で OK）
npx firebase-tools deploy --only hosting,firestore:rules
```

最後に表示される `https://<プロジェクトID>.web.app` がアプリのURLです。
アプリを更新したときも、同じ `deploy` コマンドを実行するだけです。
（`public/sw.js` の `VERSION` を上げると、スマホ側も確実に新しい版に切り替わります）

## 6. スマホで使い始める

1. スマホで URL を開き、**先にホーム画面に追加** します
   - iPhone: Safari の共有ボタン（□に↑）→「ホーム画面に追加」
   - Android: Chrome のメニュー（︙）→「アプリをインストール」
2. **ホーム画面のアイコンから** 開き、設定 →「ふたりで共有」→ 呼び名を入れて「新しく共有を始める」
3. 表示された共有コード（例 `ABCDE-FGH23`）を相手に伝え、相手もホーム画面に追加してから「参加」に入力

> iPhone では、Safari とホーム画面のアプリで保存場所が別々です。
> 共有の設定はホーム画面のアプリで行ってください。

## 7. リマインダー

設定 →「記録のリマインダー」で時刻を選び、

- iPhone / Mac:「カレンダーに追加」→ カレンダーに毎日の予定（通知つき）が登録されます
- Android / Google カレンダー:「Googleカレンダー」→ 保存

その時刻を過ぎてもその日の記録がないときは、アプリの記録画面にもお知らせが出ます。

## 困ったとき

- **共有コードを忘れた**: 共有中の端末の 設定 →「ふたりで共有」にいつでも表示されています。
- **スマホを変えた／アプリのデータを消した**: 新しい端末で同じ共有コードを入力すれば、元の記録が見られます（最大4台まで）。
- **バックアップ**: 設定 →「データのバックアップ」→ 書き出し。

## 開発者向け: テスト

Java と Node.js が必要です。Firebase エミュレーターで、ふたりの端末の同期とアクセスルールを確認します。

```sh
cd tests
npm install
npx playwright install chromium   # 初回のみ
npm test
```
