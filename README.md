# rail_strategist

**RAIL STRATEGIST** は、A社とB社の運行指令を2人で分担する、ブラウザ向けの協力型鉄道運行シミュレーション（デジタルボードゲーム）です。全25ターンを終えた時点で、2社の累積減点の合計が少ないほど高評価になります。

このリポジトリは、AWS のインフラ構築を学ぶチュートリアルの題材として、ゲームを実装するプロジェクトです。

## ゲーム画面

### タイトル画面

![タイトル画面](docs/assets/title_demo.png)

### プレイ画面

![プレイ画面](docs/assets/game_demo.png)

## 現在の状況

ソロプレイのサーバー接続を実装し、盤面をリファクタリングした `main` を `dev-server` に取り込みました。運行画面とターン解決のテストにマージの競合マーカーが残っているため、`npm run typecheck` は現在失敗します。ソロの接続を復旧した後、協力プレイの相手検索から入室までを実装します。協力プレイの現行コードには画面確認用のモックがあります。今回の完了条件は [docs/11](docs/11_backend_merge_documentation.md) を参照してください。

| 領域 | 状況 |
| --- | --- |
| 設計ドキュメント | ゲームデザイン、要件定義（Draft）、盤面・ターン・乗客のルール、画面仕様を [docs/](docs/README.md) にまとめた |
| 共有型定義（`src/shared/types`） | 盤面・列車・乗客/山札・ゲーム状態（ターン、フェーズ、要請、減点）の型とヘルパーを実装済み |
| タイトル画面 | 実装済み。チュートリアルは「準備中」で選択できない |
| マッチング画面 | 模擬。開始から5秒でマッチが成立し、自分をA社に割り当てる。キャンセルでタイトルへ戻る |
| 運行画面 | A社の一部区間（フェントンブリッジ〜ベクスリーフォード）を使う検証用の画面。列車の指示、出庫予約、解決演出、協力プレイの Ready 待ちのモックを含む。マージ後の動作確認は競合解消後に行う |
| ターン解決 | 簡易版（`shared/engine/resolveSampleTurn.ts`）。ソロはサーバーで、協力プレイのモックはクライアントで呼ぶ。未確定のルールは仮の挙動で処理する |
| サーバー（`src/server`） | Express の静的配信と、Colyseus でのソロ入室・初期盤面の受け渡し・操作確定と1ターン解決・退出を実装済み。マージ後の結合動作は再確認が必要（[docs/12](docs/12_solo_integration_design.md)） |
| 未着手 | 協力プレイの実マッチング、フェーズと操作時間のサーバー管理、秘匿フィルタリング、操作時間の計測、要請の送信、Bot、難易度プリセット、リザルト画面、B社盤面、AWS へのデプロイ |

## 技術スタック

- TypeScript / React 19
- Vite（開発サーバ・ビルド）
- Vitest（テスト）
- Node.js + Express（静的配信）、Colyseus 0.18（対戦ルーム）、tsx（サーバーの TypeScript 実行）
- 予定：単一の AWS EC2 で動かす（最大10ルーム・20同時接続を想定）

## 使い方

```bash
npm install        # 依存パッケージのインストール
npm run dev        # 開発サーバを起動（表示された URL をブラウザで開く）
npm test           # テストを実行（Vitest）
npm run typecheck  # 型チェック
npm run build      # 型チェックのあと本番ビルド（dist/ に出力）
```

### サーバー経由で起動する

```bash
npm run serve      # ビルド（dist/ を作成）→ サーバー起動 を一度に行う
```

ブラウザで `http://localhost:2567` を開くと、タイトル画面が表示されます。

- 初回やパッケージを更新したあとは、先に `npm install` を実行してください。
- ビルド済みの `dist/` をそのまま配信するだけなら `npm start` を使います。
- ポートは環境変数 `PORT` で変えられます（例：`PORT=3000 npm start`）。
- `dist/` がない場合は、ビルドを促すメッセージを出して終了します。
- 画面の開発（ホットリロード）は `npm run dev` を使います。ソロプレイの入室にはサーバーが必要なので、別の端末で `npm run serve` を起動したままにしてください（開発時は `http://localhost:2567` に接続します）。

### Docker で起動する

Docker（Windows では Docker Desktop）が動いていれば、Node.js を入れなくても起動できます。

```bash
docker compose up --build    # イメージを作って（中で npm ci → npm run build）サーバーを起動する
docker compose down          # 止めて、コンテナを片付ける
```

ブラウザで `http://localhost:2567` を開くと、タイトル画面が表示されます。

- `up` に `-d` を付けると裏で動かせます。ログは `docker compose logs -f` で見られます。
- `-d` なしで動かしているときは Ctrl+C で止まります（コンテナを消すには続けて `docker compose down`）。
- ホスト側のポートは環境変数 `HOST_PORT` で変えられます（例：PowerShell なら `$env:HOST_PORT=3000; docker compose up --build`、`http://localhost:3000` で開く）。
- ソースを変えたら `--build` を付けて起動し直してください。イメージにはビルド時点のソースが入ります。
- `npm run serve` と同じポート 2567 を使うので、同時には起動できません。
- compose を使わない場合は `docker build -t rail-strategist .` → `docker run --rm -p 2567:2567 rail-strategist` でも同じように動きます。
- イメージは `Dockerfile` の2段構成で作ります。ビルド段で型チェックと `dist/` の作成を行い、実行段には `dist/`・`src/server`・`src/shared` と依存パッケージだけを置きます。

## 画面の流れ

```text
タイトル
 ├─ チュートリアル ─→ （準備中）
 ├─ ソロプレイ ───→ 入室中（サーバーのルームを作成）─→ 運行画面（ソロ）
 │                    └─ 失敗・キャンセル ─→ タイトル
 └─ 協力プレイ ───→ マッチング（模擬）
                      ├─ キャンセル ─→ タイトル
                      └─ マッチ成立 → 運行開始 ─→ 運行画面（Ready 待ちから開始）
```

運行画面での操作：

- 列車をクリックすると、指示が「進行先1 → 停止 → 進行先2 → …」の順に切り替わる
- 車両基地の「出庫」ボタンで、出庫先の予約を切り替える
- 「次のターンへ進む」で操作を終え、解決演出（列車移動 → 乗客回収 → 減点 → 乗客・特殊列車の発生）を見て次のターンへ進む

## ディレクトリ構成

```text
rail_strategist/
├── docs/                        # 設計ドキュメント（docs/README.md に一覧と読み方）
│   └── assets/                  #   図版・スクリーンショット
├── src/
│   ├── shared/
│   │   ├── types/               # クライアント・サーバ共通の型定義（盤面・列車・乗客・ゲーム状態）
│   │   ├── messages/protocol.ts # ルーム名・メッセージ名・payload の型
│   │   ├── fixtures/            # 固定の検証用盤面（サーバーとモックで共有）
│   │   └── engine/              # 簡易版のターン解決（サーバーとクライアントで共有、テスト付き）
│   ├── server/
│   │   ├── index.ts             # サーバー起動（dist/ の静的配信 + Colyseus）
│   │   ├── gameServer.ts        # Colyseus の設定とルーム登録
│   │   └── rooms/GameRoom.ts    # 対戦ルーム（ソロの入室・初期盤面・操作確定と1ターン解決）
│   └── client/
│       ├── App.tsx              # 画面の切り替え（タイトル / 入室中 / マッチング / 運行）
│       ├── components/          # TitleMenu・SoloJoinScreen・MatchingScreen・BoardCanvas（運行画面）
│       ├── network/             # Colyseus 接続ラッパー
│       └── mocks/               # 模擬マッチング（テスト付き）
├── index.html
├── package.json
├── tsconfig.json
└── vite.config.ts
```

サーバを含めた最終的なファイル配置の予定は [docs/03_file_structure.md](docs/03_file_structure.md) にあります。

## ドキュメント

設計ドキュメントの一覧と、目的別の読み方は [docs/README.md](docs/README.md) を参照してください。ゲーム全体を把握するなら、[00 ゲームデザイン概要書](docs/00_gamedesign_abstract.md) → [01 要件定義書](docs/01_requirements..md) の順に読むのがおすすめです。

要件定義書は Draft のため、未確定のルール（移動先の競合、貨物の到着条件、山札のドロー枚数など）は 01 の「5. 未確定事項」で管理しています。

## ライセンス

[LICENSE](LICENSE) を参照してください。
