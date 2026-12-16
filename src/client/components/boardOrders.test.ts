import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createFullBoard } from "../../shared/board/fullBoard";
import { validatePreset } from "../../shared/engine/validatePreset";
import type { DepotNode } from "../../shared/types/board";
import type { FacilityNode } from "../../shared/types/board";
import { buildExitReservation } from "../../shared/types/board";
import type { GameState } from "../../shared/types/game";
import { createPresetGameState } from "../../shared/engine/createPresetGameState";
import { getDefaultEdge, getExitOptions, getIntendedEdge, getMoveOptions, getReservedExitEdges } from "../../shared/engine/resolveSampleTurn";
import { buildClientGameView } from "../../server/engine/clientGameView";
import { COOP_NODE_IDS, COOP_TRAIN_IDS, createCoopGameState } from "../../shared/fixtures/coopGameState";
import { NODE_IDS, TRAIN_IDS, createInitialSampleBoardState } from "../../shared/fixtures/sampleBoardState";
import { fromClientGameView } from "./boardView";
import { computeWarnings, describeOrder, getExitCycle, getExitLines, getTrainCycle, getTrainOrder } from "./boardOrders";

const depotOf = (s: GameState) => s.board.nodes[NODE_IDS.depot] as DepotNode;

/** 通常プリセット（検証済み）。終点車庫など全盤面の拠点の確認に使う。 */
const preset = (() => {
  const raw = JSON.parse(readFileSync(new URL("../../../config/presets/normal.json", import.meta.url), "utf8"));
  const result = validatePreset(raw, createFullBoard());
  if (!result.ok) throw new Error(result.errors.join("\n"));
  return result.preset;
})();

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
  it("車両基地は緑線・青線の2方向で出庫でき、並びは方向ごとに「予約なし → その方向の出庫先」になる", () => {
    const s = createInitialSampleBoardState();
    const depot = depotOf(s);
    expect(getExitLines(s.board, depot)).toEqual(["green", "blue"]);
    for (const line of ["green", "blue"] as const) {
      const edges = getExitOptions(s.board, depot).filter((e) => e.line === line);
      expect(edges.length).toBeGreaterThan(0);
      expect(getExitCycle(s.board, depot, line)).toEqual([null, ...edges.map((e) => e.id)]);
    }
  });

  it("両方向を予約したあと、片方向だけ解除でき、もう一方の予約と矢印は残る", () => {
    const s = createInitialSampleBoardState();
    const depot = depotOf(s);
    const cycleLine = (line: "green" | "blue") => {
      const cycle = getExitCycle(s.board, depot, line);
      depot.exitReservation = { ...depot.exitReservation, [line]: cycle[(cycle.indexOf(depot.exitReservation[line]) + 1) % cycle.length] ?? null };
    };
    cycleLine("green");
    cycleLine("blue");
    const green = depot.exitReservation.green!;
    const blue = depot.exitReservation.blue!;
    expect(getReservedExitEdges(s.board, depot).map((e) => e.id)).toEqual([green, blue]);

    // 緑線をもう一度切り替えると（出庫先が1つなので）予約なしに戻り、青線の予約は残る
    cycleLine("green");
    expect(depot.exitReservation).toEqual({ green: null, blue });
    expect(getReservedExitEdges(s.board, depot).map((e) => e.id)).toEqual([blue]);
  });

  it("終点車庫は出庫できる方向のボタンだけを持つ", () => {
    const full = createPresetGameState(preset, { gameId: "g", now: 0, seed: 1, mode: "multi" });
    const garage = full.board.nodes["A-GARAGE"] as FacilityNode;
    expect(getExitLines(full.board, garage)).toEqual(["blue"]);
    expect(getExitCycle(full.board, garage, "green")).toEqual([null]);
  });

  it("両方向の予約の出庫先を停止中の列車がふさぐと、それぞれ警告する", () => {
    const s = createInitialSampleBoardState();
    const depot = depotOf(s);
    const [first, second] = getExitOptions(s.board, depot);
    depot.exitReservation = buildExitReservation(s.board, [first!.id, second!.id]);
    const blockers = [TRAIN_IDS.atStation, TRAIN_IDS.running];
    [first!, second!].forEach((edge, i) => {
      s.trains[blockers[i]!]!.placement = { where: "block", blockId: edge.to };
      s.trains[blockers[i]!]!.control = { motion: "stop", selectedEdgeId: null };
    });
    const edgeIds = computeWarnings(s).map((w) => w.edgeId);
    expect(edgeIds).toContain(first!.id);
    expect(edgeIds).toContain(second!.id);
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
    depot.exitReservation = buildExitReservation(s.board, [exit.id]);
    s.trains[TRAIN_IDS.atStation]!.placement = { where: "block", blockId: exit.to };
    s.trains[TRAIN_IDS.atStation]!.control = { motion: "stop", selectedEdgeId: null };
    expect(computeWarnings(s)).toContainEqual({
      edgeId: exit.id,
      text: `${depot.name}の出庫先を、停止中の ${TRAIN_IDS.atStation} がふさいでいます。`,
    });
  });
});

describe("担当会社別の公開盤面", () => {
  const stateWithBorderBlocker = () => {
    const state = createCoopGameState({ gameId: "room-1", now: 0, seed: 1 });
    const train = state.trains[COOP_TRAIN_IDS.aRunning]!;
    const toBorder = Object.values(state.board.edges).find((e) => e.from === COOP_NODE_IDS.aStart && e.to === "X-BORDER-B")!;
    train.control = { motion: "go", selectedEdgeId: toBorder.id };
    // B社の停止中の列車が、青線境界（B社が操作）にいる
    const blocker = state.trains[COOP_TRAIN_IDS.bRunning]!;
    blocker.placement = { where: "block", blockId: "X-BORDER-B" };
    blocker.control = { motion: "stop", selectedEdgeId: null };
    return { state, toBorder };
  };

  it("A社の公開盤面で、自社の列車の進行先に相手管轄の境界を選べる", () => {
    const { state, toBorder } = stateWithBorderBlocker();
    const view = fromClientGameView(buildClientGameView(state, "A"));
    const cycle = getTrainCycle(view.board, view.trains[COOP_TRAIN_IDS.aRunning]!);
    expect(cycle).toContain(toBorder.id);
  });

  it("相手管轄の境界の列車は公開データにないので、警告の根拠にしない（全体の状態では警告が出る）", () => {
    const { state, toBorder } = stateWithBorderBlocker();
    expect(computeWarnings(state).map((w) => w.edgeId)).toContain(toBorder.id);
    const view = fromClientGameView(buildClientGameView(state, "A"));
    expect(view.trains[COOP_TRAIN_IDS.bRunning]).toBeUndefined();
    expect(computeWarnings(view)).toEqual([]);
  });

  it("公開データにある停止中の列車がふさいでいれば警告する", () => {
    const { state, toBorder } = stateWithBorderBlocker();
    const view = fromClientGameView(buildClientGameView(state, "A"));
    // 公開データに停止中の列車が載っている場合（例：受け取り側として見える境界上の列車）は、全体の状態と同じく警告する
    view.trains[COOP_TRAIN_IDS.bRunning] = structuredClone(state.trains[COOP_TRAIN_IDS.bRunning]!);
    expect(computeWarnings(view).map((w) => w.edgeId)).toContain(toBorder.id);
  });
});
