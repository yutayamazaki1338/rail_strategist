/**
 * サンプル盤面を1ターン進める簡易版の自動解決（画面確認用）。
 *
 * 本番のターン処理（サーバ側 src/server/engine）ができるまでの仮実装であり、
 * docs/05_turn_rules.md・07_passenger_and_deck_rules.md の確定ルールに沿いつつ、
 * 未確定事項は以下の仮の挙動とする（確定したら差し替える）。
 * - 「進行」で移動先未選択の場合：advance エッジのうち本線を優先し、なければ引き返し → 入庫
 * - 複数列車の同一移動先・循環依存（TBD-07）：処理順で先に空いた側が進み、残りは閉塞扱い
 * - 玉突きで止まった列車（TBD-13）：「停止」を選んでいた列車のみ回収し、移動に失敗した列車は回収しない
 * - 出庫予約はターンの解決で解除する（成功しても失敗しても使われなくても、次ターンは予約なし）
 * - 出庫：車両基地は緑線・青線に各1編成（先に入庫した編成から）、終点車庫は1編成。在庫が予約数より少ないときは、
 *   残る1編成が緑線→青線の順に空いている方向へ出る（docs/17 3章）
 * - 貨物列車の発生・積み込み基地からの自動出庫（TBD-02）と王宮列車の出現・経路（TBD-14）：暫定仕様で
 *   specialTrains.ts が処理する（docs/17 4.1章）。プリセットから作った状態（specialSchedule あり）のみ
 * - 普通列車の入庫：所有会社（owner）の車両基地のみ。直通後も編成の所有会社で判定する
 * - 普通列車の運行範囲（Issue #22）：所有会社（owner）で判定し、相手側の終端駅（A社＝エルムスウォース・バレー、
 *   B社＝フェントンブリッジ）の本線と、終端駅の待避線から範囲外へ出る進路は移動候補にしない
 * - 目的地へ到着した貨物列車（TBD-02）：盤面から外す
 * - 王宮列車の経路（TBD-14）：既定の移動先を使う。車両基地へ入庫したら盤面から外す
 * - 減点値（TBD-03）・通常ドロー枚数（TBD-08）：引数で渡されたプリセットの値を使う。
 *   省略時は SAMPLE_PENALTY_VALUES（すべて1点）と DEFAULT_NORMAL_DRAWS_PER_TURN を使う
 *
 * 入力の状態は変更せず、新しい状態を返す。
 */

import type {
  Board,
  BoardEdge,
  BlockNode,
  BoardNode,
  ExitEdge,
  FacilityNode,
  NodeId,
  StationId,
  TrainId,
} from "../types/board";
import {
  canEnterFacility,
  createEmptyExitReservation,
  canExitFacility,
  canTrainKindEnterFacility,
  getOutgoingEdges,
  isBlock,
  isExitReservable,
  isFacility,
  listExitReservation,
} from "../types/board";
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
} from "../types/game";
import {
  COMPANY_IDS,
  applyPenaltyEvent,
  createEmptyPenaltyCounts,
  getFinalTeamPenalty,
} from "../types/game";
import type {
  DrawRequest,
  PassengerCollection,
  PassengerCounts,
  PassengerSpawnResult,
  YellowHandover,
} from "../types/passenger";
import {
  DEFAULT_NORMAL_DRAWS_PER_TURN,
  PASSENGER_COLORS,
  createCollectionDrawRequests,
  createEmptyPassengerCounts,
  createHandoverDrawRequest,
  getCollectableColors,
  getTotalPassengers,
} from "../types/passenger";
import type { Train } from "../types/train";
import { createDefaultControl, createStoredControl } from "../types/train";
import { shuffle } from "./random";
import { assignRoyalRoutes, computeSpawnCountdowns, departSpecialTrains } from "./specialTrains";

/** 減点値を指定しないときの既定値（すべて1点。ルームでは難易度プリセットの値を渡す）。 */
export const SAMPLE_PENALTY_VALUES: PenaltyValues = {
  overCapacity: 1,
  blockedAhead: 1,
  royalTrainStopped: 1,
  freightNotArrived: 1,
  yellowNotDelivered: 1,
};

/**
 * 解決演出のステップ（08_operation_screen.md 4章）。
 * - move:    列車移動（移動・入出庫・直通）
 * - collect: 乗客回収
 * - penalty: 運行の減点（閉塞・王宮列車停止）
 * - spawn:   乗客・特殊列車の発生（定員超過の減点を含む）
 */
export type ResolutionStep = "move" | "collect" | "penalty" | "spawn";

export const RESOLUTION_STEPS: readonly ResolutionStep[] = ["move", "collect", "penalty", "spawn"] as const;

/** 画面に表示する出来事。 */
export interface SampleMessage {
  step: ResolutionStep;
  text: string;
}

/** 1ターン分の解決結果。 */
export interface SampleTurnResolution {
  /** 解決後の状態（次ターン）。 */
  state: GameState;
  log: TurnLogRecord;
  messages: SampleMessage[];
  /** 演出用の途中経過（移動後・回収後の状態）。 */
  stages: { afterMove: GameState; afterCollect: GameState };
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

/**
 * 列車が拠点へ入庫できるか（拠点の種別の制約に加え、普通列車は所有会社の車両基地にだけ入庫できる）。
 * 直通で他社の区間にいても、編成の所有会社（owner）で判定する。王宮列車は owner が special のため対象外。
 */
function canTrainEnterFacility(facility: FacilityNode, train: Train): boolean {
  if (!canTrainKindEnterFacility(facility, train.kind)) return false;
  return !(train.kind === "local" && facility.facilityKind === "depot" && facility.company !== train.owner);
}

/**
 * 普通列車が相手側で運行できる範囲の終端（Issue #22、docs/05_turn_rules.md）。
 * 所有会社ごとに、終端駅（本線へは進めない）と、終端駅の待避線から範囲外へ出る先のブロックを持つ。
 * A社＝エルムスウォース・バレー（待避線 B-ELM-B-SIDING から B-ET-B1 へは進めない）、
 * B社＝フェントンブリッジ（待避線 A-FEN-G-SIDING から A-AF-G2 へは進めない）。
 */
const THROUGH_SERVICE_LIMITS: Record<CompanyId, { terminalStationId: StationId; outOfRangeBlockId: NodeId }> = {
  A: { terminalStationId: "B-ST-ELMS", outOfRangeBlockId: "B-ET-B1" },
  B: { terminalStationId: "A-ST-FENTON", outOfRangeBlockId: "A-AF-G2" },
};

/**
 * 普通列車の運行範囲外のノードか。所有会社（owner）で判定し、現在位置の管轄は使わない。
 * 貨物列車・王宮列車は対象外（既存の運行ルールに従う）。
 */
function isOutsideThroughServiceRange(target: BoardNode, train: Train): boolean {
  if (train.kind !== "local") return false;
  const limit = THROUGH_SERVICE_LIMITS[train.owner];
  if (target.id === limit.outOfRangeBlockId) return true;
  return (
    isBlock(target) &&
    target.location === "station" &&
    target.stationId === limit.terminalStationId &&
    target.track === "main"
  );
}

/**
 * ブロック上の列車が現在位置から選べる移動先エッジ（有向エッジのみで判定）。
 * 拠点内の編成は列車ごとに指示しないため空（出庫は getExitOptions と拠点の出庫予約で扱う）。
 * 普通列車は、所有会社ごとの運行範囲外（終端駅の本線、終端駅の待避線から範囲外へ出る進路）を候補にしない。
 */
export function getMoveOptions(board: Board, train: Train): BoardEdge[] {
  if (train.placement.where !== "block") return [];
  return getOutgoingEdges(board, train.placement.blockId).filter((edge) => {
    const target = board.nodes[edge.to];
    if (!target) return false;
    if (isOutsideThroughServiceRange(target, train)) return false;
    if (isFacility(target)) {
      if (!canTrainEnterFacility(target, train)) return false;
      // 積み込み基地へは目的地の貨物列車のみ入庫できる
      if (target.facilityKind === "cargoBase") return train.kind === "freight" && train.destinationId === target.id;
    }
    return true;
  });
}

/** 拠点の出庫先エッジ（出庫予約の候補）。 */
export function getExitOptions(board: Board, facility: FacilityNode): ExitEdge[] {
  return getOutgoingEdges(board, facility.id).filter((e): e is ExitEdge => e.kind === "exit");
}

/**
 * 「進行」で移動先未選択のときの既定の移動先（仮）。
 * advance エッジを優先し、駅構内の本線ブロック → 駅間ブロック → 待避線の順で選ぶ（通常の分岐では本線、05 1.2章）。
 * advance がない位置（行き止まりの待避線など）では、引き返し → 入庫の順で唯一の進行先を使う。
 */
export function getDefaultEdge(board: Board, train: Train): BoardEdge | null {
  const score = (edge: BoardEdge): number => {
    if (edge.kind === "reversal") return 10;
    if (edge.kind === "entry") return 11;
    const target = board.nodes[edge.to];
    if (!target || !isBlock(target)) return 9;
    if (target.location === "station") return target.track === "main" ? 0 : 2;
    return 1;
  };
  return [...getMoveOptions(board, train)].sort((a, b) => score(a) - score(b))[0] ?? null;
}

/** ブロック上の列車が次のターンに通る予定のエッジ（停止・候補なし・拠点内なら null）。 */
export function getIntendedEdge(board: Board, train: Train): BoardEdge | null {
  if (train.placement.where !== "block") return null;
  const motion = train.kind === "royal" ? "go" : train.control.motion;
  if (motion !== "go") return null;
  const selected = train.control.selectedEdgeId ? board.edges[train.control.selectedEdgeId] : undefined;
  if (selected && getMoveOptions(board, train).some((e) => e.id === selected.id)) return selected;
  return getDefaultEdge(board, train);
}

/** 拠点の出庫予約のエッジ（緑線・青線の順。予約なし・無効なものは含めない）。 */
export function getReservedExitEdges(board: Board, facility: FacilityNode): ExitEdge[] {
  if (!isExitReservable(facility)) return [];
  return listExitReservation(facility.exitReservation).flatMap((id) => {
    const edge = board.edges[id];
    return edge && edge.kind === "exit" && edge.from === facility.id ? [edge] : [];
  });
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

/**
 * 盤面を1ターン進める（入力は変更しない）。
 * values は減点要因ごとの減点値、normalDrawsPerTurn は各社が毎ターン引く通常の山札の枚数。
 */
export function resolveSampleTurn(
  prev: GameState,
  values: PenaltyValues = SAMPLE_PENALTY_VALUES,
  now: UnixTimeMs = Date.now(),
  normalDrawsPerTurn: number = DEFAULT_NORMAL_DRAWS_PER_TURN,
): SampleTurnResolution {
  const state = structuredClone(prev);
  const { board } = state;
  const turn = state.turnState.turn;
  const messages: SampleMessage[] = [];
  const say = (step: ResolutionStep, text: string): void => {
    messages.push({ step, text });
  };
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
  // 王宮列車はシステムが運行する：目的地の車両基地への最短経路の次のエッジを選ぶ
  assignRoyalRoutes(state, getMoveOptions);
  const trains = Object.values(state.trains);
  const occupancy = new Map<NodeId, TrainId>();
  for (const t of trains) if (t.placement.where === "block") occupancy.set(t.placement.blockId, t.id);

  // 回収判定はターン開始時に停止を選んでいた列車のみ（閉塞で停止に切り替わった列車は TBD-13 のため回収しない）
  const chosenStop = new Set<TrainId>(
    trains.filter((t) => t.kind !== "royal" && t.control.motion === "stop").map((t) => t.id),
  );

  // 列車ごとの移動先の候補（先頭から順に試し、最初に動けたものを使う）
  const pending = new Map<TrainId, BoardEdge[]>();
  // 盤面上の列車
  for (const t of trains) {
    const edge = getIntendedEdge(board, t);
    if (edge) pending.set(t.id, [edge]);
  }
  // 拠点の出庫予約：緑線・青線の順に、格納順（先に入庫した編成）の先頭から1編成ずつ割り当てる（docs/17 3章）。
  // 在庫が予約数より少ない（在庫1で両方向を予約）ときは、その1編成が空いている方向へ出る（緑線→青線の順）
  for (const node of Object.values(board.nodes)) {
    if (!isFacility(node) || !isExitReservable(node)) continue;
    const edges = getReservedExitEdges(board, node);
    const stored = node.storedTrainIds;
    const count = Math.min(edges.length, stored.length);
    for (let i = 0; i < count; i++) {
      pending.set(stored[i]!, i === count - 1 ? edges.slice(i) : [edges[i]!]);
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
    } else if (!canEnterFacility(target) || !canTrainEnterFacility(target, train)) {
      return false;
    }

    // 移動元から外す
    if (isBlock(origin)) occupancy.delete(origin.id);
    else {
      removeFromFacility(origin, train.id);
      origin.exitsThisTurn += 1;
    }

    const verb = edge.kind === "reversal" ? "引き返し" : edge.kind === "entry" ? "入庫" : edge.kind === "exit" ? "出庫" : "移動";
    say("move", `${train.id}：${nodeName(board, origin.id)} → ${nodeName(board, target.id)}（${verb}）`);

    // 移動先へ置く
    if (isBlock(target)) {
      occupancy.set(target.id, train.id);
      train.placement = { where: "block", blockId: target.id };
      // 出庫して盤面に出た列車は進行で初期化（05 1.2章）。盤面上の移動では進行を引き継ぎ、移動先は既定に戻す
      if (isFacility(origin)) train.control = createDefaultControl();
      else train.control.selectedEdgeId = null;
      return true;
    }

    target.entriesThisTurn += 1;
    if (train.kind === "royal" && target.facilityKind === "depot") {
      // 王宮列車は車両基地へ入庫すると盤面から消える（05 2.2章）
      train.placement = { where: "offBoard" };
      say("move", `${train.id}：王宮列車が${target.name}に到着し、運行を終えました。`);
      return true;
    }
    if (train.kind === "freight" && target.id === train.destinationId) {
      // 目的地の積み込み基地へ入庫した時点で到着（05 2.3章）。到着後の扱いは TBD-02（仮に盤面から外す）
      train.deliveredTurn = turn;
      train.placement = { where: "offBoard" };
      say("move", `${train.id}：貨物列車が${target.name}に到着しました。`);
      return true;
    }
    addToFacility(target, train.id);
    train.placement = { where: "facility", facilityId: target.id };
    // 入庫した編成は出庫予約なしで格納する（出庫は拠点ごとの予約で行う、05 2.1章）
    train.control = createStoredControl();
    return true;
  };

  // 先行列車が空けたブロックへ後続列車が進めるよう、進めなくなるまで繰り返す（05 3.2章）
  let progressed = true;
  while (progressed) {
    progressed = false;
    for (const [trainId, edges] of [...pending]) {
      const train = state.trains[trainId];
      if (train && edges.some((edge) => tryMove(train, edge))) {
        pending.delete(trainId);
        moved.add(trainId);
        progressed = true;
      }
    }
  }

  // 進めなかった列車
  for (const [trainId, edges] of pending) {
    const train = state.trains[trainId];
    if (!train) continue;
    // 閉塞の原因は、占有されているブロックを移動先にしている候補（なければ先頭の候補）で示す
    const edge = edges.find((e) => occupancy.has(e.to)) ?? edges[0]!;
    const target = board.nodes[edge.to];
    const origin = board.nodes[edge.from];
    const company = locationCompany(board, train);
    if (target && isBlock(target) && occupancy.has(target.id) && company) {
      const kind: PenaltyKind = train.kind === "royal" ? "royalTrainStopped" : "blockedAhead";
      addPenalty(company, kind, 1, { trainId, nodeId: getTrainNodeId(train) ?? undefined });
      if (origin && isFacility(origin)) {
        // 出庫できなかった：編成は格納したまま、予約は下で解除する（05 3.4章）
        say("penalty", `${origin.name}：出庫先（${nodeName(board, target.id)}）が空かず、${trainId}を出庫できませんでした（閉塞・予約解除）。`);
      } else {
        say(
          "penalty",
          train.kind === "royal"
            ? `${trainId}：王宮列車が${nodeName(board, target.id)}の手前で停止しました（減点）。`
            : `${trainId}：移動先（${nodeName(board, target.id)}）がふさがっていて進めませんでした（閉塞）。`,
        );
        // 閉塞した操作対象の列車はその場に留まり、次ターンの指示を停止に切り替える（05 3.4章）
        if (train.kind !== "royal") train.control.motion = "stop";
      }
    } else {
      say("move", `${trainId}：入出庫の上限などにより進めませんでした。`);
    }
  }

  // 解決した予約も、閉塞・在庫不足で使われなかった予約も、すべて解除する（次ターンは予約なし）
  for (const node of Object.values(board.nodes)) {
    if (isFacility(node) && isExitReservable(node)) node.exitReservation = createEmptyExitReservation();
  }

  const afterMove = structuredClone(state);

  // ---- ② 乗車（回収） ----
  const collections: PassengerCollection[] = [];
  const drawRequests: DrawRequest[] = [];
  // 緑・青の回収ドローは会社単位のターン集計で決める（全編成の回収後に、色ごとに1枚）
  const collectedByCompany: PerCompany<PassengerCounts> = {
    A: createEmptyPassengerCounts(),
    B: createEmptyPassengerCounts(),
  };
  for (const train of trains) {
    if (train.kind !== "local" || moved.has(train.id) || !chosenStop.has(train.id)) continue;
    if (train.placement.where !== "block") continue;
    const block = board.nodes[train.placement.blockId];
    if (!block || !isBlock(block) || block.location !== "station") continue;
    const station = board.stations[block.stationId];
    if (!station) continue;

    // 停車したホームの路線の色（相手会社へ向かう線なら黄色も）だけを回収する（07 4章、TBD-09）
    const collected = createEmptyPassengerCounts();
    for (const color of getCollectableColors(station.company, block.line)) {
      collected[color] = station.waiting[color];
      station.waiting[color] = 0;
    }
    if (getTotalPassengers(collected) === 0) continue;
    train.yellowPassengers += collected.yellow;
    collections.push({ turn, trainId: train.id, stationId: station.id, collected });
    for (const color of PASSENGER_COLORS) collectedByCompany[station.company][color] += collected[color];
    say("collect", `${train.id}：${station.name}で回収（緑${collected.green}・青${collected.blue}・黄${collected.yellow}）`);
  }

  for (const company of COMPANY_IDS) drawRequests.push(...createCollectionDrawRequests(company, collectedByCompany[company]));

  const afterCollect = structuredClone(state);

  // ---- 黄色の乗客の受け渡し（直通境界ブロック） ----
  // このターンに直通境界ブロックへ進入した編成だけが対象（閉塞・停車で境界に留まる編成は再計上しない）
  const handovers: YellowHandover[] = [];
  for (const train of trains) {
    if (train.kind !== "local" || train.yellowPassengers <= 0 || !moved.has(train.id) || train.placement.where !== "block") continue;
    const block = board.nodes[train.placement.blockId];
    if (!block || !isBlock(block) || block.location !== "border") continue;
    const handover: YellowHandover = { turn, trainId: train.id, receiver: block.company, passengers: train.yellowPassengers };
    handovers.push(handover);
    const request = createHandoverDrawRequest(handover);
    if (request) drawRequests.push(request);
    // 輸送完了人数は、受取側の駅に置けなかった場合（定員超過）も維持する
    state.score.yellowTransported += handover.passengers;
    train.yellowPassengers = 0;
    say("spawn", `${train.id}：黄色の乗客${handover.passengers}名を${handover.receiver}社へ受け渡し`);
  }

  // ---- ④ 乗客発生（山札） ----
  const spawns: PassengerSpawnResult[] = [];
  const normalRequests: DrawRequest[] = COMPANY_IDS.map((company) => ({
    company,
    deck: "normal",
    cards: normalDrawsPerTurn,
    reason: "turn",
  }));
  for (const request of [...normalRequests, ...drawRequests]) {
    const deck = state.decks[request.company][request.deck];
    for (let i = 0; i < request.cards; i++) {
      if (deck.drawPile.length === 0) {
        // 山札が空になったら、捨て札をシャッフルして作り直す（07 2.1章）
        const reshuffled = shuffle(deck.discardPile, state.rngState);
        deck.drawPile = reshuffled.items;
        deck.discardPile = [];
        state.rngState = reshuffled.state;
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
      say("spawn", `${station.name}に${colorName}の乗客が${added}名発生${overflowed > 0 ? `（${overflowed}名あふれ・定員超過）` : ""}`);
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
    // 最終減点 = 未到着の精算後の累積減点 − 黄色の輸送完了人数（下限0）。会社別の内訳はそのまま残す
    state.score.teamTotal = getFinalTeamPenalty(state.score.byCompany, state.score.yellowTransported);
    state.turnState.timer = { phase: "finished", startedAt: now, endsAt: null, durationSec: null };
    state.status = "finished";
    state.endedAt = now;
    say("spawn", `${state.turnState.totalTurns}ターンが終了しました。`);
  } else {
    state.turnState.turn = turn + 1;
    state.turnState.timer = { phase: "ready", startedAt: now, endsAt: null, durationSec: null };
    // 次のターンに発車する特殊列車を盤面に出し、運行画面の次回予定を更新する（docs/17 4章）
    for (const text of departSpecialTrains(state)) say("spawn", text);
    if (state.specialSchedule) state.countdowns = computeSpawnCountdowns(state.specialSchedule, state.turnState.turn);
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

  return { state, log, messages, stages: { afterMove, afterCollect } };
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
