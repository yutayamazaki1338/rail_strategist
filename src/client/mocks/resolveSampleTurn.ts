/**
 * サンプル盤面を1ターン進める簡易版の自動解決（画面確認用）。
 *
 * 本番のターン処理（サーバ側 src/server/engine）ができるまでの仮実装であり、
 * docs/05_turn_rules.md・07_passenger_and_deck_rules.md の確定ルールに沿いつつ、
 * 未確定事項は以下の仮の挙動とする（確定したら差し替える）。
 * - 「進行」で移動先未選択の場合：同じ路線の advance エッジのうち本線（駅構内なら本線ブロック）を優先する
 * - 複数列車の同一移動先・循環依存（TBD-07）：処理順で先に空いた側が進み、残りは閉塞扱い
 * - 回収する色（TBD-09）：停止した駅の待機乗客を全色まとめて回収する
 * - 玉突きで止まった列車（TBD-13）：「停止」を選んでいた列車のみ回収し、移動に失敗した列車は回収しない
 * - 山札が空のとき：捨て札をそのまま（シャッフルせず）山に戻す
 * - 減点値（TBD-03）：プリセットがないため SAMPLE_PENALTY_VALUES（すべて1点）を使う
 *
 * 入力の状態は変更せず、新しい状態を返す。
 */

import type {
  Board,
  BoardEdge,
  BlockNode,
  FacilityNode,
  NodeId,
  StationId,
  TrainId,
} from "../../shared/types/board";
import {
  canEnterFacility,
  canExitFacility,
  isBlock,
  isFacility,
  isFreightOnlyFacility,
  getOutgoingEdges,
} from "../../shared/types/board";
import type {
  CompanyId,
  GameState,
  PenaltyCounts,
  PenaltyEvent,
  PenaltyKind,
  PenaltyValues,
  PerCompany,
  TurnLogRecord,
  UnixTimeMs,
} from "../../shared/types/game";
import {
  COMPANY_IDS,
  applyPenaltyEvent,
  createEmptyPenaltyCounts,
} from "../../shared/types/game";
import type {
  DrawRequest,
  PassengerCollection,
  PassengerCounts,
  PassengerSpawnResult,
  YellowHandover,
} from "../../shared/types/passenger";
import {
  DEFAULT_NORMAL_DRAWS_PER_TURN,
  createCollectionDrawRequests,
  createEmptyPassengerCounts,
  createHandoverDrawRequest,
  getTotalPassengers,
} from "../../shared/types/passenger";
import type { Train } from "../../shared/types/train";

/** 画面確認用の仮の減点値（すべて1点。本来は難易度プリセットから読み込む）。 */
export const SAMPLE_PENALTY_VALUES: PenaltyValues = {
  overCapacity: 1,
  blockedAhead: 1,
  royalTrainStopped: 1,
  freightNotArrived: 1,
  yellowNotDelivered: 1,
};

/** 1ターン分の解決結果。 */
export interface SampleTurnResolution {
  state: GameState;
  log: TurnLogRecord;
  /** 画面に表示する出来事のメモ。 */
  messages: string[];
}

// ---------------------------------------------------------------------------
// 移動候補
// ---------------------------------------------------------------------------

/** 列車がいるノードのID（盤面外なら null）。 */
export function getTrainNodeId(train: Train): NodeId | null {
  if (train.placement.where === "block") return train.placement.blockId;
  if (train.placement.where === "facility") return train.placement.facilityId;
  return null;
}

/** 列車が現在位置から選べる移動先エッジ（有向エッジのみで判定）。 */
export function getMoveOptions(board: Board, train: Train): BoardEdge[] {
  const nodeId = getTrainNodeId(train);
  if (!nodeId) return [];
  return getOutgoingEdges(board, nodeId).filter((edge) => {
    const target = board.nodes[edge.to];
    if (!target) return false;
    // 積み込み基地は貨物列車のみ進入できる
    if (isFacility(target) && isFreightOnlyFacility(target) && train.kind !== "freight") return false;
    return true;
  });
}

/**
 * 「進行」で移動先未選択のときの既定の移動先（仮）。
 * ブロック上の列車のみ。同じ路線の advance エッジのうち、駅構内の本線ブロック → 駅間ブロック → その他の順で選ぶ。
 */
export function getDefaultEdge(board: Board, train: Train): BoardEdge | null {
  if (train.placement.where !== "block") return null;
  const advances = getMoveOptions(board, train).filter((e) => e.kind === "advance");
  const score = (edge: BoardEdge): number => {
    const target = board.nodes[edge.to];
    if (!target || !isBlock(target)) return 9;
    if (target.location === "station") return target.track === "main" ? 0 : 2;
    return 1;
  };
  return [...advances].sort((a, b) => score(a) - score(b))[0] ?? null;
}

/** 列車が次のターンに通る予定のエッジ（停止・候補なしなら null）。 */
export function getIntendedEdge(board: Board, train: Train): BoardEdge | null {
  if (train.placement.where === "offBoard") return null;
  const motion = train.kind === "royal" ? "go" : train.control.motion;
  if (motion !== "go") return null;
  const nodeId = getTrainNodeId(train);
  const selected = train.control.selectedEdgeId ? board.edges[train.control.selectedEdgeId] : undefined;
  if (selected && selected.from === nodeId) return selected;
  return getDefaultEdge(board, train);
}

// ---------------------------------------------------------------------------
// 1ターンの解決
// ---------------------------------------------------------------------------

function locationCompany(board: Board, train: Train): CompanyId | null {
  const nodeId = getTrainNodeId(train);
  const node = nodeId ? board.nodes[nodeId] : undefined;
  return node ? node.company : null;
}

function removeFromFacility(facility: FacilityNode, trainId: TrainId): void {
  if (facility.facilityKind === "cargoBase") {
    facility.pendingFreightIds = facility.pendingFreightIds.filter((id) => id !== trainId);
  } else {
    facility.storedTrainIds = facility.storedTrainIds.filter((id) => id !== trainId);
  }
}

function addToFacility(facility: FacilityNode, trainId: TrainId): void {
  if (facility.facilityKind === "cargoBase") facility.pendingFreightIds.push(trainId);
  else facility.storedTrainIds.push(trainId);
}

function nodeName(board: Board, nodeId: NodeId): string {
  const node = board.nodes[nodeId];
  if (!node) return nodeId;
  if (isFacility(node)) return node.name;
  if (node.location === "station") {
    const station = board.stations[node.stationId];
    return `${station?.name ?? node.stationId} ${node.line === "green" ? "緑線" : "青線"}${node.track === "main" ? "本線" : "待避線"}`;
  }
  return node.id;
}

/** サンプル盤面を1ターン進める（入力は変更しない）。 */
export function resolveSampleTurn(
  prev: GameState,
  values: PenaltyValues = SAMPLE_PENALTY_VALUES,
  now: UnixTimeMs = Date.now(),
): SampleTurnResolution {
  const state = structuredClone(prev);
  const { board } = state;
  const turn = state.turnState.turn;
  const messages: string[] = [];
  const penaltyEvents: PenaltyEvent[] = [];
  const penaltyCounts: PerCompany<PenaltyCounts> = {
    A: createEmptyPenaltyCounts(),
    B: createEmptyPenaltyCounts(),
  };

  const addPenalty = (
    company: CompanyId,
    kind: PenaltyKind,
    count: number,
    extra: Partial<PenaltyEvent> = {},
  ): void => {
    const event: PenaltyEvent = { turn, company, kind, count, points: count * values[kind], ...extra };
    penaltyEvents.push(event);
    penaltyCounts[company][kind] += count;
    applyPenaltyEvent(state.score, event);
  };

  // ターン開始：拠点の入出庫カウンタを戻す
  for (const node of Object.values(board.nodes)) {
    if (isFacility(node)) {
      node.entriesThisTurn = 0;
      node.exitsThisTurn = 0;
    }
  }

  // ---- ① 操作反映（移動） ----
  const trains = Object.values(state.trains);
  const occupancy = new Map<NodeId, TrainId>();
  for (const t of trains) if (t.placement.where === "block") occupancy.set(t.placement.blockId, t.id);

  const pending = new Map<TrainId, BoardEdge>();
  for (const t of trains) {
    const edge = getIntendedEdge(board, t);
    if (edge) pending.set(t.id, edge);
    else if (t.kind !== "royal" && t.control.motion === "go" && t.placement.where === "facility") {
      messages.push(`${t.id}：出庫先が選ばれていないため、${nodeName(board, t.placement.facilityId)}にとどまりました。`);
    }
  }

  const moved = new Set<TrainId>();
  const tryMove = (train: Train, edge: BoardEdge): boolean => {
    const origin = board.nodes[edge.from];
    const target = board.nodes[edge.to];
    if (!origin || !target) return false;

    if (isFacility(origin) && !canExitFacility(origin)) return false;

    if (isBlock(target)) {
      if (occupancy.has(target.id)) return false;
    } else {
      if (!canEnterFacility(target)) return false;
      if (isFreightOnlyFacility(target) && train.kind !== "freight") return false;
    }

    // 移動元から外す
    if (isBlock(origin)) occupancy.delete(origin.id);
    else {
      removeFromFacility(origin, train.id);
      origin.exitsThisTurn += 1;
    }
    // 移動先へ置く
    if (isBlock(target)) {
      occupancy.set(target.id, train.id);
      train.placement = { where: "block", blockId: target.id };
    } else {
      addToFacility(target, train.id);
      target.entriesThisTurn += 1;
      train.placement = { where: "facility", facilityId: target.id };
    }
    train.control.selectedEdgeId = null;
    const verb = edge.kind === "reversal" ? "引き返し" : edge.kind === "entry" ? "入庫" : edge.kind === "exit" ? "出庫" : "移動";
    messages.push(`${train.id}：${nodeName(board, origin.id)} → ${nodeName(board, target.id)}（${verb}）`);
    return true;
  };

  // 先行列車が空けたブロックへ後続列車が進めるよう、進めなくなるまで繰り返す（05 3.2章）
  let progressed = true;
  while (progressed) {
    progressed = false;
    for (const [trainId, edge] of [...pending]) {
      const train = state.trains[trainId];
      if (train && tryMove(train, edge)) {
        pending.delete(trainId);
        moved.add(trainId);
        progressed = true;
      }
    }
  }

  // 進めなかった列車
  for (const [trainId, edge] of pending) {
    const train = state.trains[trainId];
    if (!train) continue;
    const target = board.nodes[edge.to];
    const company = locationCompany(board, train);
    if (target && isBlock(target) && occupancy.has(target.id) && company) {
      const kind: PenaltyKind = train.kind === "royal" ? "royalTrainStopped" : "blockedAhead";
      addPenalty(company, kind, 1, { trainId, nodeId: getTrainNodeId(train) ?? undefined });
      messages.push(`${trainId}：移動先（${nodeName(board, target.id)}）がふさがっていて進めませんでした（減点）。`);
    } else {
      messages.push(`${trainId}：入出庫の上限などにより進めませんでした。`);
    }
  }

  // ---- ② 乗車（回収） ----
  const collections: PassengerCollection[] = [];
  const drawRequests: DrawRequest[] = [];
  const collectedStations = new Set<StationId>();
  for (const train of trains) {
    if (train.kind !== "local" || moved.has(train.id) || train.control.motion !== "stop") continue;
    if (train.placement.where !== "block") continue;
    const block = board.nodes[train.placement.blockId];
    if (!block || !isBlock(block) || block.location !== "station") continue;
    if (collectedStations.has(block.stationId)) continue;
    const station = board.stations[block.stationId];
    if (!station || getTotalPassengers(station.waiting) === 0) continue;

    const collected: PassengerCounts = { ...station.waiting };
    station.waiting = createEmptyPassengerCounts();
    train.yellowPassengers += collected.yellow;
    collectedStations.add(station.id);
    collections.push({ turn, trainId: train.id, stationId: station.id, collected });
    drawRequests.push(...createCollectionDrawRequests(station.company, collected));
    messages.push(
      `${train.id}：${station.name}で回収（緑${collected.green}・青${collected.blue}・黄${collected.yellow}）`,
    );
  }

  // ---- 黄色の乗客の受け渡し（直通境界ブロック） ----
  const handovers: YellowHandover[] = [];
  for (const train of trains) {
    if (train.kind !== "local" || train.yellowPassengers <= 0 || train.placement.where !== "block") continue;
    const block = board.nodes[train.placement.blockId];
    if (!block || !isBlock(block) || block.location !== "border") continue;
    const handover: YellowHandover = { turn, trainId: train.id, receiver: block.company, passengers: train.yellowPassengers };
    handovers.push(handover);
    const request = createHandoverDrawRequest(handover);
    if (request) drawRequests.push(request);
    train.yellowPassengers = 0;
    messages.push(`${train.id}：黄色の乗客${handover.passengers}名を${handover.receiver}社へ受け渡し`);
  }

  // ---- ④ 乗客発生（山札） ----
  const spawns: PassengerSpawnResult[] = [];
  const normalRequests: DrawRequest[] = COMPANY_IDS.map((company) => ({
    company,
    deck: "normal",
    cards: DEFAULT_NORMAL_DRAWS_PER_TURN,
    reason: "turn",
  }));
  for (const request of [...normalRequests, ...drawRequests]) {
    const deck = state.decks[request.company][request.deck];
    for (let i = 0; i < request.cards; i++) {
      if (deck.drawPile.length === 0) {
        deck.drawPile = deck.discardPile;
        deck.discardPile = [];
      }
      const card = deck.drawPile.shift();
      if (!card) break;
      deck.discardPile.push(card);
      const station = board.stations[card.stationId];
      if (!station) continue;
      const vacancy = Math.max(0, station.capacity - getTotalPassengers(station.waiting));
      const added = Math.min(card.count, vacancy);
      const overflowed = card.count - added;
      station.waiting[card.color] += added;
      spawns.push({ turn, company: request.company, card, reason: request.reason, added, overflowed });
      const colorName = card.color === "green" ? "緑" : card.color === "blue" ? "青" : "黄";
      messages.push(`${station.name}に${colorName}の乗客が${added}名発生${overflowed > 0 ? `（${overflowed}名あふれ・減点）` : ""}`);
      if (overflowed > 0) addPenalty(station.company, "overCapacity", overflowed, { stationId: station.id });
    }
  }

  // ---- ⑤ 終了判定・次ターンへ ----
  const isLastTurn = turn >= state.turnState.totalTurns;
  if (isLastTurn) {
    for (const train of trains) {
      const company = locationCompany(board, train);
      if (!company) continue;
      if (train.kind === "local" && train.yellowPassengers > 0) {
        addPenalty(company, "yellowNotDelivered", train.yellowPassengers, { trainId: train.id });
      }
      if (train.kind === "freight" && train.deliveredTurn === null) {
        addPenalty(company, "freightNotArrived", 1, { trainId: train.id });
      }
    }
    state.turnState.timer = { phase: "finished", startedAt: now, endsAt: null, durationSec: null };
    state.status = "finished";
    state.endedAt = now;
    messages.push("25ターンが終了しました。");
  } else {
    state.turnState.turn = turn + 1;
    state.turnState.timer = { phase: "ready", startedAt: now, endsAt: null, durationSec: null };
  }
  state.turnState.readyByCompany = { A: false, B: false };
  state.turnState.submittedByCompany = { A: false, B: false };

  const log: TurnLogRecord = {
    turn,
    stationWaiting: Object.fromEntries(
      Object.values(board.stations).map((s) => [s.id, { ...s.waiting }]),
    ),
    penaltyCounts,
    penaltyEvents,
    spawns,
    collections,
    handovers,
    requests: [],
  };
  state.turnLogs.push(log);

  return { state, log, messages };
}

/** ブロック上の列車（いなければ null）。 */
export function getTrainOnBlock(state: GameState, blockId: NodeId): Train | null {
  return Object.values(state.trains).find(
    (t) => t.placement.where === "block" && t.placement.blockId === blockId,
  ) ?? null;
}

/** 拠点内の列車。 */
export function getTrainsInFacility(state: GameState, facilityId: NodeId): Train[] {
  return Object.values(state.trains).filter(
    (t) => t.placement.where === "facility" && t.placement.facilityId === facilityId,
  );
}

/** 画面表示用のノード名。 */
export function getNodeDisplayName(board: Board, nodeId: NodeId): string {
  return nodeName(board, nodeId);
}

/** ブロックかどうか（画面側の型の絞り込み用）。 */
export function asBlock(board: Board, nodeId: NodeId): BlockNode | null {
  const node = board.nodes[nodeId];
  return node && isBlock(node) ? node : null;
}
