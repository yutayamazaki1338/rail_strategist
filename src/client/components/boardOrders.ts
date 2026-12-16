/**
 * 運行画面の指示の切り替えと、進路の警告の計算（docs/08_operation_screen.md 2章・3章）。
 * 描画には依存しない。移動の候補は有向エッジ（resolveSampleTurn.ts の関数）だけで判定する。
 */

import type { Board, EdgeId, FacilityNode, LineColor, NodeId, TrainId } from "../../shared/types/board";
import { LINE_COLORS, getNextExitTrainId, isBlock, isExitReservable, isFacility } from "../../shared/types/board";
import type { Train } from "../../shared/types/train";
import {
  getDefaultEdge,
  getExitOptions,
  getIntendedEdge,
  getMoveOptions,
  getNodeDisplayName,
  getReservedExitEdges,
} from "../../shared/engine/resolveSampleTurn";
import type { BoardTrainsView } from "./boardView";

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

/** 拠点から出庫できる方向（出庫先ブロックの路線）。車両基地は緑線・青線、終点車庫は片方だけ。 */
export function getExitLines(board: Board, facility: FacilityNode): LineColor[] {
  const options = getExitOptions(board, facility);
  return LINE_COLORS.filter((line) => options.some((e) => e.line === line));
}

/** 方向ごとの出庫ボタンで巡回する予約の並び：予約なし → その方向の出庫先1 → 出庫先2 → 予約なし。 */
export function getExitCycle(board: Board, facility: FacilityNode, line: LineColor): (EdgeId | null)[] {
  return [null, ...getExitOptions(board, facility).filter((e) => e.line === line).map((e) => e.id)];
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

/**
 * 進路の警告。渡された公開データにある列車だけで判定する。協力プレイで相手管轄の境界上の列車は
 * 表示データにないため、列車がないことを空きの保証とは扱わず、警告も出さない（docs/15 4.2章）。
 */
export function computeWarnings(state: BoardTrainsView): RouteWarning[] {
  const { board } = state;
  const warnings: RouteWarning[] = [];
  const trainOnBlock = new Map<NodeId, Train>();
  for (const train of Object.values(state.trains)) {
    if (train.placement.where === "block") trainOnBlock.set(train.placement.blockId, train);
  }
  const blocker = (to: NodeId, self: TrainId | null): Train | null => {
    const target = board.nodes[to];
    if (!target || !isBlock(target)) return null;
    const other = trainOnBlock.get(target.id);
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
    if (!getNextExitTrainId(node)) continue;
    for (const edge of getReservedExitEdges(board, node)) {
      const other = blocker(edge.to, null);
      if (other) warnings.push({ edgeId: edge.id, text: `${node.name}の出庫先を、停止中の ${other.id} がふさいでいます。` });
    }
  }
  return warnings;
}
