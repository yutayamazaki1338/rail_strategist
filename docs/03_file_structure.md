<<<<<<< HEAD
rail_strategist/
├── docs/                          # 要件・設計ドキュメント
├── config/
│   └── presets/
│       ├── easy.json              # 難易度別パラメータ（初期配置・出現周期・減点値）
│       └── normal.json
├── src/
│   ├── shared/                    # フロント・サーバ共通の型定義・メッセージ定義
│   │   ├── types/
│   │   │   ├── board.ts           # ブロック・有向エッジ・駅・特殊拠点（車両基地/積み込み基地/終点車庫）の型
│   │   │   ├── train.ts           # 列車種別・現在位置（ブロック）・路線・運行状態の型
│   │   │   ├── passenger.ts       # 乗客・山札の型
│   │   │   └── game.ts            # ターン・フェーズ・要請・減点の型
│   │   ├── messages/
│   │   │   └── protocol.ts        # クライアント〜サーバ間のルーム名・メッセージ名・payload の型
│   │   ├── fixtures/
│   │   │   └── sampleBoardState.ts# 固定の検証用盤面（サーバーのソロ入室とクライアントのモックで共有）
│   │   └── engine/
│   │       ├── resolveSampleTurn.ts# 簡易版のターン解決と移動候補の取得（サーバーとクライアントで共有）
│   │       ├── turnActions.ts     # 画面の下書きから、送信する自社の操作（TurnActions）を取り出す
│   │       ├── random.ts          # 種を固定できる乱数とシャッフル（乱数の状態は GameState.rngState）
│   │       └── startGame.ts       # ゲーム開始時に山札をシャッフルする
│   │
│   ├── client/                    # フロントエンド（2D路線図・操作UI）
│   │   ├── mocks/                 # サーバ不要でUIを動かすためのモック（模擬マッチング）
│   │   ├── state/
│   │   │   ├── localActions.ts    # 未確定の列車操作（移動先選択）/要請の状態管理
│   │   │   └── timerView.ts       # 残り時間カウントダウン表示用ロジック
│   │   ├── components/
│   │   │   ├── BoardCanvas.tsx    # 2D路線図・駅・列車の描画
│   │   │   ├── TrainControls.tsx  # 列車ごとの移動先選択（停止・入出庫・直通を含む）UI
│   │   │   ├── SidebarStatus.tsx  # ターン・減点・カウントダウン・要請UI
│   │   │   └── CommitBar.tsx      # 「操作確定」ボタンと送信処理
│   │   └── network/
│   │       └── roomClient.ts      # Colyseus接続ラッパー（仮結合〜本番接続で差し替え）
│   │
│   └── server/                    # バックエンド（Node.js / TypeScript + Colyseus）
│       ├── engine/
│       │   ├── applyTurnActions.ts# 受け取った操作の検証と確定状態への反映（実装済み。ROOM-02）
│       │   ├── applyActions.ts    # 操作反映（ブロック移動）・拠点の入出庫・直通受け渡し（予定。現在は shared/engine の簡易版）
│       │   ├── evaluatePenalties.ts# 減点判定（定員オーバー・閉塞・王宮停止・貨物未到着）
│       │   ├── spawnAndAdvance.ts # 山札乗客発生・貨物/王宮カウントダウン・王宮自動進行
│       │   └── botPolicy.ts       # 簡易Botの行動決定
│       ├── rooms/
│       │   └── GameRoom.ts        # ステートマシン・タイマー・秘匿フィルタリング
│       ├── gameServer.ts          # Colyseus を http サーバーに載せ、ルームを登録する
│       └── index.ts               # サーバ起動エントリポイント（静的配信 + Colyseus）
│
├── Dockerfile                     # サーバーのイメージ（ビルド段で dist/ を作り、実行段で静的配信 + Colyseus を起動）
├── .dockerignore                  # イメージに持ち込まないもの（ホストの node_modules・dist など）
├── compose.yaml                   # docker compose up で上の Dockerfile をビルド・起動する（ポートは HOST_PORT）
├── package.json
└── tsconfig.json
=======
# 03. ファイル構成（File Structure）

実装済みのファイルは現在の配置で記載する。まだ存在しないファイルには「（予定）」を付ける。

```text
rail_strategist/
├── docs/                          # 要件・設計ドキュメント
├── config/                        # （予定）
│   └── presets/
│       ├── easy.json              # （予定）難易度別パラメータ（初期配置・出現周期・減点値）
│       └── normal.json            # （予定）
├── src/
│   ├── shared/                    # フロント・サーバ共通の型定義・メッセージ定義
│   │   ├── types/
│   │   │   ├── board.ts           # ブロック・有向エッジ・駅・特殊拠点（車両基地/積み込み基地/終点車庫）の型
│   │   │   ├── train.ts           # 列車種別・現在位置（ブロック）・路線・運行状態の型
│   │   │   ├── passenger.ts       # 乗客・山札の型
│   │   │   ├── game.ts            # ターン・フェーズ・要請・減点の型
│   │   │   └── game.test.ts       # game.ts の補助関数のテスト
│   │   └── messages/              # （予定）
│   │       └── protocol.ts        # （予定）クライアント〜サーバ間の送受信メッセージ型
│   │
│   ├── client/                    # フロントエンド（2D路線図・操作UI）
│   │   ├── main.tsx               # React のエントリポイント
│   │   ├── App.tsx                # 画面の切り替え（タイトル → マッチング → 運行画面）
│   │   ├── mocks/                 # AWS/サーバ不要でUIを動かすためのモック
│   │   │   ├── sampleBoardState.ts       # A社チュートリアル盤面の初期状態
│   │   │   ├── resolveSampleTurn.ts      # 1ターンの簡易解決と、移動候補・既定の移動先の判定
│   │   │   ├── resolveSampleTurn.test.ts
│   │   │   ├── mockMatchmaking.ts        # 協力プレイのマッチング（模擬）と Ready の状態遷移
│   │   │   └── mockMatchmaking.test.ts
│   │   ├── components/
│   │   │   ├── TitleMenu.tsx      # タイトルメニュー
│   │   │   ├── MatchingScreen.tsx # 協力プレイのマッチング画面
│   │   │   ├── Screens.css        # タイトル・マッチング画面のスタイル
│   │   │   ├── BoardCanvas.tsx    # 運行画面の組み立て（各レイヤー・パネルへのデータの受け渡し）
│   │   │   ├── BoardCanvas.css    # 運行画面全体のスタイル（各レイヤー・パネル共通）
│   │   │   ├── useBoardTurn.ts    # ターン進行（Ready・操作指示・ターン解決・演出タイマー）
│   │   │   ├── boardLayout.ts     # 盤面の描画座標と線路の経路の計算
│   │   │   ├── boardOrders.ts     # 指示の巡回順・指示の説明文・進路の警告
│   │   │   ├── boardOrders.test.ts
│   │   │   ├── resolutionFx.ts    # 解決演出の表示状態・ステップ名・ターンのログの型
│   │   │   ├── screenPhase.ts     # 画面フェーズ（ScreenPhase）とプレイモード（BoardMode）の型
│   │   │   ├── BoardStations.tsx  # 駅（ホーム・駅名看板・待機スロット）
│   │   │   ├── BoardRails.tsx     # 線路（本線・引き返し線・基地への線）
│   │   │   ├── BoardNodes.tsx     # ブロック（駅構内・駅間・境界）と特殊拠点（出庫ボタンを含む）
│   │   │   ├── BoardRouteArrows.tsx # 進行先・出庫予約・警告・候補の矢印
│   │   │   ├── BoardTrains.tsx    # 列車
│   │   │   ├── BoardTopBar.tsx    # 上部バー（山札・ターン・カウントダウン）と解決ステップの帯
│   │   │   └── BoardSidePanel.tsx # 右側パネル（減点・操作ボタン・要請・警告・ヘルプ・ログ）
│   │   ├── state/                 # （予定）
│   │   │   ├── localActions.ts    # （予定）未確定の列車操作（移動先選択）/要請の状態管理
│   │   │   └── timerView.ts       # （予定）残り時間カウントダウン表示用ロジック
│   │   └── network/               # （予定）
│   │       └── roomClient.ts      # （予定）Colyseus接続ラッパー（仮結合〜本番接続で差し替え）
│   │
│   └── server/                    # （予定）バックエンド（Node.js / TypeScript + Colyseus）
│       ├── engine/
│       │   ├── applyActions.ts    # 操作反映（ブロック移動）・拠点の入出庫・直通受け渡し
│       │   ├── evaluatePenalties.ts# 減点判定（定員オーバー・閉塞・王宮停止・貨物未到着）
│       │   ├── spawnAndAdvance.ts # 山札乗客発生・貨物/王宮カウントダウン・王宮自動進行
│       │   └── botPolicy.ts       # 簡易Botの行動決定
│       ├── rooms/
│       │   └── GameRoom.ts        # ステートマシン・タイマー・秘匿フィルタリング
│       └── index.ts               # サーバ起動エントリポイント
│
├── index.html
├── vite.config.ts
├── package.json
└── tsconfig.json
```

## 運行画面の構成

運行画面は `src/client/components/BoardCanvas.tsx` を入口とする。`BoardCanvas` は画面を組み立てるだけで、描画の中身・ターン進行・座標計算はそれぞれのファイルに分けている。スタイルはすべて `BoardCanvas.css` の `bc-` クラスを使う。

### BoardCanvas の役割

- `useBoardTurn(mode, PLAYER)` を呼び、状態と操作関数を受け取る（自社は A社 で固定）。
- 表示用の盤面 `display.board` から `computeBoardLayout` でレイアウトを求め、各レイヤーへ盤面データとレイアウトを渡す。
- `computeWarnings` で進路の警告を求め、警告の対象エッジを矢印へ、警告文を右側パネルへ渡す。
- マウスを乗せた列車の、選んでいない進行先（候補）を求めて矢印レイヤーへ渡す。
- 矢印の先端マーカー（`<defs>` の `bc-head*`）、操作終了の暗転、Ready 待ちのダイアログ、凡例を描画する。

### 画面の要素と担当ファイル

盤面（SVG）は表の上から順に重ねる（駅が最下層、列車が最上層）。

| 画面の要素 | ファイル | export | 受け取る主なデータ |
| --- | --- | --- | --- |
| 駅と待ち客（ホーム・駅名看板・待機スロット・人数） | `BoardStations.tsx` | `BoardStations` | `board: Board`、`layout`、`fx`（回収・溢れ・新しく来た客の強調） |
| 線路（緑線・青線・引き返し線 ↺・基地への線） | `BoardRails.tsx` | `BoardRails` | `board`、`layout` |
| 区画（駅構内・駅間・境界ブロック） | `BoardNodes.tsx` | `BlockShape` | `block`、`node`（NodeLayout）、`occupied` |
| 車両基地などの特殊拠点と出庫ボタン | `BoardNodes.tsx` | `FacilityShape` | `board`、`facility`、`node`、`blocked`、`disabled`、`onCycleExit` |
| 進行矢印（進行先・出庫予約・警告・ホバー時の候補） | `BoardRouteArrows.tsx` | `RouteArrows` | `state: GameState`（列車を参照するため）、`layout`、`warnEdges`、`ghostEdges` |
| 列車（進行・停止アイコン、黄色客の数、クリック・ホバー） | `BoardTrains.tsx` | `TrainToken` | `board`、`train`、`x`/`y`、`blocked`、`disabled`、`onCycle`、`onHover` |
| 上部バー（山札・ターン・王宮/貨物のカウントダウン・フェーズ） | `BoardTopBar.tsx` | `TopBar` | `state: GameState`、`company`、`phase`、`modeLabel` |
| 解決ステップの帯（4ステップと件数） | `BoardTopBar.tsx` | `StepBar` | `fx`、`messages` |
| 右側パネル（減点・操作ボタン・受け取った要請・警告・ヘルプ・ログ） | `BoardSidePanel.tsx` | `BoardSidePanel` | `score`、`phase`、`busy`、`requests`、`turn`、`warnings`、`log`、`onReady`/`onNext`/`onReset`/`onExit` |

右側パネルは表示専用で、状態は持たない。ボタンの処理は `useBoardTurn` の関数をコールバックとして受け取る。

### useBoardTurn が管理するもの

`useBoardTurn.ts` は運行画面のターン進行をまとめたカスタムフック。`state`（確定した状態）、`display`（解決演出中は途中経過、それ以外は `state`）、`phase`、`busy`（操作中以外）、`fx`、`pendingMessages`、`log` と、以下の操作関数を返す。

- **Ready**：協力プレイ（`coop`）は `phase = "ready"` から、ソロプレイは `"operation"` から始める。`ready()` は `pressReady`（`mockMatchmaking.ts`）で準備完了にし、全員がそろったら操作フェーズへ進む。協力プレイでは解決後、相手を `markOpponentReady` で準備済みにして次ターンの Ready 待ちへ戻る。
- **操作指示**：`cycleTrain(trainId)` は列車の指示を「進行先1 → 停止 → 進行先2 → …」の順に切り替える。`cycleExit(facilityId)` は出庫予約を「予約なし → 出庫先1 → 出庫先2」の順に切り替える。巡回の順番は `boardOrders.ts` の `getTrainCycle` / `getExitCycle` で決める。
- **ターン解決**：`next()` で操作を締め切り、`resolveSampleTurn` で1ターンを解決する。閉塞などの減点イベントと回収・溢れの情報から `ResolutionFx` を作り、途中経過（`afterMove` → `afterCollect` → 最終状態）を順に `display` に表示する。終了時はログ（`TurnLog`）を記録する。
- **演出タイマー**：フェーズは `operation → closing`（操作終了の暗転 `CLOSING_MS` = 800ms）`→ resolving` と進む。その後 `STEP_MS` = 1000ms ごとに `move → collect → penalty → spawn` と表示し、さらに 300ms 後に `done` として `operation` / `ready` / `finished` へ移る。タイマーは `reset()` とアンマウントのときに解除する。
- **やり直し**：`reset()` でタイマーを解除し、モードの初期状態へ戻す。

### 補助ファイル

| ファイル | 役割 |
| --- | --- |
| `boardLayout.ts` | 盤面の論理座標をピクセル座標に変換し、線路・矢印の経路を計算する（描画専用。移動可否は判定しない） |
| `boardOrders.ts` | 指示・出庫予約の巡回順、指示の説明文、停止中の列車が進路をふさぐ警告（`computeWarnings`）を計算する |
| `resolutionFx.ts` | 解決演出の表示状態（`ResolutionFx`）、ステップの表示名（`STEP_LABEL`）、ログ（`TurnLog`）、ステップ判定用の集合 |
| `screenPhase.ts` | 画面フェーズ `ScreenPhase` とプレイモード `BoardMode` の型 |
| `../mocks/resolveSampleTurn.ts` | 1ターンの簡易解決と、移動候補・既定の移動先・出庫先の判定（`getMoveOptions` / `getIntendedEdge` / `getReservedExitEdge` など） |
>>>>>>> 919a194b74121af0baa0db2de96aeef26f3d9820
