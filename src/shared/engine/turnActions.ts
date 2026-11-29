/**
 * 画面の下書き（操作中の GameState）から、サーバーへ送る1ターン分の自社の操作を取り出す
 * （docs/12_solo_integration_design.md）。
 */

import type { TurnActions } from "../messages/protocol";
import { isExitReservable, isFacility } from "../types/board";
import type { CompanyId, GameState } from "../types/game";
import { isPlayerControllable } from "../types/train";

/**
 * 自社が操作できるもの（自社ブロック上の操作対象の列車と、自社の出庫予約できる拠点）の操作状態を集める。
 * 入力は変更しない。
 */
export function collectTurnActions(state: GameState, company: CompanyId): TurnActions {
  const { board } = state;
  const actions: TurnActions = { turn: state.turnState.turn, trains: {}, exitReservations: {} };

  for (const train of Object.values(state.trains)) {
    if (train.placement.where !== "block" || !isPlayerControllable(train)) continue;
    if (board.nodes[train.placement.blockId]?.company !== company) continue;
    actions.trains[train.id] = { ...train.control };
  }
  for (const node of Object.values(board.nodes)) {
    if (!isFacility(node) || !isExitReservable(node) || node.company !== company) continue;
    actions.exitReservations[node.id] = node.exitReservation;
  }
  return actions;
}
