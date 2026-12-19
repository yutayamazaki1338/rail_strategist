/** 名前付きチェックポイントの解析・参照検証・保存と復帰を、独立したテスト台本で確認する（docs/20 4.3節）。 */

import { describe, expect, it } from "vitest";
import type { GameState } from "../../shared/types/game";
import { restoreCheckpoint, saveCheckpoint, type Checkpoints } from "./storyCheckpoint";
import {
  checkpointIdOf,
  continueStory,
  nextLine,
  notifyStory,
  restoreStory,
  retryOperation,
  startStory,
  type StoryProgress,
} from "./storyProgress";
import { parseStoryScript } from "./storyScript";
import { STORY_STAGES, loadStoryStage } from "./storyStages";

const SAVE = (id: string) => `@チェックポイント ID=${id} 名前=試行 その１。`;
const BACK = (id: string) => `@チェックポイントへ戻る ID=${id}`;
const COLLECT = "@盤面操作 乗客回収 駅=st 人数=1";
const STOP = "@盤面操作 停止指示 列車=t";
const GO = "@盤面操作 進行指示 列車=t";

/** 成功は停止指示、失敗は回収して cp-01 に戻る分岐。 */
const branch = (success: string, fail: string, id: string) => ["@IF", success, "@THEN", "ナレ「成功」", "@ELSEIF", fail, "@THEN", "@BGM停止", "ナレ「失敗」", BACK(id), "@ENDIF"];

const SCRIPT = [
  "@BGM再生 曲=a ループ=あり",
  "@盤面表示 盤面=b",
  "@登場 左 駅長",
  SAVE("cp-01"),
  "ナレ「説明1」",
  ...branch(STOP, GO, "cp-01"),
  "@退場 駅長",
  SAVE("cp-02"),
  "ナレ「説明2」",
  ...branch(STOP, GO, "cp-02"),
  "ナレ「終わり」",
];

const board = (turn: number) => ({ turnState: { turn } }) as GameState;

function start(lines: string[]): StoryProgress {
  const { commands, errors } = parseStoryScript(lines.join("\n"), "s.txt");
  expect(errors).toEqual([]);
  return startStory(commands);
}

let key = 0;
const order = (progress: StoryProgress, motion: "go" | "stop") =>
  notifyStory(progress, { kind: "orderAccepted", key: `o${++key}`, generation: progress.board!.generation, trainId: "t", motion });

/** 操作か終端まで台詞を読み進める。 */
function read(progress: StoryProgress): StoryProgress {
  while (progress.mode === "dialogue") progress = nextLine(progress);
  return progress;
}

/** 保存して次へ進む。 */
function save(saved: Checkpoints, progress: StoryProgress, turn: number) {
  expect(progress.mode).toBe("checkpoint");
  return { saved: saveCheckpoint(saved, progress, board(turn)), progress: continueStory(progress) };
}

function restore(saved: Checkpoints, progress: StoryProgress) {
  expect(progress.mode).toBe("restore");
  const found = restoreCheckpoint(saved, checkpointIdOf(progress)!);
  return { ...found, progress: restoreStory(progress, found.checkpoint.progress) };
}

describe("チェックポイントの解析", () => {
  it("ID・表示名・行番号を保持する", () => {
    const { commands, errors } = parseStoryScript(SAVE("cp-01"), "s.txt");
    expect(errors).toEqual([]);
    expect(commands).toEqual([{ type: "checkpoint", id: "cp-01", name: "試行 その１。", line: 1 }]);
  });

  it.each([
    ["名前がない", ["@チェックポイント ID=cp-01"]],
    ["IDがない", ["@チェックポイント 名前=a"]],
    ["復帰の引数が余る", [...branch(STOP, GO, "cp-01 名前=a")]],
    ["復帰が直下にある", [BACK("cp-01")]],
    ["保存が条件部にある", ["@IF", SAVE("cp-01"), STOP, "@THEN", "@ELSEIF", GO, "@THEN", "@ENDIF"]],
    ["保存が実行部にある", ["@IF", STOP, "@THEN", SAVE("cp-01"), "@ELSEIF", GO, "@THEN", "@ENDIF"]],
    ["保存が条件グループにある", ["@盤面操作開始 条件=AND", SAVE("cp-01"), STOP, GO, "@盤面操作終了"]],
    ["復帰の後に命令がある", ["@IF", STOP, "@THEN", BACK("cp-01"), "ナレ「a」", "@ELSEIF", GO, "@THEN", "@ENDIF"]],
  ])("%s台本を受け付けない", (_name, lines) => {
    expect(parseStoryScript(lines.join("\n"), "s.txt").errors.length).toBeGreaterThan(0);
  });

  it("重複・未知・前方参照のIDと、盤面表示前の保存を読み込み時に報告する", () => {
    const { errors } = loadStoryStage({
      ...STORY_STAGES[0],
      scriptSource: [
        SAVE("early"),
        "@盤面表示 盤面=practice-mxsih5gk",
        SAVE("cp-01"),
        SAVE("cp-01"),
        ...branch("@盤面操作 停止指示 列車=train-a", "@盤面操作 進行指示 列車=train-a", "later"),
        SAVE("later"),
      ].join("\n"),
    });
    expect(errors.map((e) => e.line)).toEqual([1, 4, 14]);
  });
});

describe("保存と復帰", () => {
  it("保存の直後の行へ戻り、演出を戻して盤面とBGMを新しい世代にする", () => {
    let { saved, progress } = save([], start(SCRIPT), 1);
    expect(progress.line?.text).toBe("説明1");
    const first = progress;
    progress = order(read(progress), "go");
    expect(progress.line?.text).toBe("失敗");
    expect(progress.bgm).toBeNull();
    const failed = nextLine(progress);

    ({ saved, progress } = restore(saved, failed));
    expect(progress.line?.text).toBe("説明1");
    expect(progress.cursor).toBe(first.cursor);
    expect(progress.stage.left).toBe("駅長");
    expect(progress.bgm).toMatchObject({ track: "a", loop: true });
    expect(progress.bgm!.session).toBeGreaterThan(first.bgm!.session);
    expect(progress.board!.generation).toBeGreaterThan(first.board!.generation);
    expect(progress.choice).toBeNull();

    // 古い世代の通知は受け付けず、条件は未達成から監視する
    progress = read(progress);
    expect(progress.choice!.candidates.every((c) => c.items.every((i) => !i.done))).toBe(true);
    const stale = notifyStory(progress, { kind: "orderAccepted", key: "stale", generation: first.board!.generation, trainId: "t", motion: "stop" });
    expect(stale).toBe(progress);

    // 繰り返し復帰できる
    ({ saved, progress } = restore(saved, read(order(progress, "go"))));
    expect(progress.line?.text).toBe("説明1");
    expect(order(read(progress), "stop").line?.text).toBe("成功");
  });

  it("複数のIDを使い分け、戻り先より後の保存を破棄する", () => {
    let { saved, progress } = save([], start(SCRIPT), 1);
    progress = nextLine(order(read(progress), "stop"));
    ({ saved, progress } = save(saved, progress, 3));
    expect(saved.map((c) => [c.id, c.board.turnState.turn])).toEqual([["cp-01", 1], ["cp-02", 3]]);

    const second = restore(saved, read(order(read(progress), "go")));
    expect(second.checkpoint.board.turnState.turn).toBe(3);
    expect(second.progress.line?.text).toBe("説明2");
    expect(second.progress.stage.left).toBeNull();

    expect(restoreCheckpoint(saved, "cp-01").saved.map((c) => c.id)).toEqual(["cp-01"]);
  });

  it("保存内容は後の書き換えに影響されず、未保存のIDはエラーにする", () => {
    const progress = start(SCRIPT);
    const state = board(1);
    const saved = saveCheckpoint([], progress, state);
    state.turnState.turn = 9;
    restoreCheckpoint(saved, "cp-01").checkpoint.board.turnState.turn = 8;
    expect(restoreCheckpoint(saved, "cp-01").checkpoint.board.turnState.turn).toBe(1);
    expect(() => restoreCheckpoint(saved, "cp-02")).toThrow("cp-02");
  });

  it("従来の再試行は選択を待ち、復帰の命令とは区別する", () => {
    let progress = start(["@盤面表示 盤面=b", "@IF", STOP, "@THEN", "@ELSEIF", GO, "@THEN", "@操作区間再試行", "@ENDIF"]);
    progress = order(progress, "go");
    expect(progress.mode).toBe("retry");
    expect(retryOperation(progress).mode).toBe("operation");
  });
});
