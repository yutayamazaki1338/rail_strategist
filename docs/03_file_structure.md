# 03. ファイル構成（File Structure）

実装ファイルは現在の配置で記載する。予定のファイルには「（予定）」を付ける。ソロのサーバー接続と盤面のコンポーネント分割を統合した構成を示す。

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
│   │   ├── messages/
│   │   │   └── protocol.ts        # ルーム名、メッセージ名、送受信データの型
│   │   ├── fixtures/
│   │   │   └── sampleBoardState.ts # サーバーと画面モックで共有する検証用盤面
│   │   └── engine/
│   │       ├── resolveSampleTurn.ts # 簡易ターン解決と移動候補の判定
│   │       ├── resolveSampleTurn.test.ts
│   │       ├── turnActions.ts     # 操作の下書きから自社の操作を取り出す
│   │       ├── random.ts          # 種を指定できる乱数とシャッフル
│   │       ├── random.test.ts
│   │       ├── startGame.ts       # ゲーム開始時の山札のシャッフル
│   │       └── startGame.test.ts
│   │
│   ├── client/                    # フロントエンド（2D路線図・操作UI）
│   │   ├── main.tsx               # React のエントリポイント
│   │   ├── App.tsx                # 画面の切り替え（タイトル、ソロ入室、マッチング、運行）
│   │   ├── mocks/                 # AWS/サーバ不要でUIを動かすためのモック
│   │   │   ├── mockMatchmaking.ts        # 協力プレイのマッチング（模擬）と Ready の状態遷移
│   │   │   └── mockMatchmaking.test.ts
│   │   ├── components/
│   │   │   ├── TitleMenu.tsx      # タイトルメニュー
│   │   │   ├── MatchingScreen.tsx # 協力プレイのマッチング画面
│   │   │   ├── SoloJoinScreen.tsx # ソロ入室中と失敗時の画面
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
│   │   └── network/
│   │       └── roomClient.ts      # Colyseus経由のソロ入室・操作確定・退出
│   │
│   └── server/                    # バックエンド（Node.js / TypeScript + Colyseus）
│       ├── engine/
│       │   ├── applyTurnActions.ts # 受信した操作の検証と反映
│       │   ├── applyTurnActions.test.ts
│       │   ├── applyActions.ts    # （予定）操作反映・入出庫・直通受け渡し
│       │   ├── evaluatePenalties.ts # （予定）減点判定
│       │   ├── spawnAndAdvance.ts # （予定）乗客発生と特殊列車の進行
│       │   └── botPolicy.ts       # （予定）簡易Botの行動決定
│       ├── rooms/
│       │   ├── GameRoom.ts        # ソロルームの確定盤面と1ターン解決
│       │   └── GameRoom.test.ts
│       ├── gameServer.ts          # HTTPサーバーへのColyseusの接続とルーム登録
│       └── index.ts               # サーバー起動と静的配信
│
├── Dockerfile                     # ビルドとサーバー実行用イメージ
├── .dockerignore
├── compose.yaml                   # ローカルでのDocker起動設定
├── index.html
├── vite.config.ts
├── package.json
└── tsconfig.json
```

## 協力プレイのマッチング実装で変更するファイル

[13 協力プレイのマッチング・入室機能仕様](13_matchmaking_requirements.md) の実装用。**新規4ファイル（実装3、結合テスト1）、既存修正6ファイル**を予定する。待機用のルームで検索を管理し、対戦ルームの枠を確保したうえで、既存の接続層から入室する構成とする。

### 工程1〜4のファイルと変更内容

工程0のソロ復旧は先行作業として扱う。下表の工程は実装順とファイルの担当を示す。コミットは1変更ずつとし、テストは対応する変更と同じコミットに含める。

| 工程 | ファイル | 区分 | 変更内容 |
| --- | --- | --- | --- |
| 1. 対戦ルームの枠管理 | `src/server/rooms/roomCapacity.ts` | 追加 | 全体10室・Bot用5室の上限判定と確保を一体で行う。入室前の確保も一度だけ数え、待機用ルームは対象外とする。作成失敗・取消時は枠を解放する。 |
| 1. 対戦ルームの枠管理 | `src/server/gameServer.ts` | 既存変更 | 同じサーバーの各対戦ルームから枠管理を共有できるようにする。 |
| 1. 対戦ルームの枠管理 | `src/server/rooms/GameRoom.ts` | 既存変更 | ソロルームの作成時に全体枠を確保し、破棄時に解放する。 |
| 2. 人同士の検索・キャンセル・入室 | `src/server/rooms/MatchmakingRoom.ts` | 追加 | 検索の受付と取消を扱う。成立した2人に同じルーム枠とA社・B社を割り当て、入室に必要な情報を各自に通知する。 |
| 2. 人同士の検索・キャンセル・入室 | `src/server/rooms/CoopGameRoom.ts` | 追加 | 割り当て済みの参加者を受け入れ、ルームの終了・破棄時に枠を解放する。 |
| 2. 人同士の検索・キャンセル・入室 | `src/server/rooms/MatchmakingRoom.test.ts` | 追加 | 2人の成立と入室、取消、最後の枠への同時申込みを検証する。 |
| 2. 人同士の検索・キャンセル・入室 | `src/server/gameServer.ts` | 既存変更 | 待機用と協力用のルームを登録する。 |
| 2. 人同士の検索・キャンセル・入室 | `src/shared/messages/protocol.ts` | 既存変更 | ルームの識別子と、検索・取消・成立・担当会社・入室に必要な通信型を定義する。 |
| 3. 60秒満了時のBot切り替え | `src/server/rooms/MatchmakingRoom.ts` | 工程2の追加分を変更 | 60秒で相手が見つからず空きがあればBot用ルーム枠を確保する。タイトルに戻る操作で確保した枠を解放する。 |
| 3. 60秒満了時のBot切り替え | `src/server/rooms/CoopGameRoom.ts` | 工程2の追加分を変更 | Bot相手のルームでも、割り当てられたプレイヤーが入室できるようにする。 |
| 3. 60秒満了時のBot切り替え | `src/shared/messages/protocol.ts` | 既存変更 | Bot案内と満室を判別する通知の型を整える。 |
| 3. 60秒満了時のBot切り替え | `src/server/rooms/MatchmakingRoom.test.ts` | 工程2の追加分を変更 | 60秒満了、Bot枠不足、タイトルに戻った際の枠解放を検証する。 |
| 4. 既存の画面を実マッチングにつなぐ | `src/client/network/roomClient.ts` | 既存変更 | 検索・取消の通信と、「運行開始」を押した時点での入室・退出を扱う。 |
| 4. 既存の画面を実マッチングにつなぐ | `src/client/components/MatchingScreen.tsx` | 既存変更 | 検索中・成立・Bot案内・満室をサーバーの結果に合わせて表示する。 |
| 4. 既存の画面を実マッチングにつなぐ | `src/client/App.tsx` | 既存変更 | 入室後に協力ルームの接続を保持し、既存の画面で入室完了を表示する。 |

## 運行画面の構成

運行画面は `src/client/components/BoardCanvas.tsx` を入口とする。`BoardCanvas` は画面を組み立てるだけで、描画の中身・ターン進行・座標計算はそれぞれのファイルに分けている。スタイルはすべて `BoardCanvas.css` の `bc-` クラスを使う。

### BoardCanvas の役割

- `useBoardTurn` を通じて状態と操作関数を受け取る。サーバー接続するソロの初期状態と操作確定の経路は [12](12_solo_integration_design.md) を参照する。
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
- **ターン解決**：`next()` で操作を締め切る。ソロはサーバーに解決を依頼し、協力プレイのモックはクライアントで `resolveSampleTurn` を呼ぶ。閉塞などの減点イベントと回収・溢れの情報から `ResolutionFx` を作り、途中経過（`afterMove` → `afterCollect` → 最終状態）を順に `display` に表示する。終了時はログ（`TurnLog`）を記録する。
- **演出タイマー**：フェーズは `operation → closing`（操作終了の暗転 `CLOSING_MS` = 800ms）`→ resolving` と進む。その後 `STEP_MS` = 1000ms ごとに `move → collect → penalty → spawn` と表示し、さらに 300ms 後に `done` として `operation` / `ready` / `finished` へ移る。タイマーは `reset()` とアンマウントのときに解除する。
- **やり直し**：協力プレイのモックは `reset()` で初期状態へ戻す。サーバー接続するソロはタイトルへ戻って再入室する。

### 補助ファイル

| ファイル | 役割 |
| --- | --- |
| `boardLayout.ts` | 盤面の論理座標をピクセル座標に変換し、線路・矢印の経路を計算する（描画専用。移動可否は判定しない） |
| `boardOrders.ts` | 指示・出庫予約の巡回順、指示の説明文、停止中の列車が進路をふさぐ警告（`computeWarnings`）を計算する |
| `resolutionFx.ts` | 解決演出の表示状態（`ResolutionFx`）、ステップの表示名（`STEP_LABEL`）、ログ（`TurnLog`）、ステップ判定用の集合 |
| `screenPhase.ts` | 画面フェーズ `ScreenPhase` とプレイモード `BoardMode` の型 |
| `src/shared/engine/resolveSampleTurn.ts` | 1ターンの簡易解決と、移動候補・既定の移動先・出庫先の判定（`getMoveOptions` / `getIntendedEdge` / `getReservedExitEdge` など） |
