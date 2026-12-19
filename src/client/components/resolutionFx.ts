/**
 * BoardCanvas.tsx と各レイヤーで共有する、解決演出の表示状態・解決ステップの表示名・ターンのログ。
 */

import type { NodeId, StationId, TrainId } from "../../shared/types/board";
import { isBlock, isFacility } from "../../shared/types/board";
import type {
  PassengerCollection,
  PassengerColor,
  PassengerCounts,
  YellowHandover,
} from "../../shared/types/passenger";
import type { Board } from "../../shared/types/board";
import type { CompanyId, GameState, PenaltyEvent, PenaltyKind } from "../../shared/types/game";
import type { Train } from "../../shared/types/train";
import type { ResolutionStep, SampleMessage } from "../../shared/engine/resolveSampleTurn";
import { getNodeDisplayName, getTrainNodeId } from "../../shared/engine/resolveSampleTurn";
import { DEFAULT_NORMAL_DRAWS_PER_TURN } from "../../shared/types/passenger";
import type { ClientTurnResolution, TurnResolvedMessage } from "../../shared/messages/protocol";
import type { ClientGameView } from "../../shared/types/game";
import type { BoardLayout } from "./boardLayout";
import { LAYOUT, computeBoardLayout } from "./boardLayout";
import type { PassengerForecast } from "./passengerForecast";
import { confirmedSpawns, forecastSpawns } from "./passengerForecast";

/** 直前に解決したターンの結果（ログに表示する）。 */
export interface TurnLog {
  turn: number;
  messages: SampleMessage[];
}

/** 解決演出で強調する対象。 */
export interface ResolutionFx {
  step: ResolutionStep | "done";
  collected: Set<StationId>;
  blockedTrains: Set<TrainId>;
  blockedFacilities: Set<NodeId>;
  overflow: Set<StationId>;
  /** 発生ステップ前（回収後）の待機乗客。新しく入った客を見分けるために使う。 */
  beforeSpawn: Record<StationId, PassengerCounts>;
  /** 今、個別に演出している1件（個別演出でない段階は null・省略）。 */
  focus?: FxFocus | null;
  /** この段階で表示する発生人数。 */
  forecast?: PassengerForecast;
  /** 発生の演出中に、確定状態の代わりに表示する待機乗客（自社の駅だけ）。 */
  waiting?: Record<StationId, PassengerCounts>;
}

/** 個別演出の対象1件。x・y は盤面の描画座標。 */
export interface FxFocus {
  /** ターン内で一意。 */
  key: string;
  kind: "penalty" | "spawn";
  x: number;
  y: number;
  label: string;
  stationId?: StationId;
  trainId?: TrainId;
  nodeId?: NodeId;
  /** 発生した乗客の色（kind が spawn のとき）。 */
  color?: PassengerColor;
}

/** 解決ステップの表示名（ステップ帯とログで使う）。 */
export const STEP_LABEL: Record<ResolutionStep, string> = {
  move: "列車移動",
  collect: "乗客回収",
  penalty: "運行の減点",
  spawn: "乗客・特殊列車の発生",
};

export const AFTER_PENALTY: ReadonlySet<ResolutionFx["step"]> = new Set(["penalty", "spawn", "done"]);
export const AFTER_SPAWN: ReadonlySet<ResolutionFx["step"]> = new Set(["spawn", "done"]);

// ---------------------------------------------------------------------------
// 協力プレイ：サーバーから受信した公開イベントによる演出（docs/15 6章）
// ---------------------------------------------------------------------------

/** 「操作終了」の暗転・1ステップ・終了後の余韻の時間（ms）。ソロ用 useBoardTurn.ts の値と同じにする。 */
export const RESOLUTION_CLOSING_MS = 800;
export const RESOLUTION_STEP_MS = 1000;
export const RESOLUTION_DONE_EXTRA_MS = 300;

/** 演出の手順ごとに盤面へ表示する状態（移動 → 回収後 → 発生後＝確定状態）。 */
export function getClientStageView(resolution: ClientTurnResolution, step: ResolutionFx["step"]): ClientGameView {
  switch (step) {
    case "move":
      return resolution.stages.afterMove;
    case "collect":
    case "penalty":
      return resolution.stages.afterCollect;
    case "spawn":
    case "done":
      return resolution.state;
  }
}

const COLOR_NAME: Record<PassengerColor, string> = { green: "緑", blue: "青", yellow: "黄" };

/** 協力プレイの解決演出の入力から作る、強調表示の情報と表示ログ。 */
export interface ClientResolutionFx {
  base: Omit<ResolutionFx, "step">;
  messages: SampleMessage[];
}

/** 解決前の確定状態から、自社の列車の移動を文にする（公開情報の範囲だけ）。 */
function describeMoves(before: ClientGameView, resolution: ClientTurnResolution): SampleMessage[] {
  const after = resolution.stages.afterMove;
  const messages: SampleMessage[] = [];
  for (const train of Object.values(before.trains)) {
    const was = getTrainNodeId(train);
    const now = after.trains[train.id];
    if (!was) continue;
    if (now) {
      const to = getTrainNodeId(now);
      if (to && to !== was) {
        messages.push({ step: "move", text: `${train.id}：${getNodeDisplayName(before.board, was)} → ${getNodeDisplayName(after.board, to)}` });
      }
      continue;
    }
    // 自社の表示から消えた列車：相手管轄の直通境界へ進んだか、盤面から外れた（到着）
    const crossed =
      train.kind !== "royal" &&
      Object.values(before.board.edges).some((edge) => {
        const target = before.board.nodes[edge.to];
        return edge.from === was && !!target && isBlock(target) && target.location === "border" && target.company !== before.viewer;
      });
    messages.push({
      step: "move",
      text: crossed ? `${train.id}：相手会社の路線へ直通しました。` : `${train.id}：運行を終え、盤面から外れました。`,
    });
  }
  return messages;
}

/**
 * 受信した解決結果（自社に公開された範囲）から、4段階の演出の強調情報と表示ログを作る。
 * before は解決前の確定状態（同じターンのもの）。ないとき・ターンが違うときは、移動の文のうち比較が必要なものを省く。
 * 相手会社の非公開情報は使わず、入力は変更しない。
 */
export function buildClientResolutionFx(
  resolution: ClientTurnResolution,
  before: ClientGameView | null,
): ClientResolutionFx {
  const { events, stages, state } = resolution;
  const messages: SampleMessage[] = [];
  const say = (step: ResolutionStep, text: string): void => {
    messages.push({ step, text });
  };

  const blockedTrains = new Set<TrainId>();
  const blockedFacilities = new Set<NodeId>();
  const board = stages.afterMove.board;

  // 移動
  if (before && before.turnState.turn === resolution.turn) {
    for (const m of describeMoves(before, resolution)) messages.push(m);
  }
  for (const trainId of events.trainsReceived) say("move", `${trainId}：相手会社から列車を受け取りました。`);

  // 乗客回収
  for (const c of events.collections) {
    const name = stages.afterCollect.board.stations[c.stationId]?.name ?? c.stationId;
    say("collect", `${c.trainId}：${name}で回収（緑${c.collected.green}・青${c.collected.blue}・黄${c.collected.yellow}）`);
  }

  // 運行の減点（定員超過は発生の文に含める）
  for (const e of events.penaltyEvents) {
    if (e.kind === "blockedAhead" || e.kind === "royalTrainStopped") {
      const node = e.nodeId ? board.nodes[e.nodeId] : undefined;
      if (node && isFacility(node)) {
        blockedFacilities.add(node.id);
        say("penalty", `${node.name}：出庫先がふさがり、${e.trainId ?? "列車"}を出庫できませんでした（閉塞・予約解除）。`);
      } else if (e.trainId) {
        blockedTrains.add(e.trainId);
        say(
          "penalty",
          e.kind === "royalTrainStopped"
            ? `${e.trainId}：王宮列車が停止しました（減点）。`
            : `${e.trainId}：移動先がふさがっていて進めませんでした（閉塞）。`,
        );
      }
    } else if (e.kind === "freightNotArrived") {
      say("penalty", `${e.trainId ?? "貨物列車"}：目的地に未到着です（減点）。`);
    } else if (e.kind === "yellowNotDelivered") {
      say("penalty", `${e.trainId ?? "列車"}：黄色の乗客${e.count}名が未配送です（減点）。`);
    }
  }

  // 乗客・特殊列車の発生と、黄色の乗客の受け取り
  for (const h of events.handoversReceived) say("spawn", `${h.trainId}：黄色の乗客${h.passengers}名を相手会社から受け取り`);
  for (const s of events.spawns) {
    const name = state.board.stations[s.stationId]?.name ?? s.stationId;
    const over = s.overflowed > 0 ? `（${s.overflowed}名あふれ・定員超過）` : "";
    say("spawn", `${name}に${COLOR_NAME[s.color]}の乗客が${s.added}名発生${over}`);
  }
  if (state.status === "finished") say("spawn", `${state.turnState.totalTurns}ターンが終了しました。`);

  return {
    base: {
      collected: new Set(events.collections.map((c) => c.stationId)),
      blockedTrains,
      blockedFacilities,
      overflow: new Set(events.spawns.filter((s) => s.overflowed > 0).map((s) => s.stationId)),
      beforeSpawn: Object.fromEntries(Object.values(stages.afterCollect.board.stations).map((s) => [s.id, { ...s.waiting }])),
    },
    messages,
  };
}

// ---------------------------------------------------------------------------
// 個別演出の時系列（docs/22 4章）。解決結果を表示する順番を作るだけで、結果は変えない。
// ---------------------------------------------------------------------------

export const PENALTY_FX_MS = 3000;
export const SPAWN_FX_MS = 2000;

const PENALTY_LABEL: Record<PenaltyKind, string> = {
  overCapacity: "定員超過",
  blockedAhead: "閉塞",
  royalTrainStopped: "王宮列車停止",
  freightNotArrived: "貨物列車未到着",
  yellowNotDelivered: "黄色の乗客未配送",
};

/** 演出の1コマ。duration の間、fx を表示する。 */
export interface FxFrame {
  fx: ResolutionFx;
  duration: number;
  /** このコマで減点音を鳴らす対象（自社の減点）。 */
  penalties: PenaltyEvent[];
}

interface FrameSource {
  company: CompanyId;
  board: Board;
  beforeBoard: Board;
  beforeTrains: Record<TrainId, Train>;
  afterMoveTrains: Record<TrainId, Train>;
  afterCollectBoard: Board;
  penaltyEvents: PenaltyEvent[];
  collections: PassengerCollection[];
  handovers: YellowHandover[];
  spawns: { stationId: StationId; color: PassengerColor; added: number; overflowed: number }[];
  normalDraws: number;
}

/** 減点の発生箇所。場所を特定できないものは null（結果のログだけに出す）。 */
function locatePenalty(source: FrameSource, layout: BoardLayout, e: PenaltyEvent): { x: number; y: number } | null {
  const train = e.trainId ? (source.afterMoveTrains[e.trainId] ?? source.beforeTrains[e.trainId]) : undefined;
  const nodeId = e.nodeId ?? (train ? getTrainNodeId(train) : null);
  const node = nodeId ? layout.nodes[nodeId] : undefined;
  if (node) return { x: node.cx, y: node.cy };
  const station = e.stationId ? layout.stations[e.stationId] : undefined;
  return station ? { x: station.cx, y: LAYOUT.slotsY } : null;
}

function penaltyFocus(e: PenaltyEvent, at: { x: number; y: number }, key: string): FxFocus {
  const label = `${PENALTY_LABEL[e.kind]} 減点${e.points}`;
  return { key, kind: "penalty", ...at, label, stationId: e.stationId, trainId: e.trainId, nodeId: e.nodeId };
}

function planFrames(base: Omit<ResolutionFx, "step">, source: FrameSource): FxFrame[] {
  const { company, board } = source;
  const layout = computeBoardLayout(board);
  const confirmed = confirmedSpawns(board, company, source.collections, source.handovers, source.normalDraws);
  const before = forecastSpawns(
    { board: source.beforeBoard, trains: source.beforeTrains },
    company,
    source.normalDraws,
  );
  const frames: FxFrame[] = [];
  const push = (fx: Pick<ResolutionFx, "step" | "focus" | "forecast" | "waiting">, duration: number, penalties: PenaltyEvent[] = []) =>
    frames.push({ fx: { ...base, forecast: confirmed, ...fx }, duration, penalties });

  push({ step: "move", forecast: { ...before, yellow: confirmed.yellow } }, RESOLUTION_STEP_MS);
  push({ step: "collect" }, RESOLUTION_STEP_MS);

  // 第3段階：定員超過を除く減点を、左から右へ（同じ位置は解決結果の順）
  const own = source.penaltyEvents.filter((e) => e.company === company);
  const moving = own.filter((e) => e.kind !== "overCapacity");
  const located = moving
    .flatMap((e) => {
      const at = locatePenalty(source, layout, e);
      return at ? [{ e, at }] : [];
    })
    .sort((a, b) => a.at.x - b.at.x);
  if (located.length === 0) push({ step: "penalty" }, RESOLUTION_STEP_MS, moving);
  located.forEach(({ e, at }, i) => push({ step: "penalty", focus: penaltyFocus(e, at, `penalty:${i}`) }, PENALTY_FX_MS, [e]));

  // 第4段階：自社の駅の発生を、左の駅から1人ずつ。あふれは、その発生に続けて減点として見せる
  const cards = source.spawns
    .flatMap((s) => {
      const station = source.afterCollectBoard.stations[s.stationId];
      const at = layout.stations[s.stationId];
      return station?.company === company && at ? [{ ...s, name: station.name, x: at.cx }] : [];
    })
    .sort((a, b) => a.x - b.x);
  const waiting: Record<StationId, PassengerCounts> = {};
  for (const c of cards) waiting[c.stationId] ??= { ...source.afterCollectBoard.stations[c.stationId]!.waiting };
  const snapshot = () => structuredClone(waiting);
  const overflows = own.filter((e) => e.kind === "overCapacity");

  cards.forEach((card, i) => {
    for (let n = 0; n < card.added; n++) {
      waiting[card.stationId]![card.color] += 1;
      const focus: FxFocus = {
        key: `spawn:${i}:${n}`,
        kind: "spawn",
        x: card.x,
        y: LAYOUT.slotsY,
        label: `${card.name} ${COLOR_NAME[card.color]}の乗客 +1`,
        stationId: card.stationId,
        color: card.color,
      };
      push({ step: "spawn", focus, waiting: snapshot() }, SPAWN_FX_MS);
    }
    if (card.overflowed > 0) {
      const index = overflows.findIndex((e) => e.stationId === card.stationId);
      if (index < 0) return;
      const [e] = overflows.splice(index, 1) as [PenaltyEvent];
      const focus = penaltyFocus(e, { x: card.x, y: LAYOUT.slotsY }, `overflow:${i}`);
      push({ step: "spawn", focus, waiting: snapshot() }, PENALTY_FX_MS, [e]);
    }
  });
  if (frames.at(-1)!.fx.step !== "spawn") push({ step: "spawn" }, RESOLUTION_STEP_MS);
  frames.at(-1)!.duration += RESOLUTION_DONE_EXTRA_MS;
  return frames;
}

/** ソロ・Bot相手の解決結果（両社分）から、自社の個別演出の時系列を作る。before は解決前の状態。 */
export function planSoloFrames(
  base: Omit<ResolutionFx, "step">,
  result: TurnResolvedMessage,
  before: GameState,
  company: CompanyId,
): FxFrame[] {
  return planFrames(base, {
    company,
    board: before.board,
    beforeBoard: before.board,
    beforeTrains: before.trains,
    afterMoveTrains: result.stages.afterMove.trains,
    afterCollectBoard: result.stages.afterCollect.board,
    penaltyEvents: result.log.penaltyEvents,
    collections: result.log.collections,
    handovers: result.log.handovers,
    spawns: result.log.spawns.map((s) => ({
      stationId: s.card.stationId,
      color: s.card.color,
      added: s.added,
      overflowed: s.overflowed,
    })),
    normalDraws: before.normalDrawsPerTurn ?? DEFAULT_NORMAL_DRAWS_PER_TURN,
  });
}

/**
 * 協力プレイの公開された解決結果から、自社の個別演出の時系列を作る。
 * before は解決前の確定状態に、解決に使われた操作が反映されたもの。ないときは移動後の状態で代える。
 */
export function planClientFrames(
  base: Omit<ResolutionFx, "step">,
  resolution: ClientTurnResolution,
  before: ClientGameView | null,
): FxFrame[] {
  const { stages, events, viewer } = resolution;
  const previous = before && before.turnState.turn === resolution.turn ? before : stages.afterMove;
  return planFrames(base, {
    company: viewer,
    board: stages.afterMove.board,
    beforeBoard: previous.board,
    beforeTrains: previous.trains,
    afterMoveTrains: stages.afterMove.trains,
    afterCollectBoard: stages.afterCollect.board,
    penaltyEvents: events.penaltyEvents,
    collections: events.collections,
    handovers: events.handoversReceived,
    spawns: events.spawns,
    normalDraws: resolution.state.normalDrawsPerTurn ?? DEFAULT_NORMAL_DRAWS_PER_TURN,
  });
}
