/** 条件分岐と操作区間の再試行を、登録ステージと独立したテスト台本で確認する（docs/20 4.2節、docs/24 4.4章）。 */

import { describe, expect, it } from "vitest";
import { notifyStory, nextLine, retryOperation, startStory, type StoryEvent, type StoryProgress } from "./storyProgress";
import { parseStoryScript } from "./storyScript";
import { STORY_STAGES, loadStoryStage } from "./storyStages";

const COLLECT = "@盤面操作 乗客回収 駅=st 人数=1";
const GO = "@盤面操作 進行指示 列車=t";
const STOP = "@盤面操作 停止指示 列車=t";
const RETRY = "@操作区間再試行";

/** 成功（回収）と失敗（停止指示 → 再試行）の分岐。 */
const BASIC = [
  "@BGM再生 曲=a ループ=あり",
  "@盤面表示 盤面=b",
  "@IF",
  COLLECT,
  "@THEN",
  "ナレ「回収」",
  "@ELSEIF",
  STOP,
  "@THEN",
  "@BGM再生 曲=fail ループ=なし",
  "ナレ「失敗」",
  RETRY,
  "@ENDIF",
  "ナレ「共通」",
];

function startScript(lines: string[]): StoryProgress {
  const { commands, errors } = parseStoryScript(lines.join("\n"), "s.txt");
  expect(errors).toEqual([]);
  return startStory(commands);
}

const order = (key: string, motion: "go" | "stop", generation?: number): StoryEvent => ({
  kind: "orderAccepted",
  key,
  generation,
  trainId: "t",
  motion,
});

const turn = (key: string, green = 1, to = "x"): StoryEvent => ({
  kind: "turnResolved",
  key,
  moves: { t: { from: "w", to } },
  collections: green > 0 ? [{ stationId: "st", collected: { green, blue: 0, yellow: 0 } }] : [],
});

describe("条件分岐の解析", () => {
  it("各分岐の条件と実行部を保持する", () => {
    const { commands, errors } = parseStoryScript(
      ["@IF 条件=AND", COLLECT, GO, "@THEN", "ナレ「a」", "@ELSEIF", STOP, "@THEN", RETRY, "@ENDIF"].join("\n"),
      "s.txt",
    );
    expect(errors).toEqual([]);
    expect(commands).toMatchObject([
      {
        type: "branch",
        line: 1,
        branches: [
          { line: 1, operator: "AND", conditions: [{ line: 2 }, { line: 3 }], commands: [{ type: "narration", line: 5 }] },
          { line: 6, conditions: [{ type: "awaitStop", line: 7 }], commands: [{ type: "retry", line: 9 }] },
        ],
      },
    ]);
  });

  const second = ["@ELSEIF", STOP, "@THEN"];
  it.each([
    ["ELSEIFがない", ["@IF", STOP, "@THEN", "@ENDIF"], 1],
    ["条件がない", ["@IF", "@THEN", ...second, "@ENDIF"], 1],
    ["2件以上で演算子がない", ["@IF", STOP, GO, "@THEN", ...second, "@ENDIF"], 1],
    ["未知の演算子", ["@IF 条件=XOR", STOP, "@THEN", ...second, "@ENDIF"], 1],
    ["THENがない", ["@IF", STOP, ...second, "@ENDIF"], 1],
    ["THENが重複", ["@IF", STOP, "@THEN", "@THEN", ...second, "@ENDIF"], 4],
    ["条件部の台詞", ["@IF", STOP, "ナレ「a」", "@THEN", ...second, "@ENDIF"], 3],
    ["条件部のグループ", ["@IF", "@盤面操作開始 条件=AND", "@THEN", ...second, "@ENDIF"], 2],
    ["IFの入れ子", ["@IF", STOP, "@THEN", "@IF", STOP, "@THEN", "@ENDIF", ...second, "@ENDIF"], 4],
    ["未終了", ["@IF", STOP, "@THEN", ...second], 1],
    ["孤立したELSEIF", ["@ELSEIF"], 1],
    ["孤立したTHEN", ["@THEN"], 1],
    ["孤立したENDIF", ["@ENDIF"], 1],
    ["分岐の外の再試行", [RETRY], 1],
    ["末尾でない再試行", ["@IF", STOP, "@THEN", RETRY, "ナレ「a」", ...second, "@ENDIF"], 5],
    ["グループ内の再試行", ["@盤面操作開始 条件=AND", STOP, RETRY, GO, "@盤面操作終了"], 3],
    ["引数のあるENDIF", ["@IF", STOP, "@THEN", ...second, "@ENDIF x", "@ENDIF"], 7],
  ])("%s は行番号を付けて拒否する", (_name, lines, line) => {
    const { errors } = parseStoryScript(lines.join("\n"), "s.txt");
    expect(errors[0]).toMatchObject({ file: "s.txt", line });
  });
});

describe("分岐の参照の検証", () => {
  const stage = STORY_STAGES[0];
  const show = "@盤面表示 盤面=practice-mxsih5gk";
  const stop = "@盤面操作 停止指示 列車=train-a";
  const load = (lines: string[]) => loadStoryStage({ ...stage, scriptSource: lines.join("\n") }).errors;

  it("全分岐の条件と実行部の素材・IDを報告する", () => {
    const errors = load([
      show,
      "@IF",
      "@盤面操作 停止指示 列車=none",
      "@THEN",
      "@場面 海",
      "@ELSEIF",
      "@盤面操作 マス到達 列車=train-a マス=none",
      "@THEN",
      "@BGM再生 曲=none ループ=あり",
      "@ENDIF",
    ]);
    expect(errors.map((e) => e.line)).toEqual([3, 5, 7, 9]);
  });

  it("盤面表示より前の分岐を拒否する", () => {
    expect(load(["@IF", stop, "@THEN", "@ELSEIF", stop, "@THEN", "@ENDIF"]).map((e) => e.line)).toEqual([1, 4]);
  });

  const branchThen = (first: string[], other: string[]) => [show, "@IF", stop, "@THEN", ...first, "@ELSEIF", stop, "@THEN", ...other, "@ENDIF"];
  const scene = "@場面 鉄道信号室";

  it("経路で表示盤面が変わる場合は、共通の操作の前に盤面表示を求める", () => {
    const lines = branchThen([scene], []);
    expect(load([...lines, stop]).map((e) => e.line)).toEqual([lines.length + 1]);
    expect(load([...lines, show, stop])).toEqual([]);
  });

  it("再試行で終わる経路は、合流の盤面に含めない", () => {
    expect(load([...branchThen([], [scene, RETRY]), stop])).toEqual([]);
  });
});

describe("分岐の進行", () => {
  it("成立するまで待ち、成立した実行部だけを実行して共通の命令へ進む", () => {
    let progress = startScript(BASIC);
    expect(progress.mode).toBe("operation");
    progress = notifyStory(progress, turn("t1", 0));
    expect(progress.mode).toBe("operation");
    progress = notifyStory(progress, turn("t2"));
    expect(progress.line?.text).toBe("回収");
    progress = nextLine(progress);
    expect(progress.line?.text).toBe("共通");
    expect(nextLine(progress).mode).toBe("cleared");
  });

  it.each([
    ["回収の分岐が先", ["@IF", COLLECT, "@THEN", "ナレ「回収」", "@ELSEIF", "@盤面操作 マス到達 列車=t マス=x", "@THEN", "ナレ「到達」"], "回収"],
    ["到達の分岐が先", ["@IF", "@盤面操作 マス到達 列車=t マス=x", "@THEN", "ナレ「到達」", "@ELSEIF", COLLECT, "@THEN", "ナレ「回収」"], "到達"],
  ])("同じ通知で複数が成立したら、記述順の先頭を選ぶ（%s）", (_name, lines, expected) => {
    const progress = startScript(["@盤面表示 盤面=b", ...lines, "@ENDIF"]);
    expect(notifyStory(progress, turn("t1")).line?.text).toBe(expected);
  });

  it("AND と OR の候補を同時に監視し、達成状況を分岐ごとに持つ", () => {
    let progress = startScript([
      "@盤面表示 盤面=b",
      "@IF 条件=AND",
      COLLECT,
      GO,
      "@THEN",
      "ナレ「AND」",
      "@ELSEIF 条件=OR",
      STOP,
      "@盤面操作 マス到達 列車=t マス=z",
      "@THEN",
      "ナレ「OR」",
      "@ENDIF",
    ]);
    progress = notifyStory(progress, order("o1", "go"));
    expect(progress.mode).toBe("operation");
    expect(progress.choice?.candidates.map((c) => c.items.map((i) => i.done))).toEqual([
      [false, true],
      [false, false],
    ]);
    expect(notifyStory(progress, turn("t1")).line?.text).toBe("AND");
    expect(notifyStory(progress, order("o2", "stop")).line?.text).toBe("OR");
  });

  it("分岐の前の区間で達成した条件は流用しない", () => {
    let progress = startScript(["@盤面表示 盤面=b", COLLECT, ...BASIC.slice(2)]);
    progress = notifyStory(progress, turn("t1"));
    expect(progress.mode).toBe("operation");
    expect(progress.choice?.candidates[0]!.items[0]).toMatchObject({ done: false, collected: 0 });
    expect(notifyStory(progress, turn("t1")).mode).toBe("operation");
  });

  it("再試行は同じ分岐の開始へ戻し、盤面・BGMの世代と達成状況を新しくする", () => {
    const start = startScript(BASIC);
    const failed = notifyStory(start, order("o1", "stop"));
    expect(failed.line?.text).toBe("失敗");
    expect(failed.bgm?.track).toBe("fail");
    const choosing = nextLine(failed);
    expect(choosing.mode).toBe("retry");
    expect(notifyStory(choosing, turn("t1"))).toBe(choosing);

    const retried = retryOperation(choosing);
    expect(retried.mode).toBe("operation");
    expect(retried.bgm).toMatchObject({ track: "a", loop: true });
    expect(retried.bgm!.session).not.toBe(start.bgm!.session);
    expect(retried.board!.boardId).toBe("b");
    expect(retried.board!.generation).not.toBe(start.board!.generation);
    expect(retried.choice?.candidates.flatMap((c) => c.items.map((i) => i.done))).toEqual([false, false]);
    // 再試行前の盤面からの通知は受け付けない
    expect(notifyStory(retried, turn("t2", 1))).not.toBe(retried);
    expect(notifyStory(retried, order("o2", "stop", start.board!.generation))).toBe(retried);

    // もう一度失敗してもやり直せて、その後は成功経路へ進める
    const again = retryOperation(nextLine(notifyStory(retried, order("o3", "stop", retried.board!.generation))));
    expect(again.board!.generation).not.toBe(retried.board!.generation);
    const cleared = nextLine(nextLine(notifyStory(again, turn("t3"))));
    expect(cleared.mode).toBe("cleared");
  });

  it("再試行の状態でなければ、やり直さない", () => {
    const progress = startScript(BASIC);
    expect(retryOperation(progress)).toBe(progress);
  });
});
