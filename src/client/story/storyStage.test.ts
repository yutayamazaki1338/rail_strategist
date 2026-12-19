/** ステージ1を、登録済みの台本・練習盤面とターン解決で最初から最後まで進めて確認する（docs/20 8章）。 */

import { describe, expect, it } from "vitest";
import { resolveSampleTurn } from "../../shared/engine/resolveSampleTurn";
import type { GameState } from "../../shared/types/game";
import { getTrainBlock } from "../../shared/types/train";
import { getTrainCycle } from "../components/boardOrders";
import { parsePracticeBoards } from "./practiceBoard";
import { parseStoryScript } from "./storyScript";
import { nextLine, notifyStory, startStory, type StoryEvent, type StoryProgress } from "./storyProgress";
import { STORY_STAGES, loadStoryStage, type StoryStage } from "./storyStages";

const stage: StoryStage = STORY_STAGES[0];
const loaded = loadStoryStage(stage);

/** 次の操作条件かクリアまで台詞を送り、読んだ台詞と、通過したBGMを返す。 */
function readLines(start: StoryProgress) {
  let progress = start;
  const lines: string[] = [];
  const tracks: (string | null)[] = [];
  while (progress.mode === "dialogue") {
    lines.push(progress.line!.text);
    const track = progress.bgm?.track ?? null;
    if (tracks[tracks.length - 1] !== track) tracks.push(track);
    progress = nextLine(progress);
  }
  return { progress, lines, tracks };
}

function blockOf(state: GameState): string | null {
  return getTrainBlock(state.board, state.trains["train-a"]!)?.id ?? null;
}

/** 1ターン解決して、進行への通知を作る。 */
function playTurn(before: GameState): { after: GameState; event: StoryEvent } {
  const after = resolveSampleTurn(before).state;
  return {
    after,
    event: {
      kind: "turnResolved",
      key: `turn:${before.turnState.turn}`,
      moves: { "train-a": { from: blockOf(before), to: blockOf(after) } },
    },
  };
}

const stopOrder: StoryEvent = { kind: "orderAccepted", key: "order:1", trainId: "train-a", motion: "stop" };

describe("ステージ1の読み込み", () => {
  it("登録した台本・盤面・素材に問題がない", () => {
    expect(loaded.errors).toEqual([]);
    expect(stage.title).toBe("1.駅長就任！");
    expect(Object.keys(loaded.boards)).toEqual(["practice-mxsih5gk"]);
  });

  it("練習盤面の初期配置・接続・進路を引き継ぎ、乗客は発生しない", () => {
    const board = loaded.boards["practice-mxsih5gk"]!;
    expect(blockOf(board)).toBe("dn-02");
    expect(board.trains["train-a"]!.control).toEqual({ motion: "go", selectedEdgeId: "e-dn-02-dn-03" });
    expect(board.board.nodes["dn-03"]).toMatchObject({ location: "station", line: "blue", stationId: "central-station" });
    expect(board.board.nodes["up-03"]).toMatchObject({ line: "green" });
    expect(Object.keys(board.board.edges)).toHaveLength(8);
    expect(getTrainCycle(board.board, board.trains["train-a"]!)).toEqual(["e-dn-02-dn-03", "stop"]);
    const { state } = resolveSampleTurn(board);
    expect(Object.values(state.board.stations["central-station"]!.waiting)).toEqual([0, 0, 0]);
    expect(state.score.teamTotal).toBe(0);
  });
});

describe("ステージ1の通し進行", () => {
  it("会話・盤面表示・到達・停止指示・見送り・終端の順に進む", () => {
    let progress = startStory(loaded.commands);
    expect(progress.scene).toBe("アッシュベリーコモンの駅舎");
    expect(progress.board).toBeNull();

    // 盤面表示の後も会話が続く
    while (!progress.board) progress = nextLine(progress);
    expect(progress.mode).toBe("dialogue");
    expect(progress.board.boardId).toBe("practice-mxsih5gk");
    const shown = progress.board.generation;

    let state = structuredClone(loaded.boards[progress.board.boardId]!);
    ({ progress } = readLines(progress));
    expect(progress.condition).toMatchObject({ type: "awaitReach", blockId: "dn-03" });
    expect(progress.bgm?.track).toBe("3Miscalculation_on_Platform_Four");

    const reach = playTurn(state);
    state = reach.after;
    expect(blockOf(state)).toBe("dn-03");
    progress = notifyStory(progress, reach.event);
    expect(progress.mode).toBe("dialogue");
    const stopInstructions = readLines(progress);
    expect(stopInstructions.lines[0]).toContain("列車が駅に入りましたね");
    progress = stopInstructions.progress;
    expect(progress.condition).toMatchObject({ type: "awaitStop" });
    expect(progress.board?.generation).toBe(shown);

    // 進行の指示では達成しない
    progress = notifyStory(progress, { ...stopOrder, key: "order:0", motion: "go" });
    expect(progress.mode).toBe("operation");
    progress = notifyStory(progress, stopOrder);
    expect(progress.mode).toBe("dialogue");
    expect(progress.board?.generation).toBe(shown);
    state.trains["train-a"]!.control = { motion: "stop", selectedEdgeId: null };

    const talk = readLines(progress);
    progress = talk.progress;
    expect(talk.tracks).toEqual(["3Miscalculation_on_Platform_Four", "Punctuality_at_Platform_Four"]);
    expect(progress.condition).toMatchObject({ type: "awaitReach", blockId: "dn-04" });
    expect(progress.board?.generation).toBe(shown);

    // 停止したままでは進まず、前の通知を再び受けても進まない
    const held = playTurn(state);
    state = held.after;
    expect(blockOf(state)).toBe("dn-03");
    expect(notifyStory(progress, held.event).mode).toBe("operation");
    expect(notifyStory(progress, stopOrder).cursor).toBe(progress.cursor);

    state.trains["train-a"]!.control = { motion: "go", selectedEdgeId: "e-dn-03-dn-04" };
    const depart = playTurn(state);
    expect(blockOf(depart.after)).toBe("dn-04");
    progress = notifyStory(progress, depart.event);
    expect(progress.mode).toBe("dialogue");
    expect(progress.scene).toBe("アッシュベリーコモンの駅舎");
    expect(progress.board).toBeNull();
    expect(notifyStory(progress, depart.event)).toBe(progress);

    const ending = readLines(progress);
    expect(ending.lines.at(-1)).toBe("・・・。");
    expect(ending.tracks).toEqual(["5A_Very_Polite_Delay"]);
    expect(ending.progress.mode).toBe("cleared");
    expect(ending.progress.bgm).toBeNull();
  });

  it("BGMは台本の順に5曲を切り替える", () => {
    const played = loaded.commands.flatMap((c) => (c.type === "bgmPlay" ? [c] : []));
    // 共通素材の曲は他のステージ用に増えるので、ステージ1で使う曲を列挙して確かめる
    const tracks = [
      "Punctuality_at_Platform_Four",
      "2The_Mannerly_Tussle",
      "3Miscalculation_on_Platform_Four",
      "4Punctual_Panic",
      "5A_Very_Polite_Delay",
    ];
    expect(new Set(played.map((c) => c.track))).toEqual(new Set(tracks));
    expect(tracks.filter((track) => !Object.hasOwn(stage.bgm, track))).toEqual([]);
    expect(played.every((c) => c.loop)).toBe(true);
    expect(played.map((c) => c.track).slice(0, 2)).toEqual(["Punctuality_at_Platform_Four", "2The_Mannerly_Tussle"]);
  });

  it("対象マスにいることの確認だけでは到達としない", () => {
    const progress = startStory([{ type: "awaitReach", trainId: "train-a", blockId: "dn-02", line: 1 }]);
    const event: StoryEvent = { kind: "turnResolved", key: "turn:1", moves: { "train-a": { from: "dn-02", to: "dn-02" } } };
    expect(notifyStory(progress, event).mode).toBe("operation");
  });
});

describe("不正な台本・盤面・参照", () => {
  it("未定義の指示と書式の誤りを、ファイル・行・理由で報告する", () => {
    const script = parseStoryScript("ナレ「a」\r\n\r\n@ワープ\n@BGM再生 曲=x ループ=たぶん\n台詞だけ", "s.txt");
    expect(script.commands).toHaveLength(1);
    expect(script.errors.map((e) => [e.file, e.line])).toEqual([
      ["s.txt", 3],
      ["s.txt", 4],
      ["s.txt", 5],
    ]);
    expect(script.errors[0]!.reason).toContain("@ワープ");
  });

  it("未登録の素材と、盤面にないIDを開始前に報告する", () => {
    const { errors } = loadStoryStage({
      ...stage,
      scriptSource: [
        "@場面 海",
        "@登場 左 だれか",
        "@BGM再生 曲=none ループ=あり",
        "@盤面操作 停止指示 列車=train-a",
        "@盤面表示 盤面=none",
        "@盤面表示 盤面=practice-mxsih5gk",
        "@盤面操作 停止指示 列車=train-z",
        "@盤面操作 マス到達 列車=train-a マス=dn-99",
      ].join("\n"),
    });
    expect(errors.map((e) => e.line)).toEqual([1, 2, 3, 4, 5, 7, 8]);
  });

  it("形式の違う盤面や、その位置から出ない進路を受け付けない", () => {
    expect(parsePracticeBoards("{}", "b.json").errors).toHaveLength(1);
    const broken = stage.boardsSource.replace('"selectedEdgeId": "e-dn-02-dn-03"', '"selectedEdgeId": "e-dn-03-dn-04"');
    const result = parsePracticeBoards(broken, "b.json");
    expect(result.boards).toEqual({});
    expect(result.errors[0]!.reason).toContain("e-dn-03-dn-04");
  });
});
