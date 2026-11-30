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