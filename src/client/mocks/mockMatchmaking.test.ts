import { describe, expect, it } from "vitest";
import {
  MATCH_WAIT_LIMIT_SEC,
  MOCK_MATCH_AFTER_SEC,
  createCoopSampleState,
  initialMatchingState,
  matchingReducer,
  pressReady,
} from "./mockMatchmaking";

const T0 = 1_000_000;

describe("matchingReducer", () => {
  it("検索開始で残り60秒になり、1秒ごとに減る", () => {
    let s = matchingReducer(initialMatchingState, { type: "start", searchId: 1, now: T0 });
    expect(s).toMatchObject({ status: "searching", remainingSec: MATCH_WAIT_LIMIT_SEC });
    s = matchingReducer(s, { type: "tick", searchId: 1, now: T0 + 1000 });
    expect(s).toMatchObject({ status: "searching", remainingSec: 59 });
    s = matchingReducer(s, { type: "tick", searchId: 1, now: T0 + 4999 });
    expect(s).toMatchObject({ status: "searching", remainingSec: 56 });
  });

  it("検索開始から5秒で模擬マッチが成立し、A社に割り当てる", () => {
    let s = matchingReducer(initialMatchingState, { type: "start", searchId: 1, now: T0 });
    s = matchingReducer(s, { type: "tick", searchId: 1, now: T0 + MOCK_MATCH_AFTER_SEC * 1000 });
    expect(s).toEqual({ status: "matched", searchId: 1, company: "A" });
  });

  it("キャンセル後は古い検索の通知が来てもマッチ成立にならない", () => {
    let s = matchingReducer(initialMatchingState, { type: "start", searchId: 1, now: T0 });
    s = matchingReducer(s, { type: "cancel" });
    s = matchingReducer(s, { type: "tick", searchId: 1, now: T0 + 10_000 });
    expect(s).toEqual({ status: "idle" });
  });

  it("再検索は60秒からやり直し、前の検索の経過時間を引き継がない", () => {
    let s = matchingReducer(initialMatchingState, { type: "start", searchId: 1, now: T0 });
    s = matchingReducer(s, { type: "tick", searchId: 1, now: T0 + 3000 });
    s = matchingReducer(s, { type: "cancel" });
    s = matchingReducer(s, { type: "start", searchId: 2, now: T0 + 4000 });
    expect(s).toMatchObject({ status: "searching", searchId: 2, remainingSec: MATCH_WAIT_LIMIT_SEC });
    // 前の検索（searchId 1）の通知は無視する
    s = matchingReducer(s, { type: "tick", searchId: 1, now: T0 + 6000 });
    expect(s).toMatchObject({ status: "searching", searchId: 2, remainingSec: MATCH_WAIT_LIMIT_SEC });
    // 新しい検索の開始から5秒で成立
    s = matchingReducer(s, { type: "tick", searchId: 2, now: T0 + 8999 });
    expect(s.status).toBe("searching");
    s = matchingReducer(s, { type: "tick", searchId: 2, now: T0 + 9000 });
    expect(s.status).toBe("matched");
  });
});

describe("協力プレイの開始", () => {
  it("A社盤面の第1ターン Ready 待ちから始まり、相手は準備済み", () => {
    const s = createCoopSampleState(T0);
    expect(s.mode).toBe("multi");
    expect(s.turnState.turn).toBe(1);
    expect(s.turnState.timer.phase).toBe("ready");
    expect(s.turnState.readyByCompany).toEqual({ A: false, B: true });
  });

  it("自分が Ready を押すと第1ターンの操作フェーズに進む", () => {
    const before = createCoopSampleState(T0);
    const after = pressReady(before, "A", T0 + 500);
    expect(before.turnState.timer.phase).toBe("ready");
    expect(after.turnState.turn).toBe(1);
    expect(after.turnState.timer.phase).toBe("operation");
    expect(after.turnState.readyByCompany).toEqual({ A: true, B: true });
  });

  it("相手が未準備なら自分が押しても操作フェーズに進まない", () => {
    const s = createCoopSampleState(T0);
    s.turnState.readyByCompany.B = false;
    expect(pressReady(s, "A", T0).turnState.timer.phase).toBe("ready");
  });
});
