/**
 * 乗客に関する共通型定義。
 *
 * - 乗客は個別のデータを持たず、色（属性）ごとの人数で管理する。
 *   駅の待機乗客（board.ts の Station.waiting）と列車の乗車乗客（train.ts の LocalTrain.passengers）は
 *   どちらも PassengerCounts を使い、データの基準を人数に統一する。
 * - 山札・乗客発生イベントの型は、未確定事項（01_requirements..md 5章）の確定後に追加する。
 *
 * 参照: docs/07_passenger_and_deck_rules.md, docs/01_requirements..md（FR-30, FR-34）
 */

import type { LineColor } from "./board";

// ---------------------------------------------------------------------------
// 乗客の色（属性）
// ---------------------------------------------------------------------------

/**
 * 乗客の色（07 1.1章）。
 * - green:  緑線方向（右→左 `←`）への移動需要
 * - blue:   青線方向（左→右 `→`）への移動需要
 * - yellow: 他社エリアへの直通輸送が必要な乗客
 *
 * green / blue は board.ts の路線カラー（LineColor）と同じ値を使う。
 */
export type PassengerColor = LineColor | "yellow";

/** すべての乗客の色（ループ・初期化用）。 */
export const PASSENGER_COLORS: readonly PassengerColor[] = ["green", "blue", "yellow"] as const;

/** 色ごとの乗客数。 */
export type PassengerCounts = Record<PassengerColor, number>;

// ---------------------------------------------------------------------------
// ヘルパー
// ---------------------------------------------------------------------------

/** すべての色が 0 の PassengerCounts を生成する。 */
export function createEmptyPassengerCounts(): PassengerCounts {
  return { green: 0, blue: 0, yellow: 0 };
}

/** 色に関係なく合計した乗客数。 */
export function getTotalPassengers(counts: PassengerCounts): number {
  return counts.green + counts.blue + counts.yellow;
}
