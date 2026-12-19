/**
 * 練習盤面の1ターン解決（docs/24 3.2章）。ゲーム本体の解決の後に、練習盤面の出現イベントだけを適用する。
 * 出現した列車は、そのターンには移動も回収もしない。通常のゲーム・協力プレイでは使わない。
 */

import { getNodeDisplayName, getTrainOnBlock, resolveSampleTurn, type SampleTurnResolution } from "../../shared/engine/resolveSampleTurn";
import type { GameState } from "../../shared/types/game";
import { getTrainBlock } from "../../shared/types/train";
import type { PracticeSpawnEvent } from "./practiceBoard";

/** 解決の前後で、各列車がいたマス。台本の到達条件の判定に使う。 */
export function getBlockMoves(before: GameState, after: GameState): Record<string, { from: string | null; to: string | null }> {
  const blockOf = (state: GameState, id: string) => {
    const train = state.trains[id];
    return train ? (getTrainBlock(state.board, train)?.id ?? null) : null;
  };
  return Object.fromEntries(Object.keys(before.trains).map((id) => [id, { from: blockOf(before, id), to: blockOf(after, id) }]));
}

/** 出現先がふさがっている場合は、ターンを確定せずに例外を投げる。 */
export function resolvePracticeTurn(prev: GameState, events: readonly PracticeSpawnEvent[]): SampleTurnResolution {
  const result = resolveSampleTurn(prev);
  const { state, messages, log } = result;
  for (const { afterTurns, train } of events) {
    // すでにいる列車は適用済み（列車IDは初期配置・他のイベントと重複しない）
    if (afterTurns !== log.turn || state.trains[train.id] || train.placement.where !== "block") continue;
    const { blockId } = train.placement;
    const name = getNodeDisplayName(state.board, blockId);
    const occupant = getTrainOnBlock(state, blockId);
    if (occupant) throw new Error(`${train.id}を出現させる${name}に、${occupant.id}がいます。`);
    state.trains[train.id] = structuredClone(train);
    messages.push({ step: "spawn", text: `${train.id}が${name}に出現しました。` });
  }
  return result;
}
