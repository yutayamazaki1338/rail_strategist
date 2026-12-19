/**
 * 名前付きチェックポイントの保存と取り出し（docs/20 4.3節）。台本の進行と、同じ時点の確定済み盤面を一組で持つ。
 * 保存したものはステージのプレイ中だけ使う（永続化しない）。
 */

import type { GameState } from "../../shared/types/game";
import { checkpointIdOf, continueStory, restoreStory, type StoryProgress } from "./storyProgress";

export interface Checkpoint {
  id: string;
  /** 保存の境界で止まった進行（mode が checkpoint）。 */
  progress: StoryProgress;
  board: GameState;
}

/** 保存した順に並ぶ。同じIDは1つだけ。 */
export type Checkpoints = readonly Checkpoint[];

/** 進行が止まっているチェックポイントを保存する。同じIDは、今の状態で更新する。 */
export function saveCheckpoint(saved: Checkpoints, progress: StoryProgress, board: GameState): Checkpoints {
  const id = checkpointIdOf(progress);
  if (progress.mode !== "checkpoint" || id === null) return saved;
  // 進行は書き換えずに作り直す値なのでそのまま持ち、盤面だけを複製する
  return [...saved.filter((c) => c.id !== id), { id, progress, board: structuredClone(board) }];
}

/**
 * 指定のIDの保存状態を取り出す。戻り先より後に保存したものは破棄する。
 * 戻り値の盤面は保存内容の複製なので、書き換えても繰り返し復帰できる。
 */
export function restoreCheckpoint(saved: Checkpoints, id: string): { checkpoint: Checkpoint; saved: Checkpoints } {
  const at = saved.findIndex((c) => c.id === id);
  if (at < 0) throw new Error(`保存していないチェックポイントです：${id}`);
  const found = saved[at]!;
  return { checkpoint: { ...found, board: structuredClone(found.board) }, saved: saved.slice(0, at + 1) };
}

/**
 * 保存・復帰の境界を通過する。board は表示中の盤面の確定状態。
 * restored は復帰で作り直す盤面。境界でないか、保存する盤面がまだなければ null。
 */
export function passCheckpoint(
  saved: Checkpoints,
  progress: StoryProgress,
  board: GameState | null,
): { saved: Checkpoints; progress: StoryProgress; restored: GameState | null } | null {
  if (progress.mode === "checkpoint" && board) {
    return { saved: saveCheckpoint(saved, progress, board), progress: continueStory(progress), restored: null };
  }
  if (progress.mode !== "restore") return null;
  const found = restoreCheckpoint(saved, checkpointIdOf(progress)!);
  return { saved: found.saved, progress: restoreStory(progress, found.checkpoint.progress), restored: found.checkpoint.board };
}
