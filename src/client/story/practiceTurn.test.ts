/** ステージ2の練習盤面の読み込みと、出現イベントを含むターン解決を確認する（docs/24 3章）。 */

import { describe, expect, it } from "vitest";
import boardsSource from "../../../docs/assets/story/stage-02/ステージ2.boards.json?raw";
import type { GameState } from "../../shared/types/game";
import { parsePracticeBoards } from "./practiceBoard";
import { resolvePracticeTurn } from "./practiceTurn";

const BOARD = "practice-mxt56rv8";
const STATION = "central-station";
const parsed = parsePracticeBoards(boardsSource, "b.json");
const initial = parsed.boards[BOARD]!;
const events = parsed.events[BOARD]!;

const blockOf = (state: GameState, id: string) => {
  const placement = state.trains[id]?.placement;
  return placement?.where === "block" ? placement.blockId : null;
};
const waiting = (state: GameState) => state.board.stations[STATION]!.waiting;

/** 指定した列車に指示を出してから1ターン解決する。 */
function play(prev: GameState, orders: Record<string, "go" | "stop"> = {}) {
  const draft = structuredClone(prev);
  for (const [id, motion] of Object.entries(orders)) draft.trains[id]!.control = { motion, selectedEdgeId: null };
  return resolvePracticeTurn(draft, events);
}

describe("ステージ2の練習盤面", () => {
  it("初期待機客・緑線の列車・出現イベントを読む", () => {
    expect(parsed.errors).toEqual([]);
    expect(waiting(initial)).toEqual({ green: 1, blue: 1, yellow: 0 });
    expect(initial.board.stations[STATION]!.capacity).toBe(2);
    expect(Object.keys(initial.trains)).toEqual(["train-b"]);
    expect(blockOf(initial, "train-b")).toBe("up-04");
    expect(initial.trains["train-b"]!.control).toEqual({ motion: "go", selectedEdgeId: "e-up-04-up-03" });
    expect(events.map((e) => [e.id, e.afterTurns, e.train.id])).toEqual([["ev-mxt6plbl", 1, "train-c"]]);
  });

  it.each([
    ["未定義の色", '"green",\n              "blue"', '"red"'],
    ["未対応の種別", '"type": "spawn_train"', '"type": "other"'],
    ["正でない時期", '"afterTurns": 1', '"afterTurns": 0'],
    ["重複する列車ID", '"trainId": "train-c"', '"trainId": "train-b"'],
    ["B社の列車", '"trainName": "列車2",\n          "kind": "local",\n          "owner": "A"', '"trainName": "列車2",\n          "kind": "local",\n          "owner": "B"'],
    ["存在しないマス", '"blockId": "dn-02"', '"blockId": "none"'],
    ["路線と違う方向", '"direction": "east",\n          "selectedEdgeId"', '"direction": "west",\n          "selectedEdgeId"'],
    ["現在のマスから出ない進路", '"selectedEdgeId": "e-dn-02-dn-03"', '"selectedEdgeId": "e-dn-03-dn-04"'],
  ])("%sを受け付けない", (_name, from, to) => {
    const source = boardsSource.replace(/\r\n/g, "\n");
    expect(source).toContain(from);
    const result = parsePracticeBoards(source.replace(from, to), "b.json");
    expect(result.errors).toHaveLength(1);
    expect(result.boards).toEqual({});
  });
});

describe("練習盤面のターン解決", () => {
  it("第1ターンの解決後に一度だけ出現し、停止した列車が向きの合う乗客を回収する", () => {
    const first = play(initial);
    expect(blockOf(first.state, "train-b")).toBe("up-03");
    expect(blockOf(first.state, "train-c")).toBe("dn-02");
    expect(first.stages.afterMove.trains["train-c"]).toBeUndefined();
    expect(first.stages.afterCollect.trains["train-c"]).toBeUndefined();
    expect(first.log.collections).toEqual([]);
    expect(first.messages.at(-1)).toMatchObject({ step: "spawn", text: expect.stringContaining("train-c") });

    const second = play(first.state, { "train-b": "stop" });
    expect(second.log.collections).toMatchObject([
      { trainId: "train-b", stationId: STATION, collected: { green: 1, blue: 0, yellow: 0 } },
    ]);
    expect(blockOf(second.state, "train-c")).toBe("dn-03");
    expect(waiting(second.state)).toEqual({ green: 0, blue: 1, yellow: 0 });

    const third = play(second.state, { "train-c": "stop" });
    expect(third.log.collections).toMatchObject([
      { trainId: "train-c", stationId: STATION, collected: { green: 0, blue: 1, yellow: 0 } },
    ]);
    expect(Object.keys(third.state.trains)).toEqual(["train-b", "train-c"]);
    // 元の状態は変えない
    expect(Object.keys(initial.trains)).toEqual(["train-b"]);
    expect(waiting(initial)).toEqual({ green: 1, blue: 1, yellow: 0 });
  });

  it("同じ列車を二重に出現させない", () => {
    const { state } = play(initial);
    state.turnState.turn = 1;
    const again = play(state);
    expect(blockOf(again.state, "train-c")).toBe("dn-03");
    expect(again.messages.some((m) => m.text.includes("出現"))).toBe(false);
  });

  it("出現先がふさがっている場合は、理由を示して失敗し、列車を重ねない", () => {
    const blocked = structuredClone(initial);
    blocked.trains["train-x"] = {
      ...structuredClone(blocked.trains["train-b"]!),
      id: "train-x",
      placement: { where: "block", blockId: "dn-02" },
      control: { motion: "stop", selectedEdgeId: null },
    };
    expect(() => play(blocked)).toThrow("train-x");
    expect(blocked.trains["train-c"]).toBeUndefined();
  });
});
