# 06. 盤面データ構造・描画仕様（Board Data Model）

本ドキュメントは、`04_board_layout.md` のマップ情報および `05_turn_rules.md` のルールを実装するための、盤面データ構造と2D描画の仕様を定義する。

対象となる実装ファイルは以下のとおり。

データ構造

- `src/shared/types/board.ts`：盤面データ構造
- `src/shared/types/train.ts`：列車データ構造
- `src/shared/types/passenger.ts`：乗客・山札のデータ構造
- `src/shared/types/game.ts`：ゲーム状態（`GameState`）・ターン・減点
- `src/shared/fixtures/sampleBoardState.ts`：ソロと画面モックで共有する検証用盤面
- `src/shared/engine/resolveSampleTurn.ts`：有向エッジによる移動候補の判定と、1ターンの簡易解決（画面確認用）

2D描画（`src/client/components/`。各ファイルの担当は `03_file_structure.md` の「運行画面の構成」を参照）

- `BoardCanvas.tsx`：運行画面の組み立て。表示用の盤面データを各描画コンポーネントへ渡す
- `boardLayout.ts`：描画座標と線路の経路の計算
- `BoardStations.tsx` / `BoardRails.tsx` / `BoardNodes.tsx` / `BoardRouteArrows.tsx` / `BoardTrains.tsx`：盤面の各レイヤーの描画

## 1. グラフ構造

盤面をノード（`nodes`）と有向エッジ（`edges`）によるグラフで表現する。通常ブロックは停止・占有可能なノードとし、特殊拠点はその種別に応じた状態を持つ接続先として表現する。

エッジは1ターンで移動可能な経路を表す。移動可能方向はエッジによって判定し、描画座標や見た目から推定しない。

引き返し線や基地接続線そのもの、線路の合流箇所、分岐器は追加の停止ブロックとしない。

A社・B社の盤面と会社間の直通境界ブロックは1つのグラフにまとめ、境界ブロックを二重に生成しない。相手盤面の秘匿（FR-04）は配信時のフィルタリングで行う。

## 2. 駅とブロック

駅は旅客情報と所属する番線ブロックとの対応関係を管理する。駅構内、駅間、会社間境界には共通の移動・占有管理を適用する。

駅の旅客待機数と列車の占有状態を混同しない。駅本体を余分な移動ノードとして追加しない。

## 3. 特殊拠点の管理

車両基地は保有編成の在庫を管理し、最大収容数による制限を設けない。終点車庫は格納編成を管理し、最大3編成とする。

積み込み基地では編成在庫や収容数を管理せず、発生した貨物列車を貨物輸送の対象として扱う。収容上限が無限の通常車両基地として実装しない。

各拠点は以下の共通情報を持つ。

- 拠点種別・所属会社
- 接続される入庫元・出庫先
- 利用可能な車両種別
- 当該ターンの入庫編成数・出庫編成数

入出庫上限はエッジ単位ではなく、拠点全体に適用する。収容上限・編成在庫は必要な拠点種別にのみ適用する。

## 4. 引き返し線の管理

引き返し線は接続元ブロックから接続先ブロックへの有向エッジとして定義する。独立した引き返しブロックや逆方向のエッジを生成しない。

## 5. 型定義との対応

| 概念 | 型（ファイル） | 備考 |
| --- | --- | --- |
| 盤面全体 | `Board`（board.ts） | `nodes` / `edges` / `stations` |
| 駅 | `Station`（board.ts） | 移動ノードではない。構内ブロックの id と色別の待機乗客数（`waiting`）を持つ |
| 乗客の色・人数 | `PassengerColor` / `PassengerCounts`（passenger.ts） | 緑・青・黄色。乗客は個別データを持たず色別の人数で管理する（駅の待機乗客）。列車は黄色の乗客数のみ保持する |
| 山札 | `Deck` / `CompanyDecks` / `DeckSet`（passenger.ts） | 会社ごとに通常・緑・青・黄色の4種類。山と捨て札を持つ |
| 山札のカード | `PassengerCard` / `DeckCardSpec`（passenger.ts） | 発生駅・色・人数。カード表は `DeckCardSpec` で定義する |
| 乗客発生・回収の記録 | `PassengerSpawnResult` / `PassengerCollection`（passenger.ts） | 追加人数・溢れた人数（減点）、回収人数（ログ） |
| 駅構内ブロック | `StationBlock`（board.ts） | 本線 / 待避線 |
| 駅間ブロック | `SectionBlock`（board.ts） | 両端駅と西からの位置順（1 / 2） |
| 直通境界ブロック | `BorderBlock`（board.ts） | `company` は受け取る側の会社（操作権） |
| 車両基地 | `DepotNode`（board.ts） | 在庫編成。収容上限なし |
| 積み込み基地 | `CargoBaseNode`（board.ts） | 出庫待ちの貨物列車プール |
| 終点車庫 | `TerminalGarageNode`（board.ts） | 最大3編成 |
| 隣接ブロックへの移動 | `AdvanceEdge`（board.ts） | 本線・待避線・駅間・境界 |
| 引き返し線 | `ReversalEdge`（board.ts） | 接続元路線の待避線 → 接続先路線の待避線（本線からは接続しない） |
| 入庫 / 出庫 | `EntryEdge` / `ExitEdge`（board.ts） | ブロック ⇄ 特殊拠点 |
| 列車 | `Train`（train.ts） | `TrainBase` を継承した普通 / 貨物 / 王宮。普通列車は保持する黄色の乗客数（`yellowPassengers`）のみを持つ |
| 列車の位置 | `TrainPlacement`（train.ts） | ブロック / 拠点内 / 盤面外 |
| 列車の操作状態 | `TrainControl`（train.ts） | 進行・停止と選択エッジ。前ターンを引き継ぐ |

## 6. 2D描画

運行画面は盤面データに基づき、以下を描画する（括弧内は担当ファイル）。

- 緑線・青線と進行方向（`BoardRails.tsx`）
- 駅構内の本線・待避線ブロック（`BoardNodes.tsx` の `BlockShape`）
- 駅間ブロックと会社間境界ブロック（`BoardNodes.tsx` の `BlockShape`）
- 引き返し線と通行可能方向（`BoardRails.tsx`）
- 駅名、最大旅客待機数、現在の旅客待機数（`BoardStations.tsx`）
- 車両基地と編成在庫（`BoardNodes.tsx` の `FacilityShape`）
- 積み込み基地と発生した貨物列車（`BoardNodes.tsx` の `FacilityShape`）
- 終点車庫と格納編成数（`BoardNodes.tsx` の `FacilityShape`）
- 各特殊拠点への接続経路（`BoardRails.tsx`）
- 列車の現在位置、進行方向、進行・停止状態（`BoardTrains.tsx`）、操作選択肢（`BoardRouteArrows.tsx` の進行先・ホバー時の候補の矢印）

描画の論理接続は盤面データと一致させる。旧盤面境界や操作可能な分岐器を描画しない。

### 6.1 描画データの流れ

1. `useBoardTurn.ts` が表示用のゲーム状態 `display` を返す。通常は確定した状態で、ターン解決の演出中は途中経過（移動後・回収後）に差し替わる。
2. `BoardCanvas.tsx` は `display` から盤面 `board` を取り出し、`computeBoardLayout(board)` でレイアウト `layout` を求める。
3. `BoardCanvas.tsx` は、各描画コンポーネントへ必要な盤面データと `layout` を渡す。描画コンポーネントは自分で状態を持たず、受け取ったデータだけで描画する。

| 描画コンポーネント | 受け取る盤面データ |
| --- | --- |
| `BoardStations`（駅・待ち客） | `Board`（`board.stations`） |
| `BoardRails`（線路） | `Board`（`board.edges`） |
| `BlockShape` / `FacilityShape`（ブロック・特殊拠点） | 個々のノード。`FacilityShape` は出庫先の表示のため `Board` も受け取る |
| `TrainToken`（列車） | 個々の列車と、進行方向・指示の判定に使う `Board` |
| `RouteArrows`（進行先の矢印） | `GameState`（列車と盤面の両方を参照するため） |

駅の描画（`BoardStations`）は `GameState` 全体ではなく `Board` を直接受け取る。駅名・定員・待機乗客は `board.stations` から、位置は `layout.stations` から読む。

### 6.2 座標と経路の計算（`boardLayout.ts`）

`boardLayout.ts` は描画専用の座標と経路を計算する。ゲームロジックからは独立している。

- `computeBoardLayout(board)`：ノードの `position`（仮の論理座標）を `LAYOUT` の寸法でピクセル座標に変換する。ノードの形状（`NodeShape`：platform / section / border / facility）ごとに大きさを決める。駅エリアは構内ブロックの範囲から求める。駅名看板と待機スロットは盤面上部の帯にそろえる。
- `edgePath(edge, layout, trim?)`：エッジの描画パスを返す。隣接移動は 45 度で折れる線（`railPoints`）、引き返し線は待避線の外側を回る U 字、入出庫はブロックと拠点を結ぶ折れ線で描く。進行先の矢印には `trim` を指定し、両端をノードの枠の外まで縮める。

座標と線路の形状は、`boardLayout.ts` の仮の配置規則で決める描画専用の情報であり、仕様としては固定しない。移動の可否や候補は有向エッジ（`resolveSampleTurn.ts` の `getMoveOptions` など）だけで判定し、座標は参照しない。

## 7. 検証項目

- [ ] 駅構内・駅間・境界に共通の占有管理を適用する。
- [ ] 駅自体が余分な移動ノードとして生成されていない。
- [ ] 余分な分岐ノードや分岐状態が存在しない。
- [ ] 引き返し線上に独立したブロックや逆方向のエッジが存在しない。
- [ ] 境界ブロックが二重に生成されていない。
- [ ] 積み込み基地が収容上限無限の車両基地として実装されていない。
- [ ] グラフの接続構造と描画が一致する。
- [ ] 描画座標によって列車の移動可否を判定していない。
