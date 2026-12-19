/**
 * 乗客の発生予定人数（docs/22 3章）。表示だけに使う純粋な集計で、状態・山札・乱数は参照も変更もしない。
 *
 * 色は山札の枠色ではなく、新たに発生する乗客の色を表す（緑を回収すると青、青を回収すると緑が発生する）。
 */

import type { Board } from "../../shared/types/board";
import { isBlock } from "../../shared/types/board";
import type { CompanyId } from "../../shared/types/game";
import type { PassengerCollection, PassengerCounts, YellowHandover } from "../../shared/types/passenger";
import {
  PASSENGER_COLORS,
  createCollectionDrawRequests,
  createEmptyPassengerCounts,
  getCollectableColors,
} from "../../shared/types/passenger";
import type { BoardTrainsView } from "./boardView";

export interface PassengerForecast {
  /** 通常の山札から発生する予定の人数。 */
  normal: number;
  /** 青を回収すると追加発生する緑の人数（0 か 1）。 */
  green: number;
  /** 緑を回収すると追加発生する青の人数（0 か 1）。 */
  blue: number;
  /** 直通で受け取る黄色の乗客による追加発生数。列車の移動が終わるまで未確定（null）。 */
  yellow: number | null;
}

/** 回収した人数（色ごと）から、追加発生する緑・青の人数を求める。 */
function bonusFrom(company: CompanyId, collected: PassengerCounts): { green: number; blue: number } {
  const decks = new Set(createCollectionDrawRequests(company, collected).map((r) => r.deck));
  // 緑の山札（緑の回収が契機）は青の乗客、青の山札は緑の乗客を発生させる
  return { green: decks.has("blue") ? 1 : 0, blue: decks.has("green") ? 1 : 0 };
}

/**
 * 現在の指示のまま解決した場合の予定。自社の駅のホームに停車指示でいる普通列車が、回収できる色の待機客を持つときに数える。
 * 駅へ進入するだけの列車は数えない（回収には、その場に1ターン停止する必要がある）。
 */
export function forecastSpawns(view: BoardTrainsView, company: CompanyId, normal: number): PassengerForecast {
  const collected = createEmptyPassengerCounts();
  for (const train of Object.values(view.trains)) {
    if (train.kind !== "local" || train.control.motion !== "stop" || train.placement.where !== "block") continue;
    const block = view.board.nodes[train.placement.blockId];
    if (!block || !isBlock(block) || block.location !== "station") continue;
    const station = view.board.stations[block.stationId];
    if (!station || station.company !== company) continue;
    for (const color of getCollectableColors(company, block.line)) collected[color] += station.waiting[color];
  }
  return { normal, ...bonusFrom(company, collected), yellow: null };
}

/** 解決結果の回収と受け渡しから確定した発生数。相手会社の駅での回収と、相手へ送った黄色は数えない。 */
export function confirmedSpawns(
  board: Board,
  company: CompanyId,
  collections: readonly PassengerCollection[],
  handovers: readonly YellowHandover[],
  normal: number,
): PassengerForecast & { yellow: number } {
  const collected = createEmptyPassengerCounts();
  for (const c of collections) {
    if (board.stations[c.stationId]?.company !== company) continue;
    for (const color of PASSENGER_COLORS) collected[color] += c.collected[color];
  }
  const yellow = handovers.reduce((sum, h) => (h.receiver === company ? sum + h.passengers : sum), 0);
  return { normal, ...bonusFrom(company, collected), yellow };
}
