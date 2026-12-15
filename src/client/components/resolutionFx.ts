/**
 * BoardCanvas.tsx と各レイヤーで共有する、解決演出の表示状態・解決ステップの表示名・ターンのログ。
 */

import type { NodeId, StationId, TrainId } from "../../shared/types/board";
import { isBlock, isFacility } from "../../shared/types/board";
import type { PassengerColor, PassengerCounts } from "../../shared/types/passenger";
import type { ResolutionStep, SampleMessage } from "../../shared/engine/resolveSampleTurn";
import { getNodeDisplayName, getTrainNodeId } from "../../shared/engine/resolveSampleTurn";
import type { ClientTurnResolution } from "../../shared/messages/protocol";
import type { ClientGameView } from "../../shared/types/game";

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
