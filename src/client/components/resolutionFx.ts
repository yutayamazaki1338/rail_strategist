/**
 * BoardCanvas.tsx と各レイヤーで共有する、解決演出の表示状態。
 */

import type { NodeId, StationId, TrainId } from "../../shared/types/board";
import type { PassengerCounts } from "../../shared/types/passenger";
import type { ResolutionStep } from "../mocks/resolveSampleTurn";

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

export const AFTER_PENALTY: ReadonlySet<ResolutionFx["step"]> = new Set(["penalty", "spawn", "done"]);
export const AFTER_SPAWN: ReadonlySet<ResolutionFx["step"]> = new Set(["spawn", "done"]);
