/**
 * 画面の下書き（操作中の GameState）から、サーバーへ送る1ターン分の自社の操作を取り出す
 * （docs/12_solo_integration_design.md）。
 * 協力プレイでは、受信した公開状態（ClientGameView）をもとにした下書きからも同じ関数で取り出す（docs/15 4.1章）。
 */

import type { TurnActions } from "../messages/protocol";
import { isExitReservable, isFacility, listExitReservation } from "../types/board";
import type { CompanyId, GameState, TurnState } from "../types/game";
import { COMPANY_IDS } from "../types/game";
import { isPlayerControllable } from "../types/train";

/** ソロで人間が担当する会社（もう一方は Bot）。サーバーとクライアントで同じ判定を使う。 */
export function getSoloPlayerCompany(state: GameState): CompanyId {
  const company = COMPANY_IDS.find((c) => state.participants[c].kind === "human");
  if (!company) throw new Error("人間の参加者がいません");
  return company;
}

/** 操作の抽出に必要な部分。GameState・ClientGameView・画面の表示データのどれも渡せる。 */
export type TurnActionSource = Pick<GameState, "board" | "trains"> & { turnState: Pick<TurnState, "turn"> };

/**
 * 自社が操作できるもの（自社ブロック上の操作対象の列車と、自社の出庫予約できる拠点）の操作状態を集める。
 * 入力は変更しない。
 */
export function collectTurnActions(state: TurnActionSource, company: CompanyId): TurnActions {
  const { board } = state;
  const actions: TurnActions = { turn: state.turnState.turn, trains: {}, exitReservations: {} };

  for (const train of Object.values(state.trains)) {
    if (train.placement.where !== "block" || !isPlayerControllable(train)) continue;
    if (board.nodes[train.placement.blockId]?.company !== company) continue;
    actions.trains[train.id] = { ...train.control };
  }
  for (const node of Object.values(board.nodes)) {
    if (!isFacility(node) || !isExitReservable(node) || node.company !== company) continue;
    actions.exitReservations[node.id] = listExitReservation(node.exitReservation);
  }
  return actions;
}
