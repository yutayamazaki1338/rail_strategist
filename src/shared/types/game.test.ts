import { describe, expect, it } from "vitest";
import {
  COMPANY_IDS,
  PENALTY_KINDS,
  TOTAL_TURNS,
  OPERATION_TIME_LIMIT_SEC,
  REQUEST_LIMIT_PER_GAME,
  createEmptyPenaltyCounts,
  createEmptyPenaltySummary,
  createEmptyRequestState,
  getTeamPenaltyTotal,
} from "./game";

describe("定数", () => {
  it("ドキュメントの仕様値と一致する", () => {
    expect(TOTAL_TURNS).toBe(25); // FR-11
    expect(OPERATION_TIME_LIMIT_SEC).toBe(60); // FR-14
    expect(REQUEST_LIMIT_PER_GAME).toBe(1); // FR-23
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
  it("未送信・未受信で初期化される", () => {
    expect(createEmptyRequestState()).toEqual({
      sent: false,
      sentRequest: null,
      receivedRequest: null,
    });
  });
});
