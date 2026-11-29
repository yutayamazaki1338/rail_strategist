# 12. ソロ結合設計

ステータスはドラフトです。対象は、[11 次のマージに向けた文書構成](11_backend_merge_documentation.md) の完了条件のうち、次の3つです。

- 条件1：タイトル配信
- 条件2：ソロ入室と初期盤面の表示
- 条件4：退出と再入室

条件3と条件5（操作確定とターン解決）は、次のステップでこの文書に追記します。

## 1. 構成と責務

| 層 | ファイル | 責務 |
| --- | --- | --- |
| 配信 | `src/server/index.ts` | `dist/` の静的配信（WEB-01）。同じ http サーバーに Colyseus を載せる |
| ゲームサーバー | `src/server/gameServer.ts` | `defineServer` で WebSocket トランスポートとルームを登録する（WEB-02）。起動とテストで共有する |
| ルーム | `src/server/rooms/GameRoom.ts` | 確定状態（今回は初期盤面だけ）を持ち、クライアントに渡す |
| 通信の定義 | `src/shared/messages/protocol.ts` | ルーム名、メッセージ名、payload の型 |
| 検証用データ | `src/shared/fixtures/sampleBoardState.ts` | 固定の初期盤面（A社の一部区間）。サーバーとクライアントのモックで共有する |
| 接続層 | `src/client/network/roomClient.ts` | 入室、初期状態の受信、退出。画面から SDK を隠す |
| 画面 | `App.tsx`、`SoloJoinScreen.tsx`、`BoardCanvas.tsx` | 画面遷移、入室中とエラーの表示、受け取った盤面の描画と未確定操作 |

http の経路は Colyseus（`/matchmake/*`、`/__healthcheck`）が先に処理し、残りを Express に回します。Express に `/` を扱う層がないと Colyseus が自前の `/` 応答を足しますが、`express.static(dist)` がその層になるため、`/` には `index.html` が返ります。

## 2. 入室から退出まで

```text
タイトル ─ソロプレイ→ 入室中 ─────────────────────────→ 運行画面 ─タイトルへ戻る→ タイトル
                       │ client.create("game")                     │ room.leave()
                       │ room.request("initialState") ─→ GameRoom   │ onLeave → onDispose（autoDispose）
                       │ ←─ 応答 { state }                          │
```

1. 入室すると、毎回 `create` で新しいルームを作ります（`maxClients = 1`）。ルームは作成時に、固定の初期盤面を1つ作ります。
2. クライアントは、Colyseus 組み込みの request/response（`room.request`）で初期状態を要求します。サーバーのハンドラが返した値が応答になります。サーバーから一方的に送る形にすると、受信ハンドラを登録する前に届いたメッセージを取りこぼすおそれがあるため、この形にしています。また、切断やタイムアウト（既定 10 秒）の場合は、`request` が reject されます。
3. 応答は、要求した本人にだけ返ります。運行画面は受け取った状態の複製で始まり、「最初からやり直す」でもこの状態に戻ります。
4. 「タイトルへ戻る」で `room.leave()` を呼びます。ルームは空になると破棄されます。再入室すると、新しいルームと新しい初期状態から始まります。
5. 入室に失敗した場合や、初期状態を受け取る前に切断された場合は、入室中画面にエラーと「タイトルへ戻る」を表示します。入室が終わる前に画面を離れた場合は、作ったルームからすぐに退出します。

## 3. メッセージ

| 名前 | 形式 | 要求 | 応答 | 用途 |
| --- | --- | --- | --- | --- |
| `initialState` | request/response | なし | `{ state: GameState }` | 初期状態（今回は固定の検証用盤面） |

状態は Colyseus の Schema 同期を使わず、メッセージ（MsgPack）で `GameState` をそのまま送ります。

## 4. 接続先

- 本番（`npm run serve`）：配信元と同じオリジン（`window.location.origin`）
- 開発（`npm run dev`、:5173）：`http://localhost:2567`。Colyseus が CORS ヘッダーを返すため、別オリジンからでも入室できます。開発中はサーバーを別に起動しておく必要があります。

## 5. 未対応（後続）

- 操作確定とサーバー側のターン解決（ROOM-02、ROOM-03、11 の条件3・5）。今回は、クライアントのモック（`resolveSampleTurn.ts`）でターンを進めます。
- 秘匿フィルタリング（ROOM-04）。今回は、山札の並びを含む `GameState` をそのまま送っています。サーバー側でターンを解決するようになったら、`ClientGameView` に切り替えます。
- 協力プレイの実マッチング、Bot、再接続、難易度プリセットの読み込み。
