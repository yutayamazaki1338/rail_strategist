# 22. 運行盤面・発生予告・解決演出 実装工程表

要求と受け入れ条件：[22_board_ui_and_turn_animation_requirements.md](22_board_ui_and_turn_animation_requirements.md)。

本書は実装前の工程表である。実装・検証は未着手。

各工程の変更対象は1ファイルのみ。要件書・本工程表は事前準備であり、実装工程に含めない。実装によって追加変更が必要になった場合は工程を追加して件数を再整理する。

## 現状と設計

- `boardLayout` と `BoardCanvas.css` の描画寸法を変更し、論理座標と横幅は維持する。
- 通常発生数はプリセットまたは既定値に従う。ネットワークには山札の順序・内容ではなく予告に必要な公開人数だけを追加する。
- 青・緑は操作下書きから既存の停車・回収条件で予告する。確定値は解決済みの回収・受け渡しイベントから作成する。
- 解決イベントを表示専用の時系列に変換し、実際の解決結果と分離する。発生中の待機人数は回収後の値から段階的に表示し、最終的に確定値へ一致させる。
- 既存のソロ用タイマーキュー（ストーリーの一時停止を含む）と協力プレイ用タイマーに共通の演出計画を渡す。スクロール復帰は次ターン開始より先に行う。

## 工程一覧

| 工程 | 対象ファイル | 種別 | 変更内容・確認 |
| --- | --- | --- | --- |
| 1 | `src/client/components/boardLayout.ts` | 編集 | 上下景観・縦ピッチ・駅看板帯の寸法調整 |
| 2 | `src/client/components/boardSceneryLayout.ts` | 編集 | 帯の縮小後も駅別の景観部品を保てるよう装飾の寸法を調整 |
| 3 | `src/client/components/boardLayout.test.ts` | 編集 | 縦寸法・駅情報の収まり・既存経路検証 |
| 4 | `src/shared/types/game.ts` | 編集 | 発生予定人数の公開表示用フィールド |
| 5 | `src/shared/engine/createPresetGameState.ts` | 編集 | プリセットの通常発生人数を状態へ付与 |
| 6 | `src/server/engine/coopSession.ts` | 編集 | セッション設定と公開人数を整合 |
| 7 | `src/server/engine/clientGameView.ts` | 編集 | 公開人数のみ状態へ投影 |
| 8 | `src/client/components/boardView.ts` | 編集 | 共通描画用状態へ公開人数を投影 |
| 9 | `src/client/components/passengerForecast.ts` | 新規 | 予告・確定人数の読み取りと純粋な集計 |
| 10 | `src/client/components/passengerForecast.test.ts` | 新規 | 通常発生・停止指示・反対色・受け渡しの検証 |
| 11 | `src/client/components/resolutionFx.ts` | 編集 | 個別イベント計画・確定予告・表示用待機人数の段階更新 |
| 12 | `src/client/components/resolutionFx.test.ts` | 編集 | イベント順・同一駅個別・定員超過・時間・最終状態の検証 |
| 13 | `src/client/components/useBoardTurn.ts` | 編集 | ソロ/Botの可変演出、ストーリー既存制御維持 |
| 14 | `src/client/components/useCoopBoardTurn.ts` | 編集 | 協力プレイの可変演出と自社操作開始の連携 |
| 15 | `src/client/components/BoardTopBar.tsx` | 編集 | 発生予告をヘッダーに表示 |
| 16 | `src/client/components/BoardStations.tsx` | 編集 | 個別発生の待機スロット・定員超過強調 |
| 17 | `src/client/components/BoardCanvas.tsx` | 編集 | 発生予告、BAD/乗客マーク、自動スクロール・復帰を接続 |
| 18 | `src/client/components/BoardCanvas.css` | 編集 | コンパクト化、予告表示と個別演出のスタイル |
| 19 | `src/client/components/boardGraphics.test.tsx` | 編集 | 発生予告ヘッダーと個別強調の描画回帰 |
| 20 | `src/server/engine/clientGameView.test.ts` | 編集 | 自社公開人数と秘匿維持の検証 |
| 21 | `docs/08_operation_screen.md` | 編集 | 運行画面仕様の整合 |
| 22 | `docs/README.md` | 編集 | 要件・工程表の索引 |

**全22工程・22ファイル（新規2、編集20）。**

## 全体検証

- 型チェック・全テスト・本番ビルド。
- PCの実ブラウザで盤面の収まり、操作による予告変動、イベント順・表示時間、画面外へのスクロール・復帰を確認する。
- 未実施の検証、既知の制約を記録する。

