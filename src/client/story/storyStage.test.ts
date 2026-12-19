/** ステージ1の通し進行（docs/20 8章）と、台本の操作条件の解析・判定（docs/20 4.1節、docs/24 4章）を確認する。 */

import { describe, expect, it } from "vitest";
import { resolveSampleTurn } from "../../shared/engine/resolveSampleTurn";
import type { GameState } from "../../shared/types/game";
import { getTrainBlock } from "../../shared/types/train";
import { getTrainCycle } from "../components/boardOrders";
import { parsePracticeBoards } from "./practiceBoard";
import { allCommands, parseStoryScript } from "./storyScript";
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
      collections: [],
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
    expect(progress.operation?.items[0]?.condition).toMatchObject({ type: "awaitReach", blockId: "dn-03" });
    expect(progress.bgm?.track).toBe("3Miscalculation_on_Platform_Four");

    const reach = playTurn(state);
    state = reach.after;
    expect(blockOf(state)).toBe("dn-03");
    progress = notifyStory(progress, reach.event);
    expect(progress.mode).toBe("dialogue");
    const stopInstructions = readLines(progress);
    expect(stopInstructions.lines[0]).toContain("列車が駅に入りましたね");
    progress = stopInstructions.progress;
    expect(progress.operation?.items[0]?.condition).toMatchObject({ type: "awaitStop" });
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
    // 発車を促すナレーションは、曲を切り替えた後に読む（台本の追記）
    expect(talk.tracks).toEqual([
      "3Miscalculation_on_Platform_Four",
      "Punctuality_at_Platform_Four",
      "3Miscalculation_on_Platform_Four",
    ]);
    expect(talk.lines.at(-1)).toContain("再び列車を走らせましょう");
    expect(progress.operation?.items[0]?.condition).toMatchObject({ type: "awaitReach", blockId: "dn-04" });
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

  it("操作区間は到達・停止指示・到達の順で、条件分岐と再試行を含まない", () => {
    const types = allCommands(loaded.commands).map((c) => c.type);
    expect(types.filter((t) => t.startsWith("await"))).toEqual(["awaitReach", "awaitStop", "awaitReach"]);
    expect(types).not.toContain("branch");
    expect(types).not.toContain("retry");
  });

  it("対象マスにいることの確認だけでは到達としない", () => {
    const progress = startStory([{ type: "awaitReach", trainId: "train-a", blockId: "dn-02", line: 1 }]);
    const event: StoryEvent = { kind: "turnResolved", key: "turn:1", moves: { "train-a": { from: "dn-02", to: "dn-02" } }, collections: [] };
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

/** 台本を解析し、誤りがないことを確かめて進行を始める。 */
function startScript(lines: string[]): StoryProgress {
  const { commands, errors } = parseStoryScript(lines.join("\n"), "s.txt");
  expect(errors).toEqual([]);
  return startStory(commands);
}

const COLLECT = "@盤面操作 乗客回収 駅=st 人数=1";
const GO = "@盤面操作 進行指示 列車=train-b";
const group = (operator: string, ...lines: string[]) => [`@盤面操作開始 条件=${operator}`, ...lines, "@盤面操作終了"];

const goOrder = (key: string, trainId = "train-b"): StoryEvent => ({ kind: "orderAccepted", key, trainId, motion: "go" });
const collected = (key: string, stationId = "st", green = 1): StoryEvent => ({
  kind: "turnResolved",
  key,
  moves: {},
  collections: green > 0 ? [{ stationId, collected: { green, blue: 0, yellow: 0 } }] : [],
});

describe("操作条件の解析", () => {
  it("乗客回収・進行指示と AND/OR グループを読む", () => {
    const { commands, errors } = parseStoryScript([COLLECT, GO, ...group("OR", "", COLLECT, GO)].join("\n"), "s.txt");
    expect(errors).toEqual([]);
    expect(commands).toEqual([
      { type: "awaitCollect", stationId: "st", count: 1, line: 1 },
      { type: "awaitGo", trainId: "train-b", line: 2 },
      {
        type: "awaitGroup",
        operator: "OR",
        line: 3,
        conditions: [
          { type: "awaitCollect", stationId: "st", count: 1, line: 5 },
          { type: "awaitGo", trainId: "train-b", line: 6 },
        ],
      },
    ]);
  });

  it.each([
    ["人数が0", ["@盤面操作 乗客回収 駅=st 人数=0"], [1]],
    ["人数が整数でない", ["@盤面操作 乗客回収 駅=st 人数=1.5"], [1]],
    ["引数の不足", ["@盤面操作 進行指示"], [1]],
    ["未知の演算子", group("XOR", COLLECT, GO), [1]],
    ["小文字の演算子", group("and", COLLECT, GO), [1]],
    ["演算子の省略", ["@盤面操作開始", COLLECT, GO, "@盤面操作終了"], [1]],
    ["条件が1件", group("AND", COLLECT), [1]],
    ["入れ子", group("AND", "@盤面操作開始 条件=OR", COLLECT, GO), [2]],
    ["条件以外の行", group("AND", COLLECT, "ナレ「a」", GO), [3]],
    ["終了の引数", ["@盤面操作開始 条件=AND", COLLECT, GO, "@盤面操作終了 x"], [4, 1]],
    ["未終了", ["@盤面操作開始 条件=AND", COLLECT, GO], [1]],
    ["孤立した終了", [COLLECT, "@盤面操作終了"], [2]],
  ])("%s は行番号を付けて拒否する", (_name, lines, at) => {
    const { commands, errors } = parseStoryScript(lines.join("\n"), "s.txt");
    expect(errors.map((e) => [e.file, e.line])).toEqual(at.map((line) => ["s.txt", line]));
    expect(commands.filter((c) => c.type === "awaitGroup")).toEqual([]);
  });

  it("グループ内の参照も、条件の行番号で報告する", () => {
    const { errors } = loadStoryStage({
      ...stage,
      scriptSource: [
        "@盤面表示 盤面=practice-mxsih5gk",
        ...group("AND", "@盤面操作 乗客回収 駅=none 人数=1", "@盤面操作 進行指示 列車=train-z"),
      ].join("\n"),
    });
    expect(errors.map((e) => e.line)).toEqual([3, 4]);
  });
});

describe("操作区間の判定", () => {
  it.each([
    ["指示が先", [goOrder("o1"), collected("t1")]],
    ["回収が先", [collected("t1"), goOrder("o1")]],
  ])("AND は順序によらず、両方の達成で進む（%s）", (_name, events) => {
    let progress = startScript([...group("AND", COLLECT, GO), "ナレ「次」"]);
    progress = notifyStory(progress, events[0]!);
    expect(progress.mode).toBe("operation");
    expect(progress.operation?.items.filter((i) => i.done)).toHaveLength(1);
    expect(notifyStory(progress, events[1]!).line?.text).toBe("次");
  });

  it.each([
    ["回収", collected("t1")],
    ["指示", goOrder("o1")],
  ])("OR は%sだけで進む", (_name, event) => {
    const progress = startScript([...group("OR", COLLECT, GO), "ナレ「次」"]);
    expect(notifyStory(progress, event).line?.text).toBe("次");
  });

  it("グループ外の連続した条件は、順に別の区間になる", () => {
    let progress = startScript([COLLECT, GO, "ナレ「次」"]);
    // 後の区間の指示を先に出しても数えない
    progress = notifyStory(progress, goOrder("o1"));
    progress = notifyStory(progress, collected("t1"));
    expect(progress.operation?.items.map((i) => i.condition.type)).toEqual(["awaitGo"]);
    expect(notifyStory(progress, goOrder("o2")).line?.text).toBe("次");
  });

  it("回収は区間内で累積し、対象外の駅・列車・停止指示・重複した通知は数えない", () => {
    let progress = startScript([...group("AND", "@盤面操作 乗客回収 駅=st 人数=3", GO), "ナレ「次」"]);
    const ignored = [collected("t1", "other"), collected("t2", "st", 0), goOrder("o1", "train-c")];
    for (const event of [...ignored, { ...goOrder("o2"), motion: "stop" } as StoryEvent]) {
      progress = notifyStory(progress, event);
    }
    expect(progress.operation?.items.map((i) => [i.done, i.collected])).toEqual([
      [false, 0],
      [false, 0],
    ]);
    progress = notifyStory(progress, collected("t3", "st", 2));
    progress = notifyStory(progress, collected("t3", "st", 2));
    expect(progress.operation?.items[0]).toMatchObject({ done: false, collected: 2 });
    progress = notifyStory(progress, collected("t4"));
    expect(progress.operation?.items[0]).toMatchObject({ done: true, collected: 3 });
    expect(notifyStory(progress, goOrder("o3")).line?.text).toBe("次");
  });

  it("前の区間の回収を、次の区間に持ち越さない", () => {
    let progress = startScript([COLLECT, ...group("AND", COLLECT, GO)]);
    progress = notifyStory(progress, collected("t1"));
    expect(progress.operation?.items.map((i) => [i.done, i.collected])).toEqual([
      [false, 0],
      [false, 0],
    ]);
  });
});
