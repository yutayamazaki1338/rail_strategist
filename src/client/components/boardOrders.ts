/**
 * 運行画面の指示の切り替えと、進路の警告の計算（docs/08_operation_screen.md 2章・3章）。
 * 描画には依存しない。移動の候補は有向エッジ（resolveSampleTurn.ts の関数）だけで判定する。
 */

import type { Board, EdgeId, FacilityNode, NodeId, TrainId } from "../../shared/types/board";
import { getNextExitTrainId, isBlock, isExitReservable, isFacility } from "../../shared/types/board";
import type { GameState } from "../../shared/types/game";
import type { Train } from "../../shared/types/train";
import {
  getDefaultEdge,
  getExitOptions,
  getIntendedEdge,
  getMoveOptions,
  getNodeDisplayName,
  getReservedExitEdge,
  getTrainOnBlock,
} from "../../shared/engine/resolveSampleTurn";

const EDGE_VERB = { advance: "進む", reversal: "引き返す", entry: "入庫", exit: "出庫" } as const;

// ---------------------------------------------------------------------------
// 指示の切り替え（08 2章・3章）
// ---------------------------------------------------------------------------

export type TrainOrder = EdgeId | "stop";

/** 列車クリックで巡回する指示の並び：進行先1 → 停止 → 進行先2 → …（進行先1は既定の移動先）。 */
export function getTrainCycle(board: Board, train: Train): TrainOrder[] {
  const options = getMoveOptions(board, train);
  const def = getDefaultEdge(board, train);
  const ordered = def ? [def, ...options.filter((e) => e.id !== def.id)] : options;
  const [first, ...rest] = ordered;
  if (!first) return ["stop"];
  return [first.id, "stop", ...rest.map((e) => e.id)];
}

export function getTrainOrder(board: Board, train: Train): TrainOrder {
  if (train.control.motion === "stop") return "stop";
  return getIntendedEdge(board, train)?.id ?? "stop";
}

export function describeOrder(board: Board, order: TrainOrder): string {
  if (order === "stop") return "停止";
  const edge = board.edges[order];
  return edge ? `${EDGE_VERB[edge.kind]}（${getNodeDisplayName(board, edge.to)}）` : "—";
}

/** 出庫ボタンで巡回する予約の並び：予約なし → 出庫先1 → 出庫先2 → 予約なし。 */
export function getExitCycle(board: Board, facility: FacilityNode): (EdgeId | null)[] {
  return [null, ...getExitOptions(board, facility).map((e) => e.id)];
}

// ---------------------------------------------------------------------------
// 警告：停止中の列車が進路をふさいでいる（08 2章）
// ---------------------------------------------------------------------------

export interface RouteWarning {
  edgeId: EdgeId;
  text: string;
}

function willStay(board: Board, train: Train): boolean {
  if (train.placement.where !== "block") return false;
  return getIntendedEdge(board, train) === null;
}

export function computeWarnings(state: GameState): RouteWarning[] {
  const { board } = state;
  const warnings: RouteWarning[] = [];
  const blocker = (to: NodeId, self: TrainId | null): Train | null => {
    const target = board.nodes[to];
    if (!target || !isBlock(target)) return null;
    const other = getTrainOnBlock(state, target.id);
    return other && other.id !== self && willStay(board, other) ? other : null;
  };
  for (const train of Object.values(state.trains)) {
    const edge = getIntendedEdge(board, train);
    if (!edge) continue;
    const other = blocker(edge.to, train.id);
    if (other) warnings.push({ edgeId: edge.id, text: `${train.id} の進路を、停止中の ${other.id} がふさいでいます。` });
  }
  for (const node of Object.values(board.nodes)) {
    if (!isFacility(node) || !isExitReservable(node)) continue;
    const edge = getReservedExitEdge(board, node);
    if (!edge || !getNextExitTrainId(node)) continue;
    const other = blocker(edge.to, null);
    if (other) warnings.push({ edgeId: edge.id, text: `${node.name}の出庫先を、停止中の ${other.id} がふさいでいます。` });
  }
  return warnings;
}
