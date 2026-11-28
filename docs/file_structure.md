rail_strategist/
├── docs/                          # 要件・設計ドキュメント
├── config/
│   └── presets/
│       ├── easy.json              # 難易度別パラメータ（初期配置・出現周期・減点値）
│       └── normal.json
├── src/
│   ├── shared/                    # フロント・サーバ共通の型定義・メッセージ定義
│   │   ├── types/
│   │   │   ├── board.ts           # 駅・路線・分岐・車庫・港の型
│   │   │   ├── train.ts           # 列車種別・進行/停止・向きの型
│   │   │   ├── passenger.ts       # 乗客・山札の型
│   │   │   └── game.ts            # ターン・フェーズ・要請・減点の型
│   │   └── messages/
│   │       └── protocol.ts        # クライアント〜サーバ間の送受信メッセージ型
│   │
│   ├── client/                    # フロントエンド（2D路線図・操作UI）
│   │   ├── mocks/
│   │   │   └── sampleBoardState.ts# AWS/サーバ不要でUIを動かすためのモックデータ
│   │   ├── state/
│   │   │   ├── localActions.ts    # 未確定の列車/車庫/要請操作の状態管理
│   │   │   └── timerView.ts       # 残り時間カウントダウン表示用ロジック
│   │   ├── components/
│   │   │   ├── BoardCanvas.tsx    # 2D路線図・駅・列車の描画
│   │   │   ├── TrainControls.tsx  # 進行/停止・分岐・車庫操作UI
│   │   │   ├── SidebarStatus.tsx  # ターン・減点・カウントダウン・要請UI
│   │   │   └── CommitBar.tsx      # 「操作確定」ボタンと送信処理
│   │   └── network/
│   │       └── roomClient.ts      # Colyseus接続ラッパー（仮結合〜本番接続で差し替え）
│   │
│   └── server/                    # バックエンド（Node.js / TypeScript + Colyseus）
│       ├── engine/
│       │   ├── applyActions.ts    # 操作反映・車庫出し入れ・直通受け渡し
│       │   ├── evaluatePenalties.ts# 減点判定（定員オーバー・閉塞・王宮停止・貨物未到着）
│       │   ├── spawnAndAdvance.ts # 山札乗客発生・貨物/王宮カウントダウン・王宮自動進行
│       │   └── botPolicy.ts       # 簡易Botの行動決定
│       ├── rooms/
│       │   └── GameRoom.ts        # ステートマシン・タイマー・秘匿フィルタリング
│       └── index.ts               # サーバ起動エントリポイント
│
├── package.json
└── tsconfig.json