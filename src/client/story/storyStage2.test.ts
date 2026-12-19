/** 登録したステージ2を、実際の台本・練習盤面とターン解決で通す（docs/24 5章・4.5節）。 */

import { describe, expect, it } from "vitest";
import type { GameState } from "../../shared/types/game";
import { getTrainBlock } from "../../shared/types/train";
import { resolvePracticeTurn } from "./practiceTurn";
import { restoreCheckpoint, saveCheckpoint, type Checkpoints } from "./storyCheckpoint";
import { continueStory, nextLine, notifyStory, restoreStory, startStory, type StoryProgress } from "./storyProgress";
import { STORY_STAGES, loadStoryStage } from "./storyStages";

const loaded = loadStoryStage(STORY_STAGES[1]);
const BOARD = "practice-mxt56rv8";

type Motion = "go" | "stop";

const blockOf = (state: GameState, id: string) => {
  const train = state.trains[id];
  return train ? (getTrainBlock(state.board, train)?.id ?? null) : null;
};
const waiting = (state: GameState) => state.board.stations["central-station"]!.waiting;

/** 画面と同じ順で、台詞・指示・ターン解決・チェックポイントを扱う。 */
function createPlay() {
  let progress: StoryProgress = startStory(loaded.commands);
  let board: GameState | null = null;
  let generation: number | undefined;
  let saved: Checkpoints = [];
  let key = 0;
  const lines: string[] = [];
  const restored: string[] = [];

  /** 盤面の用意とチェックポイントの保存・復帰を済ませる。 */
  const sync = () => {
    for (;;) {
      if (progress.board && progress.board.generation !== generation) {
        generation = progress.board.generation;
        board = structuredClone(loaded.boards[progress.board.boardId]!);
      }
      if (progress.mode === "checkpoint") {
        saved = saveCheckpoint(saved, progress, board!);
        progress = continueStory(progress);
      } else if (progress.mode === "restore") {
        const found = restoreCheckpoint(saved, progress.checkpointId!);
        restored.push(found.checkpoint.id);
        saved = found.saved;
        progress = restoreStory(progress, found.checkpoint.progress);
        generation = progress.board!.generation;
        board = found.checkpoint.board;
      } else return;
    }
  };

  const play = {
    get progress() {
      return progress;
    },
    get board() {
      return board!;
    },
    lines,
    restored,
    /** 操作区間かクリアまで台詞を読む。 */
    read() {
      sync();
      while (progress.mode === "dialogue") {
        lines.push(progress.line!.text);
        progress = nextLine(progress);
        sync();
      }
      return play;
    },
    order(trainId: string, motion: Motion) {
      board!.trains[trainId]!.control = { motion, selectedEdgeId: null };
      progress = notifyStory(progress, { kind: "orderAccepted", key: `o${++key}`, generation, trainId, motion });
      sync();
      return play;
    },
    turn() {
      const before = board!;
      const { state, log } = resolvePracticeTurn(before, loaded.events[BOARD]!);
      board = state;
      const moves = Object.fromEntries(Object.keys(before.trains).map((id) => [id, { from: blockOf(before, id), to: blockOf(state, id) }]));
      progress = notifyStory(progress, { kind: "turnResolved", key: `t${++key}`, generation, moves, collections: log.collections });
      sync();
      return play;
    },
  };
  return play;
}

/** 第1試行を成功させて、第2試行の操作区間まで進める。 */
function toSecondTrial() {
  const play = createPlay().read().turn();
  return play.order("train-b", "stop").turn().read();
}

describe("ステージ2の通し進行", () => {
  it("登録内容に誤りがなく、ステージ一覧の2番目に並ぶ", () => {
    expect(loaded.errors).toEqual([]);
    expect(STORY_STAGES.map((s) => s.title)).toEqual(["1.駅長就任！", "2.初めての客"]);
  });

  it("第1試行の回収と第2試行のAND条件でクリアする", () => {
    const play = createPlay().read();
    expect(play.progress.board?.boardId).toBe(BOARD);
    expect(play.lines.at(-1)).toContain("注視しておきましょう");
    expect(waiting(play.board)).toEqual({ green: 1, blue: 1, yellow: 0 });

    play.turn();
    expect(blockOf(play.board, "train-c")).toBe("dn-02");
    play.order("train-b", "stop").turn().read();
    expect(play.lines.join()).toContain("自動的に乗車しました");
    expect(waiting(play.board)).toEqual({ green: 0, blue: 1, yellow: 0 });

    play.order("train-b", "go");
    expect(play.progress.mode).toBe("operation");
    play.order("train-c", "stop").turn().read();
    expect(play.progress.mode).toBe("cleared");
    expect(play.lines.join()).toContain("マスターしました");
    expect(play.progress.bgm).toBeNull();
    expect(play.restored).toEqual([]);
  });

  it("第2試行は回収してから進行指示を出しても成立する", () => {
    const play = toSecondTrial().order("train-c", "stop").turn();
    expect(waiting(play.board).blue).toBe(0);
    expect(play.progress.mode).toBe("operation");
    play.order("train-b", "go").read();
    expect(play.progress.mode).toBe("cleared");
  });

  it("第1試行で通過すると cp-01 に戻り、盤面を巻き戻して再挑戦できる", () => {
    const play = createPlay().read();
    const bgm = play.progress.bgm!.track;
    play.turn().turn().read();
    expect(play.restored).toEqual(["cp-01"]);
    expect(play.lines.join()).toContain("なにやってるんですか");
    expect(play.progress.mode).toBe("operation");
    expect(play.progress.bgm?.track).toBe(bgm);
    expect(play.board.turnState.turn).toBe(1);
    expect(blockOf(play.board, "train-b")).toBe("up-04");
    expect(play.board.trains["train-c"]).toBeUndefined();
    expect(waiting(play.board)).toEqual({ green: 1, blue: 1, yellow: 0 });

    play.turn().order("train-b", "stop").turn().read();
    expect(play.lines.join()).toContain("自動的に乗車しました");
  });

  it("第2試行で通過すると cp-02 に戻り、第1試行の結果を保持して何度でも再挑戦できる", () => {
    const play = toSecondTrial();
    const saved = structuredClone(play.board);
    for (let i = 0; i < 2; i++) {
      play.turn().turn().read();
      expect(play.board).toEqual(saved);
      expect(play.progress.choice!.candidates.every((c) => c.items.every((item) => !item.done))).toBe(true);
    }
    expect(play.restored).toEqual(["cp-02", "cp-02"]);
    expect(waiting(play.board).green).toBe(0);
    play.order("train-b", "go").order("train-c", "stop").turn().read();
    expect(play.progress.mode).toBe("cleared");
  });

  // docs/24 4.5節：台本が指定していない経路。救済の分岐はないので、行き詰まることを記録する
  it("第1試行中に train-c が dn-04 を通過すると、第2試行はどの分岐も成立しない", () => {
    const play = createPlay().read().order("train-b", "stop");
    for (let i = 0; i < 4; i++) play.turn();
    expect(blockOf(play.board, "train-c")).not.toBe("dn-04");
    play.order("train-b", "go").turn().order("train-b", "stop").turn().read();
    expect(play.progress.mode).toBe("operation");

    play.order("train-b", "go");
    for (let i = 0; i < 10; i++) play.turn().read();
    expect(play.progress.mode).toBe("operation");
    expect(play.restored).toEqual([]);
  });
});
