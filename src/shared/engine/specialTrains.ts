/**
 * 特殊列車（貨物列車・王宮列車）の発車処理（docs/17 4章の暫定仕様）。
 *
 * - 第Nターンの予定は、第N−1ターンの解決の「④乗客・特殊列車の発生」ステップで盤面に出す。
 *   解決後の状態（第Nターン）の操作開始時点で、列車は盤面（または貨物プール）にいる。
 * - 貨物列車：発生元の積み込み基地のプールに入れ、1ターン1編成ずつ、目的地の会社の方向の出庫先ブロックが
 *   空いていれば盤面へ出す。占有されていればプールに残し、次ターン以降に再試行する（減点なし）。
 * - 王宮列車：出現ブロックが空いていれば出現する。占有されていれば予定を残し、次ターン以降に再試行する。
 *   運行はシステムが行い、移動候補（有向エッジ）の最短経路で目的地の車両基地へ向かう。
 * - 発車した予定は `specialSchedule` から取り除く（同じ予定を二重に処理しない）。車両ストックを減らす。
 *
 * 入力の状態を直接書き換える（呼び出し側が複製した状態を渡す）。
 */

import type { Board, BoardEdge, ExitEdge, FacilityNode, NodeId } from "../types/board";
import { OUTBOUND_LINE_BY_COMPANY, getOutgoingEdges, isBlock, isFacility } from "../types/board";
import type { FreightSpawnSpec, GameState, RoyalSpawnSpec, SpawnCountdown, SpecialSchedule, TurnNumber } from "../types/game";
import { VEHICLE_TOTALS } from "../types/game";
import type { FreightTrain, RoyalTrain, Train } from "../types/train";
import { createDefaultControl, createStoredControl } from "../types/train";

/** 予定の発車ターン（指定ターン以外は発車しない）。 */
function scheduledTurn(spec: FreightSpawnSpec | RoyalSpawnSpec): number {
  return spec.timing.type === "atTurn" ? spec.timing.turn : Number.POSITIVE_INFINITY;
}

/** 車両ID（`F-01`〜、`R-01`〜）。 */
const vehicleId = (prefix: "F" | "R", index: number): string => `${prefix}-${String(index).padStart(2, "0")}`;

/**
 * 運行画面に出す次回の発車予定。種別ごとの未発車の予定のうち最も早いターン。予定がなければ null。
 * stateTurn は状態のターン。次の解決で出るのは stateTurn + 1 以降なので、遅れている予定（出現位置が占有されたまま）も
 * それより前にはならない。
 */
export function computeSpawnCountdowns(schedule: SpecialSchedule, stateTurn: TurnNumber): SpawnCountdown[] {
  const next = (specs: (FreightSpawnSpec | RoyalSpawnSpec)[]): TurnNumber | null =>
    specs.length === 0 ? null : Math.max(Math.min(...specs.map(scheduledTurn)), stateTurn + 1);
  return [
    { kind: "freight", nextTurn: next(schedule.freight) },
    { kind: "royal", nextTurn: next(schedule.royal) },
  ];
}

function occupiedBlocks(state: GameState): Set<NodeId> {
  const occupied = new Set<NodeId>();
  for (const train of Object.values(state.trains)) {
    if (train.placement.where === "block") occupied.add(train.placement.blockId);
  }
  return occupied;
}

/** 発生元の積み込み基地の出庫先エッジ（目的地の会社がある側の路線）。 */
function freightExitEdges(board: Board, origin: FacilityNode): ExitEdge[] {
  const line = OUTBOUND_LINE_BY_COMPANY[origin.company];
  return getOutgoingEdges(board, origin.id).filter((e): e is ExitEdge => e.kind === "exit" && e.line === line);
}

/**
 * 解決後の状態（ターン番号は次のターン）に対して、発車の期日が来た特殊列車を処理する。
 * 返り値は画面に出す出来事の文言。
 */
export function departSpecialTrains(state: GameState): string[] {
  const { specialSchedule: schedule, vehicleStock: stock, board } = state;
  if (!schedule || !stock) return [];
  const dueTurn = state.turnState.turn;
  const messages: string[] = [];

  // ---- 貨物列車：期日が来た予定の編成を、発生元の積み込み基地のプールへ入れる ----
  const waitingFreight: FreightSpawnSpec[] = [];
  for (const spec of schedule.freight) {
    if (scheduledTurn(spec) > dueTurn) {
      waitingFreight.push(spec);
      continue;
    }
    const origin = board.nodes[spec.originId];
    const destination = board.nodes[spec.destinationId];
    if (!origin || !destination || !isFacility(origin) || origin.facilityKind !== "cargoBase") continue;
    for (let i = 0; i < spec.count && stock.freight > 0; i++) {
      const id = vehicleId("F", VEHICLE_TOTALS.freight - stock.freight + 1);
      stock.freight -= 1;
      const train: FreightTrain = {
        id,
        kind: "freight",
        owner: origin.company,
        placement: { where: "facility", facilityId: origin.id },
        control: createStoredControl(),
        originId: origin.id,
        destinationId: destination.id,
        spawnedTurn: dueTurn,
        deliveredTurn: null,
      };
      state.trains[id] = train;
      origin.pendingFreightIds.push(id);
      messages.push(`${id}：貨物列車が${origin.name}で発生しました（目的地：${isFacility(destination) ? destination.name : destination.id}）。`);
    }
  }
  schedule.freight = waitingFreight;

  // ---- 王宮列車：出現ブロックが空いていれば出現する。空いていなければ予定を残す ----
  const occupied = occupiedBlocks(state);
  const waitingRoyal: RoyalSpawnSpec[] = [];
  for (const spec of schedule.royal) {
    const spawn = board.nodes[spec.spawnBlockId];
    if (scheduledTurn(spec) > dueTurn || !spawn || !isBlock(spawn)) {
      waitingRoyal.push(spec);
      continue;
    }
    if (occupied.has(spawn.id) || stock.royal <= 0) {
      waitingRoyal.push(spec);
      continue;
    }
    const id = vehicleId("R", VEHICLE_TOTALS.royal - stock.royal + 1);
    stock.royal -= 1;
    const train: RoyalTrain = {
      id,
      kind: "royal",
      owner: "special",
      placement: { where: "block", blockId: spawn.id },
      control: createDefaultControl(),
      destinationId: spec.destinationId,
    };
    state.trains[id] = train;
    occupied.add(spawn.id);
    messages.push(`${id}：王宮列車が${spawn.id}に出現しました。`);
  }
  schedule.royal = waitingRoyal;

  // ---- 積み込み基地のプール先頭を、出庫先が空いていれば盤面へ出す（1ターン1編成） ----
  for (const node of Object.values(board.nodes)) {
    if (!isFacility(node) || node.facilityKind !== "cargoBase") continue;
    const trainId = node.pendingFreightIds[0];
    const train = trainId ? state.trains[trainId] : undefined;
    if (!train) continue;
    const edge = freightExitEdges(board, node).find((e) => !occupied.has(e.to));
    if (!edge) continue;
    node.pendingFreightIds = node.pendingFreightIds.slice(1);
    node.exitsThisTurn += 1;
    train.placement = { where: "block", blockId: edge.to };
    train.control = createDefaultControl();
    occupied.add(edge.to);
    messages.push(`${train.id}：貨物列車が${node.name}から出庫しました。`);
  }

  return messages;
}

/**
 * 盤面上の王宮列車の次の移動先を、目的地の車両基地への最短経路で決める。
 * 移動候補は `getMoveOptions`（有向エッジ・入庫の可否を含む）で、経路がなければ既定の移動先（null）に任せる。
 */
export function assignRoyalRoutes(
  state: GameState,
  getMoveOptions: (board: Board, train: Train) => BoardEdge[],
): void {
  for (const train of Object.values(state.trains)) {
    if (train.kind !== "royal" || !train.destinationId || train.placement.where !== "block") continue;
    const edge = firstEdgeToward(state.board, train, train.placement.blockId, train.destinationId, getMoveOptions);
    train.control = { motion: "go", selectedEdgeId: edge?.id ?? null };
  }
}

/** 幅優先探索で、目的地へ向かう最短経路の最初のエッジ。到達できなければ null。 */
function firstEdgeToward(
  board: Board,
  train: Train,
  start: NodeId,
  goal: NodeId,
  getMoveOptions: (board: Board, train: Train) => BoardEdge[],
): BoardEdge | null {
  const firstEdge = new Map<NodeId, BoardEdge>();
  const seen = new Set<NodeId>([start]);
  const queue: NodeId[] = [start];
  while (queue.length > 0) {
    const id = queue.shift()!;
    const node = board.nodes[id];
    if (!node || !isBlock(node)) continue; // 拠点からは先へ進まない（入庫すれば終わり）
    const probe: Train = { ...train, placement: { where: "block", blockId: id } };
    for (const edge of getMoveOptions(board, probe)) {
      if (seen.has(edge.to)) continue;
      seen.add(edge.to);
      const via = id === start ? edge : firstEdge.get(id)!;
      if (edge.to === goal) return via;
      firstEdge.set(edge.to, via);
      queue.push(edge.to);
    }
  }
  return null;
}
