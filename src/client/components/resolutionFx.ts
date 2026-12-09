/**
 * BoardCanvas.tsx と各レイヤーで共有する、解決演出の表示状態・解決ステップの表示名・ターンのログ。
 */

import type { NodeId, StationId, TrainId } from "../../shared/types/board";
import type { PassengerCounts } from "../../shared/types/passenger";
import type { ResolutionStep, SampleMessage } from "../../shared/engine/resolveSampleTurn";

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
