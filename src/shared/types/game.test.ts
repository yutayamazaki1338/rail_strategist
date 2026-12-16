import { describe, expect, it } from "vitest";
import {
  COMPANY_IDS,
  PENALTY_KINDS,
  TOTAL_TURNS,
  OPERATION_TIME_LIMIT_SEC,
  REQUEST_KINDS,
  REQUEST_LIMIT_PER_KIND,
  VEHICLE_TOTALS,
  canSendRequest,
  createEmptyPenaltyCounts,
  createEmptyPenaltySummary,
  createEmptyRequestState,
  getAvailableRequestKinds,
  getTeamPenaltyTotal,
  getTotalVehicles,
} from "./game";

describe("車両カードの総数", () => {
  it("ドキュメントの仕様値（普通18×2・王宮2・貨物4・合計42）と一致する", () => {
    expect(VEHICLE_TOTALS).toEqual({ local: { A: 18, B: 18 }, royal: 2, freight: 4 });
    expect(getTotalVehicles()).toBe(42);
  });

  it("引数で渡した総数を合計する", () => {
    expect(getTotalVehicles({ local: { A: 1, B: 2 }, royal: 3, freight: 4 })).toBe(10);
  });
});

describe("定数", () => {
  it("ドキュメントの仕様値と一致する", () => {
    expect(TOTAL_TURNS).toBe(25); // FR-11
    expect(OPERATION_TIME_LIMIT_SEC).toBe(60); // FR-14
    expect(REQUEST_KINDS).toEqual(["go", "stop"]); // FR-23
    expect(REQUEST_LIMIT_PER_KIND).toBe(1); // FR-23：GO・STOP それぞれ1回
    expect(COMPANY_IDS).toEqual(["A", "B"]);
  });
});

describe("createEmptyPenaltyCounts", () => {
  it("すべての減点要因が 0 で揃っている", () => {
    const counts = createEmptyPenaltyCounts();
    expect(Object.keys(counts).sort()).toEqual([...PENALTY_KINDS].sort());
    for (const kind of PENALTY_KINDS) {
      expect(counts[kind]).toBe(0);
    }
  });

  it("呼び出しごとに別オブジェクトを返す", () => {
    const a = createEmptyPenaltyCounts();
    const b = createEmptyPenaltyCounts();
    a.overCapacity = 3;
    expect(b.overCapacity).toBe(0);
  });
});

describe("createEmptyPenaltySummary", () => {
  it("合計 0・全要因 0 で初期化される", () => {
    const summary = createEmptyPenaltySummary();
    expect(summary.total).toBe(0);
    expect(summary.counts).toEqual(createEmptyPenaltyCounts());
  });

  it("counts が他のサマリと共有されない", () => {
    const a = createEmptyPenaltySummary();
    const b = createEmptyPenaltySummary();
    a.counts.blockedAhead = 1;
    expect(b.counts.blockedAhead).toBe(0);
  });
});

describe("getTeamPenaltyTotal", () => {
  it("2社の累積減点を合算する", () => {
    const a = createEmptyPenaltySummary();
    const b = createEmptyPenaltySummary();
    a.total = 3;
    b.total = 5;
    expect(getTeamPenaltyTotal({ A: a, B: b })).toBe(8);
  });
});

describe("createEmptyRequestState", () => {
  it("GO・STOP とも未送信・未受信で初期化される", () => {
    expect(createEmptyRequestState()).toEqual({
      sent: { go: null, stop: null },
      received: { go: null, stop: null },
    });
  });
});

describe("要請の送信可否", () => {
  const goRequest = { from: "A", to: "B", kind: "go", sentTurn: 1 } as const;

  it("初期状態では GO・STOP の両方を送信できる", () => {
    expect(getAvailableRequestKinds(createEmptyRequestState())).toEqual(["go", "stop"]);
  });

  it("GO を送信したターンには STOP も送信できない（1回のReady待ちで片方のみ）", () => {
    const state = createEmptyRequestState();
    state.sent.go = goRequest; // ターン1に送信
    expect(canSendRequest(state, "go", "ready", 1)).toBe(false);
    expect(canSendRequest(state, "stop", "ready", 1)).toBe(false);
  });

  it("GO を送信済みでも、別のターンなら STOP は送信できる", () => {
    const state = createEmptyRequestState();
    state.sent.go = goRequest; // ターン1に送信
    expect(canSendRequest(state, "go", "ready", 2)).toBe(false);
    expect(canSendRequest(state, "stop", "ready", 2)).toBe(true);
    expect(getAvailableRequestKinds(state)).toEqual(["stop"]);
  });

  it("Ready待ち以外のフェーズでは送信できない", () => {
    const state = createEmptyRequestState();
    expect(canSendRequest(state, "go", "operation", 1)).toBe(false);
    expect(canSendRequest(state, "stop", "resolving", 1)).toBe(false);
  });
});
