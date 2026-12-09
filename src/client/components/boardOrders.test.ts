import { describe, expect, it } from "vitest";
import type { DepotNode } from "../../shared/types/board";
import type { GameState } from "../../shared/types/game";
import { getDefaultEdge, getExitOptions, getIntendedEdge, getMoveOptions } from "../../shared/engine/resolveSampleTurn";
import { NODE_IDS, TRAIN_IDS, createInitialSampleBoardState } from "../../shared/fixtures/sampleBoardState";
import { computeWarnings, describeOrder, getExitCycle, getTrainCycle, getTrainOrder } from "./boardOrders";

const depotOf = (s: GameState) => s.board.nodes[NODE_IDS.depot] as DepotNode;

describe("列車の指示の切り替え", () => {
  it("並びは「既定の進行先 → 停止 → 残りの進行先」になる", () => {
    const s = createInitialSampleBoardState();
    const train = s.trains[TRAIN_IDS.atStation]!;
    const def = getDefaultEdge(s.board, train)!;
    const others = getMoveOptions(s.board, train)
      .filter((e) => e.id !== def.id)
      .map((e) => e.id);
    expect(getTrainCycle(s.board, train)).toEqual([def.id, "stop", ...others]);
  });

  it("移動先がない列車は「停止」だけになる", () => {
    const s = createInitialSampleBoardState();
    const train = s.trains[TRAIN_IDS.inDepot]!;
    expect(getTrainCycle(s.board, train)).toEqual(["stop"]);
  });

  it("今の指示は、停止なら stop、進行なら進む予定のエッジになる", () => {
    const s = createInitialSampleBoardState();
    const train = s.trains[TRAIN_IDS.running]!;
    expect(getTrainOrder(s.board, train)).toBe(getIntendedEdge(s.board, train)!.id);
    train.control = { motion: "stop", selectedEdgeId: null };
    expect(getTrainOrder(s.board, train)).toBe("stop");
  });

  it("指示の説明は「停止」または「動作（行き先）」になる", () => {
    const s = createInitialSampleBoardState();
    expect(describeOrder(s.board, "stop")).toBe("停止");
    const entry = getMoveOptions(s.board, s.trains[TRAIN_IDS.atStation]!).find((e) => e.kind === "entry")!;
    expect(describeOrder(s.board, entry.id)).toMatch(/^入庫（.+）$/);
    expect(describeOrder(s.board, "NO-SUCH-EDGE")).toBe("—");
  });
});

describe("出庫予約の切り替え", () => {
  it("並びは「予約なし → 出庫先1 → 出庫先2 …」になる", () => {
    const s = createInitialSampleBoardState();
    const depot = depotOf(s);
    expect(getExitCycle(s.board, depot)).toEqual([null, ...getExitOptions(s.board, depot).map((e) => e.id)]);
  });
});

describe("進路の警告", () => {
  it("初期状態では警告は出ない", () => {
    expect(computeWarnings(createInitialSampleBoardState())).toEqual([]);
  });

  it("進む予定の先に停止中の列車がいると警告する", () => {
    const s = createInitialSampleBoardState();
    const edge = getIntendedEdge(s.board, s.trains[TRAIN_IDS.running]!)!;
    s.trains[TRAIN_IDS.atStation]!.placement = { where: "block", blockId: edge.to };
    s.trains[TRAIN_IDS.atStation]!.control = { motion: "stop", selectedEdgeId: null };
    expect(computeWarnings(s)).toContainEqual({
      edgeId: edge.id,
      text: `${TRAIN_IDS.running} の進路を、停止中の ${TRAIN_IDS.atStation} がふさいでいます。`,
    });
  });

  it("先の列車が進行中なら警告しない", () => {
    const s = createInitialSampleBoardState();
    const edge = getIntendedEdge(s.board, s.trains[TRAIN_IDS.running]!)!;
    s.trains[TRAIN_IDS.atStation]!.placement = { where: "block", blockId: edge.to };
    expect(computeWarnings(s).some((w) => w.edgeId === edge.id)).toBe(false);
  });

  it("出庫予約の出庫先に停止中の列車がいると警告する", () => {
    const s = createInitialSampleBoardState();
    const depot = depotOf(s);
    const exit = getExitOptions(s.board, depot)[0]!;
    depot.exitReservation = exit.id;
    s.trains[TRAIN_IDS.atStation]!.placement = { where: "block", blockId: exit.to };
    s.trains[TRAIN_IDS.atStation]!.control = { motion: "stop", selectedEdgeId: null };
    expect(computeWarnings(s)).toContainEqual({
      edgeId: exit.id,
      text: `${depot.name}の出庫先を、停止中の ${TRAIN_IDS.atStation} がふさいでいます。`,
    });
  });
});
