# 03. ファイル構成（File Structure）

実装ファイルは現在の配置で記載する。予定のファイルには「（予定）」を付ける。ソロのサーバー接続と盤面のコンポーネント分割を統合した構成を示す。

```text
rail_strategist/
├── docs/                          # 要件・設計ドキュメント
│   └── assets/story/              # ストーリーモードの素材（ビルドで取り込む。docs/23）
│       ├── shared/                # 全ステージ共通の素材（backgrounds/・portraits/ はPNG、bgm/ はMP3）
│       └── stage-NN/              # ステージ固有の台本（.txt）と練習盤面（.boards.json）
├── public/
│   ├── favicon.svg                # タブのアイコン（ビルド時に dist/ の直下へコピーされる）
│   ├── audio/table-a-minor.mp3    # タイトル系画面のBGM（旧曲 evening-commute.mp3 も残す。docs/18）
│   └── video/menu/                # メニューの背景動画（MP4 4本。ビルド時に dist/video/menu/ へコピーされる。docs/22）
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
│   │   ├── board/                 # 全盤面
│   │   │   ├── fullBoard.ts       # A社・B社の全盤面（10駅・66ブロック・特殊拠点6か所・引き返し線4本）の生成。チュートリアル盤面とは独立
│   │   │   └── fullBoard.test.ts  # 件数・接続・引き返し線・境界の検証
│   │   ├── fixtures/
│   │   │   ├── sampleBoardState.ts # サーバーと画面モックで共有する検証用盤面（A社3駅のチュートリアル規模。全盤面とは別）
│   │   │   ├── coopGameState.ts   # 全盤面を使用する人同士の協力プレイ用検証状態
│   │   │   └── coopGameState.test.ts # 初期状態の構造、参照、山札、独立性の検証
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
│   │   ├── App.tsx                # 画面の切り替え（タイトル、ソロ入室、マッチング、運行。開発時のみ盤面デザインのプレビュー）
│   │   ├── mocks/                 # AWS/サーバ不要でUIを動かすためのモック
│   │   │   ├── mockMatchmaking.ts        # 協力プレイのマッチング（模擬）と Ready の状態遷移
│   │   │   ├── mockMatchmaking.test.ts
│   │   │   └── fullBoardPreviewState.ts  # 全盤面に描画確認用の仮の列車・乗客・格納を載せたゲーム状態（正式な初期配置ではない）
│   │   ├── story/                 # ストーリーモード（docs/20、docs/23）
│   │   │   ├── storyAssets.ts     # 共通素材の登録・名前解決・重複検知と、台本で使う画像の抽出
│   │   │   ├── storyStages.ts     # ステージの登録（ID・表示名・台本・盤面）と、読み込み時の参照の検証
│   │   │   ├── storyScript.ts     # 台本の解析
│   │   │   ├── practiceBoard.ts   # 練習盤面の読み込み
│   │   │   ├── practiceTurn.ts    # 練習盤面のターン解決と出現イベントの適用
│   │   │   ├── storyCheckpoint.ts # 台本の進行と盤面を一組で保存・復帰するチェックポイント
│   │   │   ├── storyProgress.ts   # 台本の進行、操作条件と分岐の判定、再試行・チェックポイントの境界
│   │   │   ├── storyCheckpoint.test.ts # チェックポイントの解析・保存・復帰の検証
│   │   │   ├── storyStage2.test.ts # ステージ2の通し進行と失敗ルートの検証
│   │   │   ├── StoryScreen.tsx    # ステージ画面
│   │   │   └── StoryDialogue.tsx  # 台詞と立ち絵の表示
│   │   ├── components/
│   │   │   ├── TitleMenu.tsx      # タイトルメニュー（開発時のみ盤面デザインのプレビューへの項目を表示）
│   │   │   ├── SoloModeMenu.tsx   # ソロのモード選択と、ストーリーのステージ選択
│   │   │   ├── MenuPlate.tsx      # タイトルとソロのメニューで共通の選択ボタン
│   │   │   ├── menuVideoPlaylist.ts # 背景動画のURLと再生順、背景を使う画面の判定
│   │   │   ├── menuVideoPlayback.ts # 背景動画の再生・フェード・失敗時の切り替え・停止（React 非依存）
│   │   │   ├── menuVideoPlayback.test.ts # 再生リストと再生制御の検証
│   │   │   ├── MenuBackground.tsx # 背景動画の表示。動きの軽減設定とタブの表示状態を反映する
│   │   │   ├── MenuBackground.css # 背景の枠、動画の重ね順・暗幕・フェード
│   │   │   ├── menuSatireContent.ts # メニューの風刺文の型・文面・配置領域・画面の状態ごとの定義（docs/22 9章）
│   │   │   ├── MenuSatire.tsx     # 風刺文の表示（タイトルの4領域と、他の画面の状態別の書き込み。操作は持たない）
│   │   │   ├── MenuSatire.css     # 掲示面の構成、書き込み4種の書式、画面幅による再配置。Screens.css は局所的に上書き
│   │   │   ├── menuScreens.test.tsx # メニュー画面・背景・風刺の描画の回帰検証
│   │   │   ├── AudioSettingsDialog.tsx # 音量設定ダイアログ
│   │   │   ├── AudioSettingsDialog.css # 音量設定ダイアログと「設定」ボタンのスタイル
│   │   │   ├── MatchingScreen.tsx # 協力プレイのマッチング画面
│   │   │   ├── SoloJoinScreen.tsx # ソロ入室中と失敗時の画面
│   │   │   ├── Screens.css        # タイトル・モード選択・入室・マッチング・注意の各画面の共通スタイル
│   │   │   ├── BoardCanvas.tsx    # 運行画面の組み立て。共通の描画部分と、2つの入口（ソロ・Bot相手の BoardCanvas、人同士のサーバー同期の CoopBoardCanvas）
│   │   │   ├── BoardCanvas.css    # 運行画面全体のスタイル（各レイヤー・パネル共通）
│   │   │   ├── useBoardTurn.ts    # ターン進行（Ready・操作指示・ターン解決・演出タイマー）
│   │   │   ├── useCoopBoardTurn.ts # 人同士のサーバー同期と操作・演出を画面に接続するフック（通信の購読・要求、下書き、残り時間、演出の進行、終了処理）
│   │   │   ├── boardView.ts      # 運行画面共通の表示型と公開状態の変換、担当会社別の操作権
│   │   │   ├── boardView.test.ts # 表示データ・操作権・操作抽出の検証
│   │   │   ├── coopClientState.ts # 確定状態、下書き、revision、操作受付状態、締切の管理（React 非依存）
│   │   │   ├── coopClientState.test.ts # 同期順序・操作受付・締切・終了の検証
│   │   │   ├── boardLayout.ts     # 盤面の描画座標と線路の経路の計算（全盤面の引き返し線の向き・終点車庫への線・拠点の寸法・会社の領域・上下の景観帯に対応）
│   │   │   ├── boardLayout.test.ts # 全盤面・公開盤面・チュートリアル盤面・練習盤面の座標・経路・装飾帯の検証
│   │   │   ├── boardSceneryProfiles.json # 10駅の景観プロフィール（テーマ・シード・部品数・目印）と練習盤面の対応
│   │   │   ├── boardSceneryProfiles.ts # 景観定義の型・検証・駅IDからの解決と汎用へのフォールバック
│   │   │   ├── boardSceneryProfiles.test.ts # 定義の網羅性・解決・不正値の検証
│   │   │   ├── boardSceneryLayout.ts # 駅ごとの区間と装飾帯に、シードで景観部品を配置する計算（描画に依存しない）
│   │   │   ├── boardSceneryLayout.test.ts # 配置の収まり・安定性・公開盤面・練習盤面の検証
│   │   │   ├── BoardSceneryArt.tsx # 景観・駅舎・拠点の建物の共通 SVG 部品
│   │   │   ├── BoardScenery.tsx   # 地面と景観の最背面レイヤー（装飾のみ）
│   │   │   ├── boardGraphics.test.tsx # SVG 描画・情報の保持・秘匿の回帰検証
│   │   │   ├── BoardDesignPreview.tsx # 全盤面の表示専用プレビュー画面（開発用。操作・通信なし）
│   │   │   ├── boardOrders.ts     # 指示の巡回順・指示の説明文・進路の警告
│   │   │   ├── boardOrders.test.ts
│   │   │   ├── resolutionFx.ts    # 解決演出の表示状態・ステップ名・ターンのログの型と、サーバー受信の公開イベントからの演出情報・ログの生成
│   │   │   ├── resolutionFx.test.ts # 公開イベントに基づく演出・ログの検証
│   │   │   ├── screenPhase.ts     # 画面フェーズ（ScreenPhase）とプレイモード（BoardMode）の型
│   │   │   ├── BoardStations.tsx  # 駅（構内・番線ごとのホーム・駅舎・駅名看板・待機スロット）
│   │   │   ├── BoardRails.tsx     # 線路（道床・枕木・レール・識別線。本線・引き返し線・拠点への線）
│   │   │   ├── BoardNodes.tsx     # 閉塞区間（駅構内・駅間・境界）と特殊拠点（建物・出庫ボタンを含む）
│   │   │   ├── BoardRouteArrows.tsx # 進行先・出庫予約・警告・候補の矢印
│   │   │   ├── BoardTrains.tsx    # 列車（蒸気機関車と客車・貨車）
│   │   │   ├── BoardTopBar.tsx    # 上部バー（担当会社・山札・ターン・カウントダウン・フェーズ・操作残り時間）と解決ステップの帯
│   │   │   └── BoardSidePanel.tsx # 右側パネル（減点・主ボタン・同期状況・要請・警告・ヘルプ・ログ）
│   │   ├── state/                 # （予定）
│   │   │   ├── localActions.ts    # （予定）未確定の列車操作（移動先選択）/要請の状態管理
│   │   │   └── timerView.ts       # （予定）残り時間カウントダウン表示用ロジック
│   │   └── network/
│   │       ├── roomClient.ts      # Colyseus経由のソロ・マッチング・協力入室と、協力プレイの初期状態・Ready・操作確定の要求、状態・解決・中断の通知の購読
│   │       └── roomClient.test.ts # 協力プレイの通信ラッパーの結合テスト（SDK の2クライアント）
│   │
│   └── server/                    # バックエンド（Node.js / TypeScript + Colyseus）
│       ├── engine/
│       │   ├── applyTurnActions.ts # 受信した操作の検証と反映
│       │   ├── applyTurnActions.test.ts
│       │   ├── clientGameView.ts  # 担当会社別の公開状態・解決結果の生成と秘匿
│       │   ├── clientGameView.test.ts # 状態・途中経過・イベントの秘匿の検証
│       │   ├── coopSession.ts    # 協力プレイの確定状態・フェーズ・Ready・操作確定・ターン解決の管理
│       │   ├── coopSession.test.ts # 同期・締切・重複操作・終了処理の検証
│       │   ├── applyActions.ts    # （予定）操作反映・入出庫・直通受け渡し
│       │   ├── evaluatePenalties.ts # （予定）減点判定
│       │   ├── spawnAndAdvance.ts # （予定）乗客発生と特殊列車の進行
│       │   └── botPolicy.ts       # （予定）簡易Botの行動決定
│       ├── rooms/
│       │   ├── GameRoom.ts        # ソロルームの確定盤面と1ターン解決
│       │   ├── GameRoom.test.ts
│       │   ├── CoopGameRoom.ts    # 協力プレイの対戦ルーム（入室・退出、人同士の状態同期・ターン進行）
│       │   ├── CoopGameRoom.test.ts # 2クライアントの状態同期・ターン進行の結合テスト
│       │   ├── MatchmakingRoom.ts # マッチング・取消・席予約・入室期限判定
│       │   ├── MatchmakingRoom.test.ts
│       │   └── roomCapacity.ts   # 全体10室・Bot用5室の枠管理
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

## 全盤面デザインの実装で変更するファイル

[04 路線図・盤面レイアウト定義](04_board_layout.md) の全盤面（10駅・66ブロック・特殊拠点6か所・引き返し線4本）のデザインを完成させる実装用。データ構造と描画の仕様は [06 7章](06_board_data_model.md) を参照する。**新規5ファイル（実装3、テスト2）、変更10ファイル（設計書3、実装7）、検証1工程**を予定する。既存のチュートリアル盤面（`sampleBoardState.ts`）と、それを使うソロ・協力プレイの画面は変更しない。

### 工程1〜9のファイルと変更内容

工程は実装順とファイルの担当を示す。コミットは1変更ずつとし、テストは対応する変更と同じコミットに含める。ゲームルール、通信処理、ターン処理は変更しない。正式な列車・乗客の初期配置は対象外とする。

| 工程 | 機能 | ファイル | 区分 | 変更内容 |
| --- | --- | --- | --- | --- |
| 1 | 設計書整備 | `docs/04_board_layout.md` | 変更 | 関連ドキュメントと検証項目に、全盤面データ・プレビューとの対応を追記する。盤面の仕様は変更しない。 |
| 1 | 設計書整備 | `docs/06_board_data_model.md` | 変更 | 全盤面データの生成方法、チュートリアルデータとの分離、プレビューの構成、描画仕様の追加を7章に追記する。検証項目は8章へ移す。 |
| 1 | 設計書整備 | `docs/03_file_structure.md` | 変更 | 追加予定のファイルをツリーに反映し、この工程表を追加する。 |
| 2 | 盤面データ生成 | `src/shared/board/fullBoard.ts` | 新規 | `createFullBoard()` で、A社・B社と直通境界を1つのグラフとして生成する（ノード72、駅10、エッジ100）。04 の駅・駅間・拠点・引き返し線の表から組み立て、ID は 06 7.1章の規則に従う。待機乗客・格納・列車は空とする。 |
| 2 | 盤面データ単体テスト | `src/shared/board/fullBoard.test.ts` | 新規 | 件数（通常ブロック66、駅10、エッジ種別ごとの本数）、緑線は西行き・青線は東行き、引き返し線は待避線どうしの4本のみ、各拠点の入庫元・出庫先、境界ブロックが1回だけ生成されること、チュートリアル盤面と重なる ID の一致、呼び出しごとに新しいオブジェクトを返すことを検証する。 |
| 3 | 描画座標・経路計算 | `src/client/components/boardLayout.ts` | 変更 | 引き返し線を接続元路線の進行方向の外側へ張り出す（左右半分の判定をやめる）。終点車庫への線を横方向の折れ線にする。拠点の大きさを種別ごとに決める。会社の領域・境界の座標を求める。チュートリアル盤面の結果は変えない。 |
| 3 | 描画座標単体テスト | `src/client/components/boardLayout.test.ts` | 新規 | 全盤面の全ノード・全エッジに座標・経路が得られること、引き返し線の向き、チュートリアル盤面のレイアウトが変わらないことを検証する。 |
| 4 | 線路描画 | `src/client/components/BoardRails.tsx` | 変更 | 車両基地・積み込み基地・終点車庫への線を種別ごとに描き分ける。会社の境界の線路を示す。 |
| 5 | ブロック・特殊拠点描画 | `src/client/components/BoardNodes.tsx` | 変更 | 直通境界ブロックの表示、積み込み基地（港湾・山岳）と終点車庫の外観、所属会社の表示を追加する。 |
| 6 | 駅描画 | `src/client/components/BoardStations.tsx` | 変更 | 10駅の駅名看板と待機スロットを、会社の色と長い駅名に対応させる。 |
| 7 | 盤面スタイル定義 | `src/client/components/BoardCanvas.css` | 変更 | 工程4〜6で使う `bc-` クラスを追加する。既存クラスの見た目は変えない。 |
| 8 | プレビュー用仮データ | `src/client/mocks/fullBoardPreviewState.ts` | 新規 | 全盤面に描画確認用の仮の列車・待機乗客・拠点の格納を載せたゲーム状態を作る。各種類のブロックに列車を置き、満員の駅、3/3 の終点車庫、貨物待機の積み込み基地を含める。 |
| 8 | 描画コンポーネント統合 | `src/client/components/BoardDesignPreview.tsx` | 新規 | 既存の描画コンポーネントを `computeBoardLayout` の結果で重ね、全盤面を表示専用で描く。凡例とタイトルへ戻るボタンを置く。`useBoardTurn` と通信は使わない。 |
| 8 | 開発用画面への接続 | `src/client/App.tsx` | 変更 | 画面 `boardPreview` を追加する。開発時（`import.meta.env.DEV`）のみ到達できる。 |
| 8 | 開発用画面への接続 | `src/client/components/TitleMenu.tsx` | 変更 | 開発時のみ、盤面デザインのプレビューへの項目を表示する。本番ビルドでは既存の3項目のままとする。 |
| 9 | 統合テスト | ブラウザでの描画確認・回帰テスト・型チェック・ビルド | 検証 | 全盤面の描画（駅・線路・ブロック・拠点・引き返し線・境界）をブラウザで確認する。既存テストの回帰、型チェック、ビルドを通し、チュートリアル盤面の運行画面が変わらないこと、本番ビルドからプレビューへ到達できないことを確認する。 |

## 協力プレイのゲーム状態管理・同期通信の実装で変更するファイル

[14 協力プレイのゲーム状態管理・同期通信設計](14_coop_sync_design.md) の実装履歴。`dev-coop-sync` で人同士のサーバー側同期基盤を実装し、PR #12 でマージ済み。**新規8ファイル（設計書1、実装3、テスト4）、既存変更5ファイル（ドキュメント3、実装2）**。クライアント運行画面への接続は次節で扱う。

### 工程1〜8のファイルと変更内容

設計書整備 → 機能別実装・単体テスト → 対戦ルーム統合 → 結合テストの順に行う。コミットは1変更ずつとし、単体テストは対応する変更と同じコミットに含める。各工程の完了を確認してから次の工程へ進む。明示的な指示なしにステージング・コミット・プッシュ・PR作成を行わない。

| 工程 | 機能 | ファイル | 区分 | 変更内容 |
| --- | --- | --- | --- | --- |
| 1 | 設計書整備 | `docs/14_coop_sync_design.md` | 新規 | 初期状態、受信者別の秘匿、フェーズ・締切、通信、退出、検証項目、暫定判断を定義する。 |
| 1 | 設計書整備 | `docs/03_file_structure.md` | 変更 | ファイル構成ツリーとこの工程表を追加・更新する。 |
| 1 | 設計書整備 | `docs/README.md` | 変更 | 新しい設計書を文書一覧と読み方に追加する。 |
| 2 | 初期ゲーム状態生成 | `src/shared/fixtures/coopGameState.ts` | 新規 | `createFullBoard()` を利用し、両社が操作できる検証用初期状態、各社31枚の山札、Ready・スコア等を生成する。正式な初期配置やプレビュー用仮データとは分離する。 |
| 2 | 初期状態単体テスト | `src/shared/fixtures/coopGameState.test.ts` | 新規 | 駅・ブロック・拠点、列車と格納の参照、会社別山札、固定種での再現性、ルーム間の独立性を検証する。 |
| 3 | 情報配信・秘匿 | `src/server/engine/clientGameView.ts` | 新規 | `GameState` から受信会社別の `ClientGameView`、途中経過、公開可能な解決イベントを構築する。非公開の相手状態・山札・乱数・未確定操作・ログを除く。 |
| 3 | 情報秘匿単体テスト | `src/server/engine/clientGameView.test.ts` | 新規 | 両社の公開範囲、境界・エッジの扱い、解決結果の秘匿、元状態を変更しないことを検証する。 |
| 4 | 通信プロトコル | `src/shared/messages/protocol.ts` | 変更 | `COOP_MESSAGE` と初期状態・Ready・操作確定・状態更新・解決・中断の各通信型を追加する。既存ソロ・マッチング用の定義は維持する。 |
| 5 | ゲーム進行・同期管理 | `src/server/engine/coopSession.ts` | 新規 | 確定ゲーム状態を管理し、両社Readyで操作開始、60秒の締切、操作の検証・保持、両社提出または締切で一度だけ解決、次ターン・終了・中断を扱う。既存の操作検証と簡易ターン解決を再利用する。 |
| 5 | ゲーム進行単体テスト | `src/server/engine/coopSession.test.ts` | 新規 | フェーズ・時刻・担当会社・操作の検証、未提出・重複・締切競合、直通・25ターン終了・中断を検証する。 |
| 6 | 対戦ルームへの統合 | `src/server/rooms/CoopGameRoom.ts` | 変更 | 人同士の対戦ルームに状態管理・受信者別配信・操作タイマーを接続する。席予約の認証情報から担当会社を決める。入室期限、枠解放、Bot用ルームの既存挙動を維持する。 |
| 7 | README更新 | `README.md` | 変更 | サーバー同期基盤の実装範囲、検証方法、ブラウザ運行画面との接続が未実装であることを追記する。 |
| 8 | 結合テスト | `src/server/rooms/CoopGameRoom.test.ts` | 新規 | SDKの2クライアントでマッチングから入室、初期状態、Ready、操作確定、締切、解決配信、終了・退出を検証する。両社のペイロードの秘匿と複数ルームの独立性も確認する。 |
| 8 | 最終検証 | 既存テスト一式・型チェック・ビルド | 検証 | `npm test`、`npm run typecheck`、`npm run build` を実行し、既存ソロ・マッチング・Bot入室・盤面プレビューへの影響を確認する。実施結果と未確認項目を報告する。 |

既存の `fullBoard.ts`、`types/game.ts`（`GameState` / `ClientGameView`）、`types/passenger.ts`、`startGame.ts`、`applyTurnActions.ts`、`resolveSampleTurn.ts`、`gameServer.ts`、`MatchmakingRoom.ts`、`roomCapacity.ts` は原則として再利用する。対象範囲外の変更が必要と判明した場合は理由を報告し、先に設計・工程表を見直す。今回の設計書整備では実装コードを変更しない。

## 協力プレイのクライアント・サーバー結合で変更するファイル

[15 協力プレイのクライアント・サーバー結合設計](15_coop_client_integration_design.md) の実装用。`dev-coop-client` で人同士の協力プレイの運行画面を前PRの同期基盤に接続する。**新規8ファイル（設計書1、実装3、テスト4）、既存変更20ファイル（ドキュメント5、実装13、既存テスト2）**を予定する。既存ソロ・Bot相手のモック・開発用プレビューは維持する。サーバー側のロジック、正式な初期配置、難易度・Bot行動・要請送信・専用リザルト画面は対象外。

### 工程1〜10のファイルと変更内容

設計書 → 機能単位の実装と対応するテスト → 画面への統合 → 最終検証の順に行う。コミットは1変更ずつとし、対応するテストは同じコミットに含める。最終検証はテストコード作成と分離する。各工程で変更内容・テスト結果・推奨コミットメッセージ（日本語）を報告して停止し、ユーザーの明示的な指示なしに git add、git commit、git push、PR作成を行わない。

| 工程 | 機能 | ファイル | 区分 | 変更内容 |
| --- | --- | --- | --- | --- |
| 1 | 設計書整備 | `docs/15_coop_client_integration_design.md` | 新規 | 通信、会社別の表示、同期、確定と下書き、操作締切、演出、終了処理、検証項目を定義する。 |
| 1 | 設計書整備 | `docs/03_file_structure.md` | 変更 | ファイル構成と工程表を反映する。 |
| 1 | 設計書整備 | `docs/README.md` | 変更 | 新規設計書と目的別の読み方を追加する。 |
| 2 | 通信接続 | `src/client/network/roomClient.ts` | 変更 | 既存の協力入室セッションに初期状態、Ready、操作確定、状態・解決・中断通知の購読と解除を追加する。要求・切断・公開拒否理由を扱う。 |
| 2 | 通信接続 | `src/client/components/MatchingScreen.tsx` | 変更 | マッチした担当会社と相手種別、既存接続を引き渡す。既存の `onStart` / `takeOver` を維持し、引き渡し前後の期限切れ・切断通知を失わない。 |
| 2 | 通信ラッパーの結合テスト | `src/client/network/roomClient.test.ts` | 新規 | SDKの2クライアントで既存入室から同期開始、要求・通知・中断、購読の解除を検証する。 |
| 3 | 表示データの共通化 | `src/client/components/boardView.ts` | 新規 | `GameState` と `ClientGameView` を共通の公開表示モデルへ変換する。操作権・公開列車の参照を扱う。架空の山札等は生成しない。 |
| 3 | 表示データ単体テスト | `src/client/components/boardView.test.ts` | 新規 | 両社の表示データ、山札枚数・要請、境界、操作権、操作抽出、元状態の非変更を検証する。 |
| 3 | 操作・警告 | `src/client/components/boardOrders.ts` | 変更 | 公開盤面と列車の部分型に対応し、非公開の他社列車を前提にした警告を行わない。 |
| 3 | 操作・警告の単体テスト | `src/client/components/boardOrders.test.ts` | 変更 | 担当会社別の進行候補と境界への操作・警告、既存挙動を検証する。 |
| 3 | 進行矢印 | `src/client/components/BoardRouteArrows.tsx` | 変更 | 公開盤面・列車情報から進行矢印を描画する。 |
| 3 | 操作抽出 | `src/shared/engine/turnActions.ts` | 変更 | `collectTurnActions` の引数を必要な部分型へ絞り、公開状態の下書きから既存の会社別操作抽出を再利用できるようにする。処理自体は変更しない。 |
| 4 | 担当会社別レイアウト | `src/client/components/boardLayout.ts` | 変更 | 公開範囲の最小x座標に応じて位置・幅を調整し、A/Bのいずれでも不要な空白がない盤面を計算する。 |
| 4 | レイアウト単体テスト | `src/client/components/boardLayout.test.ts` | 変更 | 両社それぞれの公開盤面の座標・経路・境界と、全盤面・既存チュートリアルの回帰を確認する。 |
| 5 | 同期状態・下書き管理 | `src/client/components/coopClientState.ts` | 新規 | 確定状態と操作下書きの分離、revisionの新旧・重複判定、Ready・提出、締切、終了・中断、演出中の更新を純粋な状態更新として管理する。 |
| 5 | 同期ロジック単体テスト | `src/client/components/coopClientState.test.ts` | 新規 | 初期応答と通知の競合、古い通知、重複解決、操作下書き保持、締切・拒否・中断等を検証する。 |
| 6 | 解決演出・ログ | `src/client/components/resolutionFx.ts` | 変更 | 会社別の公開解決イベントから4段階の演出情報と表示メッセージを生成する。既存ソロ用演出を維持する。 |
| 6 | 解決演出単体テスト | `src/client/components/resolutionFx.test.ts` | 新規 | 回収・発生・減点・直通受け渡しの公開イベントから生成する演出・ログを検証する。 |
| 6 | サーバー同期フック | `src/client/components/useCoopBoardTurn.ts` | 新規 | 解決演出の変換機能を実装した後、通信購読と要求、状態更新、クリックによる下書きの変更、操作時間表示・ロック、演出タイマー、後処理を接続する。 |
| 7 | 運行画面の共通化 | `src/client/components/BoardCanvas.tsx` | 変更 | 既存モードと人同士の同期モードの入口を分け、共通の盤面・上部バー・右側パネルへ表示状態と操作関数を渡す。A社固定を解消する。 |
| 7 | 境界表示 | `src/client/components/BoardNodes.tsx` | 変更 | 相手管轄の境界の静的表示と状態非公開を区別する。 |
| 7 | 上部バー | `src/client/components/BoardTopBar.tsx` | 変更 | 自社の山札枚数、ターン、担当会社、フェーズ、操作残り時間を表示する。 |
| 7 | 右側パネル | `src/client/components/BoardSidePanel.tsx` | 変更 | Ready・操作確定済み・相手待ち・拒否理由・終了と操作説明を表示する。 |
| 7 | スタイル | `src/client/components/BoardCanvas.css` | 変更 | 残り時間、公開境界、準備・提出・待機・終了の表示を調整し、既存UIと横スクロールを維持する。 |
| 8 | アプリへの統合 | `src/client/App.tsx` | 変更 | 人同士の接続を同期画面へ引き渡し、初期読込・入室待ち・中断・正常終了・タイトル復帰を接続する。ソロとBot相手の従来経路を維持する。 |
| 9 | 実装状況の反映 | `README.md` | 変更 | ブラウザでの人同士の協力プレイ、確認手順、現時点の未実装機能を記載する。 |
| 9 | 表示・操作仕様 | `docs/08_operation_screen.md` | 変更 | 人同士のサーバー同期時の上部バー・操作ロック・残り時間・手動確定・演出を反映する。 |
| 9 | 画面遷移仕様 | `docs/09_screen_flow.md` | 変更 | 人同士の同期画面への入場、相手待ち、終了・中断、Botモックとの差を反映する。 |
| 10 | 最終検証 | 自動テスト・ブラウザでの実通信・回帰・型チェック・ビルド | 検証 | 作成済みテストを実行し、実際の2ブラウザで人同士の協力プレイを確認する。15の7章に従って各項目をPASS・FAIL・未確認に分類し、PR提出可否を報告する。 |

工程1〜10は実施済み。工程10の最終検証では、`npm test`（19ファイル・266件）、`npm run typecheck`、`npm run build` がいずれも成功し、独立した2つのブラウザセッションで人同士の協力プレイ（マッチングから25ターン終了、退出・切断・中断、締切、直通の受け渡し、強調表示）と、ソロ・Bot相手のモック・マッチングの取消と入室期限切れ・開発用プレビュー・本番でのプレビュー非公開の回帰を確認した。未確認の項目は [09](09_screen_flow.md) 9章と [08](08_operation_screen.md) 6.7章に記載する。最終検証の指摘への対応として、Ready 待ちの会社名の重複表示の解消（`BoardCanvas.tsx`）と、favicon の追加（`index.html`、`public/favicon.svg`、`Dockerfile` の `COPY public`）を、同期機能とは独立した変更として行った。

既存の `useBoardTurn.ts`、`screenPhase.ts`、`BoardRails.tsx`、`BoardStations.tsx`、`BoardTrains.tsx`、ソロ・Bot用モック、サーバー側の `CoopGameRoom.ts`・`coopSession.ts`・`clientGameView.ts`、`protocol.ts` は原則として再利用する。対象外の変更が必要と判明した場合は理由を報告して設計・工程表を見直す。

## ゲーム初期設定・初期配置管理で変更するファイル

[16 ゲーム初期設定・初期配置管理設計](16_game_initial_setup_design.md) の実装用。対象ブランチは `dev-game-initial-setup`。単一難易度の初期設定から最低限遊べる状態を作る。配置編集UIは対象外とし、JSONによる設定管理を採用する。

### 工程1〜23のファイルと変更内容・工数（見積もり）

| 工程 | 機能 | ファイル | 区分 | 変更内容 | 工数（時間） |
| --- | --- | --- | --- | --- | ---: |
| 1 | 設計 | `docs/16_game_initial_setup_design.md` | 新規 | 初期配置と単一プリセットの設計。 | 0.5 |
| 2 | 設計 | `docs/03_file_structure.md` | 変更 | 工程・対象ファイル・工期の定義。 | 0.5 |
| 3 | 設計 | `docs/README.md` | 変更 | 設計書一覧に追加。 | 0.25 |
| 4 | 型定義 | `src/shared/types/game.ts` | 変更 | 既存プリセット型に車両ストックの情報を追加。 | 0.75 |
| 5 | 型テスト | `src/shared/types/game.test.ts` | 変更 | 車両ストック・型補助の検証。 | 0.5 |
| 6 | 設定 | `config/presets/normal.json` | 新規 | 36編成の初期配置、残り6ストック、山札、暫定値を定義。 | 1 |
| 7 | 設定検証 | `src/shared/engine/validatePreset.ts` | 新規 | JSON構造、参照ID、車両・乗客・拠点制約を検証。 | 2 |
| 8 | 設定検証テスト | `src/shared/engine/validatePreset.test.ts` | 新規 | 正常・異常データの検証。 | 1 |
| 9 | 読み込み | `src/server/engine/loadPreset.ts` | 新規 | サーバーで固定プリセットを読み、検証済み設定を渡す。 | 0.75 |
| 10 | 読み込みテスト | `src/server/engine/loadPreset.test.ts` | 新規 | ファイル不存在・不正JSON・正常読込を検証。 | 0.5 |
| 11 | 初期状態生成 | `src/shared/engine/createPresetGameState.ts` | 新規 | 全盤面に配置・格納リスト・山札・ストックを生成。 | 2 |
| 12 | 初期状態テスト | `src/shared/engine/createPresetGameState.test.ts` | 新規 | 配分・シャッフル・独立性・参加者を検証。 | 1 |
| 13 | ターン処理 | `src/shared/engine/resolveSampleTurn.ts` | 変更 | プリセットの減点・通常ドローを反映、既存既定値を維持。 | 1.5 |
| 14 | ターン処理テスト | `src/shared/engine/resolveSampleTurn.test.ts` | 変更 | 設定変更がドローと減点に反映されることを検証。 | 1 |
| 15 | 同期処理 | `src/server/engine/coopSession.ts` | 変更 | ルーム設定を各ターンの解決処理に渡す。 | 1 |
| 16 | 同期処理テスト | `src/server/engine/coopSession.test.ts` | 変更 | プリセット反映と既存同期の回帰を検証。 | 0.75 |
| 17 | 協力ルーム | `src/server/rooms/CoopGameRoom.ts` | 変更 | 人同士のルームでプリセットから状態を生成、Botモック維持。 | 1 |
| 18 | 協力ルームテスト | `src/server/rooms/CoopGameRoom.test.ts` | 変更 | 初期配置・25ターン・秘匿と同期の回帰。 | 1.5 |
| 19 | ソロルーム | `src/server/rooms/GameRoom.ts` | 変更 | 固定サンプルからプリセット生成へ切り替え、既存Bot参加者と通信を維持。 | 1 |
| 20 | ソロルームテスト | `src/server/rooms/GameRoom.test.ts` | 変更 | 正式配置・操作・終了・初期化失敗時の枠解放を検証。 | 1 |
| 21 | Docker | `Dockerfile` | 変更 | 実行イメージへ設定ファイルを含める。 | 0.5 |
| 22 | 説明書 | `README.md` | 変更 | 設定ファイルの編集方法・起動方法・対象範囲を明記。 | 0.5 |
| 23 | 最終検証 | なし（編集なし） | 検証 | 型チェック、全テスト、ビルド、Docker、ソロ・2ブラウザ協力プレイを確認。 | 2.5 |

合計：**23時間（目安：8時間作業で約2.9日、確認待ち・バランス調整時間を除く）**。工数は仮見積もりであり、実装やテストの状況により見直す。工程1〜3は設計書整備、工程4以降は未実施。既存の正式盤面生成・フィクスチャ、通信仕様は原則再利用する。特殊列車の未確定出現ルールや初期設定編集UIは対象外。

## 運行開始・入出庫・特別列車で変更するファイル

[17 運行開始・入出庫・特別列車の設計](17_train_dispatch_design.md) の実装工程。対象ブランチは `dev-train-dispatch-rules`。

### ファイル単位の工程表

**全77工程、対象は47ファイル。** 1工程で編集または新規作成するファイルは1つ。機能区分は関連する工程をまとめるための目印で、同じファイルを別の工程で変更する場合は、それぞれを1工程と数える。

既存の実装差分をファイル単位に整理した。今後この表に作業を追加するときも、対象ファイル、変更内容、実装順を1ファイルずつ記載する。操作確認やコマンド実行だけの作業は、ファイルを変更する工程数に含めない。

| 工程 | 機能区分 | 対象ファイル | 変更内容 |
| --- | --- | --- | --- |
| 1 | 設計 | `docs/03_file_structure.md` | 対象ファイルと実装順を整理する。 |
| 2 | 設計 | `docs/17_train_dispatch_design.md` | 既存の運行ルールと今回の実装仕様を整理する。 |
| 3 | 設計 | `docs/README.md` | 設計書一覧に今回の設計を追加する。 |
| 4 | 1 初期配置 | `config/presets/normal.json` | 各社18編成を自社の車両基地に格納する。 |
| 5 | 1 初期配置 | `src/server/rooms/CoopGameRoom.test.ts` | 初期配置に対応する既存のテストデータと期待値を更新する。 |
| 6 | 1 初期配置 | `src/server/rooms/GameRoom.test.ts` | 初期配置に対応する既存のテストデータと期待値を更新する。 |
| 7 | 1 初期配置 | `src/shared/engine/createPresetGameState.test.ts` | 初期配置に対応する既存のテストデータと期待値を更新する。 |
| 8 | 1 初期配置 | `src/shared/engine/validatePreset.test.ts` | 初期配置に対応する既存のテストデータと期待値を更新する。 |
| 9 | 2 入庫制限 | `src/server/engine/applyTurnActions.test.ts` | 入庫制限に対応する既存のテストデータと期待値を更新する。 |
| 10 | 2 入庫制限 | `src/shared/engine/resolveSampleTurn.test.ts` | 入庫制限に対応する既存のテストデータと期待値を更新する。 |
| 11 | 2 入庫制限 | `src/shared/engine/resolveSampleTurn.ts` | 他社所有編成の車両基地への入庫を禁止。 |
| 12 | 3a 予約の型・送受信 | `src/client/components/BoardNodes.tsx` | 上下線の予約形式に合わせて既存の処理を更新する。 |
| 13 | 3a 予約の型・送受信 | `src/client/components/BoardRouteArrows.tsx` | 上下線の予約状態に合わせて出庫矢印を描画する。 |
| 14 | 3a 予約の型・送受信 | `src/client/components/boardOrders.test.ts` | 予約の型・送受信に対応する既存のテストデータと期待値を更新する。 |
| 15 | 3a 予約の型・送受信 | `src/client/components/boardOrders.ts` | 上下線の予約形式に合わせて既存の処理を更新する。 |
| 16 | 3a 予約の型・送受信 | `src/client/components/coopClientState.test.ts` | 予約の型・送受信に対応する既存のテストデータと期待値を更新する。 |
| 17 | 3a 予約の型・送受信 | `src/client/components/coopClientState.ts` | 協力プレイの下書きに上下線の予約を保持する。 |
| 18 | 3a 予約の型・送受信 | `src/client/components/useBoardTurn.ts` | 上下線の予約形式に合わせて既存の処理を更新する。 |
| 19 | 3a 予約の型・送受信 | `src/client/components/useCoopBoardTurn.ts` | 上下線の予約形式に合わせて既存の処理を更新する。 |
| 20 | 3a 予約の型・送受信 | `src/server/engine/applyTurnActions.test.ts` | 予約の型・送受信に対応する既存のテストデータと期待値を更新する。 |
| 21 | 3a 予約の型・送受信 | `src/server/engine/applyTurnActions.ts` | 拠点と出庫先を検証して予約を適用する。 |
| 22 | 3a 予約の型・送受信 | `src/server/engine/coopSession.test.ts` | 予約の型・送受信に対応する既存のテストデータと期待値を更新する。 |
| 23 | 3a 予約の型・送受信 | `src/server/engine/coopSession.ts` | 協力セッションの予約データ検証を更新する。 |
| 24 | 3a 予約の型・送受信 | `src/server/rooms/CoopGameRoom.test.ts` | 予約の型・送受信に対応する既存のテストデータと期待値を更新する。 |
| 25 | 3a 予約の型・送受信 | `src/server/rooms/GameRoom.test.ts` | 予約の型・送受信に対応する既存のテストデータと期待値を更新する。 |
| 26 | 3a 予約の型・送受信 | `src/shared/board/fullBoard.test.ts` | 予約の型・送受信に対応する既存のテストデータと期待値を更新する。 |
| 27 | 3a 予約の型・送受信 | `src/shared/board/fullBoard.ts` | 上下線の予約形式に合わせて既存の処理を更新する。 |
| 28 | 3a 予約の型・送受信 | `src/shared/engine/createPresetGameState.test.ts` | 予約の型・送受信に対応する既存のテストデータと期待値を更新する。 |
| 29 | 3a 予約の型・送受信 | `src/shared/engine/resolveSampleTurn.test.ts` | 予約の型・送受信に対応する既存のテストデータと期待値を更新する。 |
| 30 | 3a 予約の型・送受信 | `src/shared/engine/resolveSampleTurn.ts` | 上下線の予約形式に合わせて既存の処理を更新する。 |
| 31 | 3a 予約の型・送受信 | `src/shared/engine/turnActions.ts` | 上下線の出庫予約を操作データに取り込む。 |
| 32 | 3a 予約の型・送受信 | `src/shared/fixtures/coopGameState.test.ts` | 予約の型・送受信に対応する既存のテストデータと期待値を更新する。 |
| 33 | 3a 予約の型・送受信 | `src/shared/fixtures/sampleBoardState.ts` | 上下線の予約形式に合わせて既存の処理を更新する。 |
| 34 | 3a 予約の型・送受信 | `src/shared/messages/protocol.ts` | 上下線の出庫予約の通信形式を定義する。 |
| 35 | 3a 予約の型・送受信 | `src/shared/types/board.ts` | 上下線の出庫予約を保持する型を定義する。 |
| 36 | 3b 出庫のターン解決 | `src/shared/types/board.ts` | 拠点別の出庫上限を追加し車両基地を1ターン2編成にする。 |
| 37 | 3b 出庫のターン解決 | `src/shared/engine/resolveSampleTurn.ts` | 上下線の出庫を方向ごとに解決する。 |
| 38 | 設計補足 | `docs/03_file_structure.md` | 対象ファイルと実装順を整理する。 |
| 39 | 設計補足 | `docs/17_train_dispatch_design.md` | 既存の運行ルールと今回の実装仕様を整理する。 |
| 40 | 3b 出庫のターン解決 | `src/shared/engine/resolveSampleTurn.test.ts` | 上下線の同時出庫・閉塞・在庫1編成での出庫をテストする。 |
| 41 | 3b 出庫のターン解決 | `src/server/engine/applyTurnActions.test.ts` | 予約の適用からターン解決まで両方向の出庫を通して検証する。 |
| 42 | 3c 出庫の画面操作 | `src/client/components/boardOrders.ts` | 出庫予約の巡回を方向ごとにし出庫できる方向の一覧を追加する。 |
| 43 | 3c 出庫の画面操作 | `src/client/components/BoardNodes.tsx` | 車両基地に緑線・青線の出庫ボタンを並べ方向ごとに予約を切り替える。 |
| 44 | 3c 出庫の画面操作 | `src/client/components/BoardCanvas.tsx` | 出庫ボタンの操作に方向を渡す。 |
| 45 | 3c 出庫の画面操作 | `src/client/components/useBoardTurn.ts` | ソロの出庫予約を方向ごとに切り替えて他方向を保つ。 |
| 46 | 3c 出庫の画面操作 | `src/client/components/useCoopBoardTurn.ts` | 協力プレイの出庫予約を方向ごとに切り替えて下書きに保つ。 |
| 47 | 3c 出庫の画面操作 | `src/client/components/BoardCanvas.css` | 上下線の出庫ボタンを枠線の色で見分けられるようにする。 |
| 48 | 3c 出庫の画面操作 | `src/client/components/boardOrders.test.ts` | 方向ごとの出庫予約の巡回と片方向だけの解除をテストする。 |
| 49 | 3c 出庫の画面操作 | `src/client/components/coopClientState.test.ts` | 協力プレイの両方向の予約保持と操作不可フェーズをテストする。 |
| 50 | 4a 発車設定・初期状態 | `src/shared/types/game.ts` | 貨物の編成数・王宮の目的地と未発車の特殊列車予定を型に追加する。 |
| 51 | 4a 発車設定・初期状態 | `src/shared/types/train.ts` | 王宮列車に向かう車両基地を持たせる。 |
| 52 | 4a 発車設定・初期状態 | `src/shared/engine/validatePreset.ts` | 特殊列車の発車日程と参照先・編成数をプリセット検証で確かめる。 |
| 53 | 4a 発車設定・初期状態 | `src/shared/engine/createPresetGameState.ts` | 特殊列車の発車予定を初期状態へ渡す。 |
| 54 | 4a 発車設定・初期状態 | `config/presets/normal.json` | 貨物列車（第5・第15ターン）と王宮列車（第10ターン）の暫定日程を設定する。 |
| 55 | 4a 発車設定・初期状態 | `src/shared/engine/validatePreset.test.ts` | 発車日程のターン・参照先・編成数の検証をテストする。 |
| 56 | 4a 発車設定・初期状態 | `src/shared/engine/createPresetGameState.test.ts` | 初期状態の発車予定と次回予定なしをテストする。 |
| 57 | 4a 発車設定・初期状態 | `src/server/engine/loadPreset.test.ts` | プリセット読み込みで発車日程と不正日程の拒否をテストする。 |
| 58 | 4a 発車設定・初期状態 | `docs/17_train_dispatch_design.md` | 特別列車の暫定仕様を設計書に明記する。 |
| 59 | 4b 発車処理・表示 | `src/shared/engine/specialTrains.ts` | 特殊列車の発車・貨物の出庫・王宮列車の経路選択の処理を追加する。 |
| 60 | 4b 発車処理・表示 | `src/shared/engine/specialTrains.test.ts` | 特殊列車の発車ターン・二重処理・占有時の持ち越し・自動進行をテストする。 |
| 61 | 4b 発車処理・表示 | `src/shared/engine/resolveSampleTurn.ts` | ターン解決で特殊列車を発車させ次回予定を更新する。 |
| 62 | 4b 発車処理・表示 | `src/shared/engine/createPresetGameState.ts` | 初期状態の次回の発車予定を日程から求める。 |
| 63 | 4b 発車処理・表示 | `src/server/engine/clientGameView.ts` | 相手会社の拠点を指す特殊列車の目的地を配信しない。 |
| 64 | 4b 発車処理・表示 | `src/shared/engine/resolveSampleTurn.test.ts` | ターン解決での発車・出来事・次回予定の更新をテストする。 |
| 65 | 4b 発車処理・表示 | `src/shared/engine/createPresetGameState.test.ts` | 初期状態の次回予定を第5・第10ターンとしてテストする。 |
| 66 | 4b 発車処理・表示 | `src/server/engine/clientGameView.test.ts` | 王宮列車・貨物列車の目的地の秘匿をテストする。 |
| 67 | 4b 発車処理・表示 | `src/server/engine/coopSession.test.ts` | 25ターン後に全42編成が発車済みになることをテストする。 |
| 68 | 4b 発車処理・表示 | `src/server/rooms/GameRoom.test.ts` | ソロで発車ターンの前後に特殊列車の編成数が変わることをテストする。 |
| 69 | 4b 発車処理・表示 | `src/server/rooms/CoopGameRoom.test.ts` | 協力プレイの配信に発車予定を含めないことをテストする。 |
| 70 | 5 通し確認・文書更新 | `src/server/rooms/dispatchFlow.test.ts` | 第1ターンの出庫から第15ターンの貨物列車の発車までをソロと協力プレイで通して検証する。 |
| 71 | 5 通し確認・文書更新 | `docs/05_turn_rules.md` | 出庫上限・入庫制限・上下線の出庫解決を運行ルールに反映する。 |
| 72 | 5 通し確認・文書更新 | `docs/08_operation_screen.md` | 車両基地の上下線の出庫ボタンと特殊列車の発車表示を運行画面仕様に反映する。 |
| 73 | 5 通し確認・文書更新 | `docs/14_coop_sync_design.md` | 協力プレイの出庫予約の送信形式と特殊列車の非公開情報を同期設計に反映する。 |
| 74 | 5 通し確認・文書更新 | `docs/16_game_initial_setup_design.md` | 初期配置を各社の車両基地18編成に改め特殊列車の日程の扱いを更新する。 |
| 75 | 5 通し確認・文書更新 | `docs/01_requirements..md` | 貨物列車・王宮列車の未確定事項を暫定仕様の実装済みとして記載する。 |
| 76 | 5 通し確認・文書更新 | `docs/17_train_dispatch_design.md` | 運行ルールの実装結果と確認範囲を設計書に記載する。 |
| 77 | 5 通し確認・文書更新 | `README.md` | 初期配置・出庫・入庫制限・発車日程の説明をREADMEに反映する。 |

当初の実装・検証の概算は **15〜24時間**。通し確認では型チェックと全テストを実行し、ソロと人同士の協力プレイで、第1ターンの出庫から第15ターンの貨物列車発車まで確認する。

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
