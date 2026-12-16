/**
 * クライアントから届いた1ターン分の操作を検証し、確定状態に反映する（docs/10 ROOM-02）。
 *
 * 次のどれかに当てはまると、何も反映せずに TurnActionError を投げる。
 * - ゲームが終わっている、または対象ターンが現在のターンと一致しない
 * - 列車が存在しない、操作対象外（王宮列車）、盤面上にいない、他社のブロックにいる
 * - 選んだエッジが、その列車の移動候補（getMoveOptions）に含まれない
 * - 拠点が存在しない、出庫予約できない、他社の拠点、予約したエッジが出庫候補（getExitOptions）に含まれない
 * - 同じ拠点で同じ方向（出庫先の路線）へ2件以上予約している
 *
 * 含まれない列車・拠点は前ターンの状態を引き継ぐ。入力の状態は変更せず、新しい状態を返す。
 */

import { getExitOptions, getMoveOptions } from "../../shared/engine/resolveSampleTurn";
import type { TurnActions } from "../../shared/messages/protocol";
import { buildExitReservation, isExitReservable, isFacility } from "../../shared/types/board";
import type { CompanyId, GameState } from "../../shared/types/game";
import { isPlayerControllable } from "../../shared/types/train";

/** 操作が不正なときのエラー。 */
export class TurnActionError extends Error {
  override name = "TurnActionError";
}

export function applyTurnActions(prev: GameState, actions: TurnActions, company: CompanyId): GameState {
  if (prev.status === "finished") throw new TurnActionError("ゲームは終了しています");
  if (actions.turn !== prev.turnState.turn) {
    throw new TurnActionError(`ターン ${actions.turn} の操作は受け付けません（現在はターン ${prev.turnState.turn}）`);
  }

  const state = structuredClone(prev);
  const { board } = state;

  for (const [trainId, control] of Object.entries(actions.trains)) {
    const train = state.trains[trainId];
    if (!train) throw new TurnActionError(`列車 ${trainId} は存在しません`);
    if (!isPlayerControllable(train)) throw new TurnActionError(`列車 ${trainId} は操作できません`);
    if (train.placement.where !== "block") throw new TurnActionError(`列車 ${trainId} は盤面上にいません`);
    if (board.nodes[train.placement.blockId]?.company !== company) {
      throw new TurnActionError(`列車 ${trainId} は他社のブロックにいます`);
    }
    if (control.motion !== "go" && control.motion !== "stop") {
      throw new TurnActionError(`列車 ${trainId} の操作状態が不正です`);
    }
    const edgeId = control.selectedEdgeId;
    if (edgeId !== null && !getMoveOptions(board, train).some((e) => e.id === edgeId)) {
      throw new TurnActionError(`列車 ${trainId} はエッジ ${edgeId} へ進めません`);
    }
    train.control = { motion: control.motion, selectedEdgeId: edgeId };
  }

  for (const [nodeId, edgeIds] of Object.entries(actions.exitReservations)) {
    const node = board.nodes[nodeId];
    if (!node || !isFacility(node) || !isExitReservable(node)) {
      throw new TurnActionError(`拠点 ${nodeId} は出庫予約できません`);
    }
    if (node.company !== company) throw new TurnActionError(`拠点 ${nodeId} は他社の拠点です`);
    if (!Array.isArray(edgeIds)) throw new TurnActionError(`拠点 ${nodeId} の出庫予約が不正です`);
    const options = getExitOptions(board, node);
    const lines = new Set<string>();
    for (const edgeId of edgeIds) {
      const edge = options.find((e) => e.id === edgeId);
      if (!edge) throw new TurnActionError(`拠点 ${nodeId} からエッジ ${edgeId} へは出庫できません`);
      if (lines.has(edge.line)) throw new TurnActionError(`拠点 ${nodeId} の同じ方向へ重複して出庫を予約しています`);
      lines.add(edge.line);
    }
    // 送られた内容で予約を置き換える（空配列で全解除）
    node.exitReservation = buildExitReservation(board, edgeIds);
  }

  return state;
}
