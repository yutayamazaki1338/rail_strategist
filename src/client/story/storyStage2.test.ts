/** 登録したステージ2を、実際の台本・練習盤面とターン解決で通す（docs/24 5章・4.5節）。 */

import { describe, expect, it } from "vitest";
import type { GameState } from "../../shared/types/game";
import { getTrainBlock } from "../../shared/types/train";
import { planSoloFrames } from "../components/resolutionFx";
import { getBlockMoves, resolvePracticeTurn } from "./practiceTurn";
import { passCheckpoint, type Checkpoints } from "./storyCheckpoint";
import { checkpointIdOf, nextLine, notifyStory, startStory, type StoryProgress } from "./storyProgress";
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
  /** ターンごとの個別演出（通常モードと同じ計画）。 */
  const frames: ReturnType<typeof planSoloFrames>[] = [];

  /** 盤面の用意とチェックポイントの保存・復帰を済ませる。 */
  const sync = () => {
    for (;;) {
      if (progress.board && progress.board.generation !== generation) {
        generation = progress.board.generation;
        board = structuredClone(loaded.boards[progress.board.boardId]!);
      }
      const passed = passCheckpoint(saved, progress, board);
      if (!passed) return;
      if (passed.restored) {
        restored.push(checkpointIdOf(progress)!);
        board = passed.restored;
        generation = passed.progress.board!.generation;
      }
      ({ saved, progress } = passed);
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
    frames,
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
      const result = resolvePracticeTurn(before, loaded.events[BOARD]!);
      const { state, log } = result;
      // 演出の計画は、解決前の状態と解決結果を書き換えない
      const untouched = structuredClone({ before, result });
      const base = { collected: new Set<string>(), blockedTrains: new Set<string>(), blockedFacilities: new Set<string>(), overflow: new Set<string>(), beforeSpawn: {} };
      frames.push(planSoloFrames(base, result, before, "A"));
      expect({ before, result }).toEqual(untouched);
      board = state;
      const moves = getBlockMoves(before, state);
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

  it("通常モードと同じ段階の順で演出し、列車の出現は乗客の発生に数えない", () => {
    const play = createPlay().read().turn();
    expect(play.board.trains["train-c"]).toBeDefined();
    play.order("train-b", "stop").turn().read();
    for (const turn of play.frames) {
      expect(turn.map((f) => f.fx.step)).toEqual(["move", "collect", "penalty", "spawn"]);
      expect(turn.filter((f) => f.fx.focus)).toEqual([]);
    }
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
