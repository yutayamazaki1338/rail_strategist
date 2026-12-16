import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createFullBoard } from "../board/fullBoard";
import type { CargoBaseNode, DepotNode, NodeId } from "../types/board";
import type { GameState } from "../types/game";
import type { FreightTrain, RoyalTrain, Train } from "../types/train";
import { createPresetGameState } from "./createPresetGameState";
import { getMoveOptions, resolveSampleTurn } from "./resolveSampleTurn";
import { assignRoyalRoutes, computeSpawnCountdowns, departSpecialTrains } from "./specialTrains";
import { validatePreset } from "./validatePreset";

const NOW = 0;

const preset = (() => {
  const raw = JSON.parse(readFileSync(new URL("../../../config/presets/normal.json", import.meta.url), "utf8"));
  const result = validatePreset(raw, createFullBoard());
  if (!result.ok) throw new Error(result.errors.join(String.fromCharCode(10)));
  return result.preset;
})();

const initialState = (): GameState => createPresetGameState(preset, { gameId: "g", now: NOW, seed: 1, mode: "multi" });

const freightOf = (s: GameState): FreightTrain[] => Object.values(s.trains).filter((t): t is FreightTrain => t.kind === "freight");
const royalOf = (s: GameState): RoyalTrain[] => Object.values(s.trains).filter((t): t is RoyalTrain => t.kind === "royal");
const countdown = (s: GameState, kind: "freight" | "royal") => s.countdowns.find((c) => c.kind === kind)!.nextTurn;
const blockOf = (t: Train) => (t.placement.where === "block" ? t.placement.blockId : null);

/** 操作なしで、状態のターンが target になるまで1ターンずつ解決する（各ターンの状態を記録する）。 */
function runUntil(target: number, from: GameState = initialState()): Map<number, GameState> {
  const states = new Map<number, GameState>([[from.turnState.turn, from]]);
  let state = from;
  while (state.turnState.turn < target) {
    state = resolveSampleTurn(state, undefined, NOW).state;
    states.set(state.turnState.turn, state);
  }
  return states;
}

describe("次回の発車予定（運行画面の残りターン）", () => {
  it("貨物列車は第5・第15ターン、王宮列車は第10ターンを次回予定にし、最後の予定を処理した後は予定が消える", () => {
    const schedule = initialState().specialSchedule!;
    expect(computeSpawnCountdowns(schedule, 1)).toEqual([
      { kind: "freight", nextTurn: 5 },
      { kind: "royal", nextTurn: 10 },
    ]);
    const states = runUntil(16);
    // 初期状態から次回予定が出ている
    expect(countdown(states.get(1)!, "freight")).toBe(5);
    expect(countdown(states.get(1)!, "royal")).toBe(10);
    // 第5ターンの発車後は第15ターン、第15ターンの発車後は予定なし
    expect(countdown(states.get(5)!, "freight")).toBe(15);
    expect(countdown(states.get(10)!, "royal")).toBeNull();
    expect(countdown(states.get(15)!, "freight")).toBeNull();
    // 発車前のターンは変わらない
    for (const t of [2, 3, 4]) expect(countdown(states.get(t)!, "freight")).toBe(5);
    for (const t of [2, 5, 9]) expect(countdown(states.get(t)!, "royal")).toBe(10);
  });
});

describe("指定ターンの発車（早発・遅発なし、二重処理なし）", () => {
  const states = runUntil(18);
  const at = (turn: number) => states.get(turn)!;

  it("貨物列車は第5ターンの操作開始時点で2編成が発生し、第4ターンまでは発車しない", () => {
    for (const t of [1, 2, 3, 4]) expect(freightOf(at(t)), `第${t}ターン`).toHaveLength(0);
    expect(freightOf(at(5)).map((f) => f.id)).toEqual(["F-01", "F-02"]);
    for (const f of freightOf(at(5))) {
      expect(f).toMatchObject({ owner: "A", originId: "A-CARGO", destinationId: "B-CARGO", spawnedTurn: 5, deliveredTurn: null });
    }
    expect(at(5).vehicleStock).toEqual({ royal: 2, freight: 2 });
  });

  it("貨物列車は1ターン1編成ずつ出庫し、1編成目は発車と同時に青線（東行き）の出庫先に出る", () => {
    const [first, second] = freightOf(at(5));
    expect(first!.placement).toEqual({ where: "block", blockId: "A-ASH-B" });
    expect(first!.control).toEqual({ motion: "go", selectedEdgeId: null });
    // 2編成目は積み込み基地のプールで待ち、次のターン（先行列車が進んで出庫先が空いた後）に出る
    expect(second!.placement).toEqual({ where: "facility", facilityId: "A-CARGO" });
    expect((at(5).board.nodes["A-CARGO"] as CargoBaseNode).pendingFreightIds).toEqual(["F-02"]);
    expect(at(6).trains["F-02"]!.placement).toEqual({ where: "block", blockId: "A-ASH-B" });
    expect((at(6).board.nodes["A-CARGO"] as CargoBaseNode).pendingFreightIds).toEqual([]);
  });

  it("王宮列車は第10ターンの操作開始時点で2編成が出現し、第9ターンまでは出現しない", () => {
    for (const t of [5, 8, 9]) expect(royalOf(at(t)), `第${t}ターン`).toHaveLength(0);
    expect(royalOf(at(10)).map((r) => [r.id, blockOf(r), r.destinationId])).toEqual([
      ["R-01", "A-FLI-B-MAIN", "B-DEPOT"],
      ["R-02", "B-RAV-G-MAIN", "A-DEPOT"],
    ]);
    for (const r of royalOf(at(10))) expect(r.control).toEqual({ motion: "go", selectedEdgeId: null });
    expect(at(10).vehicleStock).toEqual({ royal: 0, freight: 2 });
  });

  it("王宮列車は出現した次のターンから進み、同じ予定で追加の王宮列車は出ない", () => {
    expect(royalOf(at(11))).toHaveLength(2);
    expect(blockOf(at(11).trains["R-01"]!)).not.toBe("A-FLI-B-MAIN");
    for (const t of [11, 14, 18]) expect(royalOf(at(t)), `第${t}ターン`).toHaveLength(2);
  });

  it("貨物列車の2回目は第15ターンの操作開始時点で、B社の積み込み基地から緑線（西行き）に出る", () => {
    for (const t of [10, 14]) expect(freightOf(at(t)).map((f) => f.id), `第${t}ターン`).toEqual(["F-01", "F-02"]);
    const second = freightOf(at(15)).filter((f) => f.spawnedTurn === 15);
    expect(second.map((f) => f.id)).toEqual(["F-03", "F-04"]);
    for (const f of second) expect(f).toMatchObject({ owner: "B", originId: "B-CARGO", destinationId: "A-CARGO" });
    expect(blockOf(at(15).trains["F-03"]!)).toBe("B-THO-G");
    expect(at(15).vehicleStock).toEqual({ royal: 0, freight: 0 });
    // 第15ターン以降に編成が増えない（二重処理なし）
    for (const t of [16, 17, 18]) expect(freightOf(at(t)), `第${t}ターン`).toHaveLength(4);
    expect(at(18).specialSchedule).toEqual({ freight: [], royal: [] });
  });
});

describe("departSpecialTrains（発車先が占有されている場合・ストック）", () => {
  /** 基地の編成を指定ブロックへ停止状態で置く（発車先をふさぐ）。 */
  function blockWith(state: GameState, trainId: string, blockId: NodeId): void {
    const train = state.trains[trainId]!;
    const depot = state.board.nodes[`${train.owner}-DEPOT`] as DepotNode;
    depot.storedTrainIds = depot.storedTrainIds.filter((id) => id !== trainId);
    train.placement = { where: "block", blockId };
    train.control = { motion: "stop", selectedEdgeId: null };
  }

  it("王宮列車の出現位置が占有されていれば出現せず予定を残し、空いたターンに出現する", () => {
    const state = initialState();
    state.turnState.turn = 10;
    blockWith(state, "A-L01", "A-FLI-B-MAIN");
    departSpecialTrains(state);
    // B社側だけ出現し、A社側の予定は残る（ストックも減らない）
    expect(royalOf(state).map((r) => r.id)).toEqual(["R-01"]);
    expect(blockOf(state.trains["R-01"]!)).toBe("B-RAV-G-MAIN");
    expect(state.specialSchedule!.royal).toHaveLength(1);
    expect(state.vehicleStock!.royal).toBe(1);
    expect(computeSpawnCountdowns(state.specialSchedule!, 10)[1]).toEqual({ kind: "royal", nextTurn: 11 });

    state.turnState.turn = 11;
    state.trains["A-L01"]!.placement = { where: "block", blockId: "A-FLI-B-SIDING" };
    departSpecialTrains(state);
    expect(royalOf(state).map((r) => [r.id, blockOf(r)])).toEqual([
      ["R-01", "B-RAV-G-MAIN"],
      ["R-02", "A-FLI-B-MAIN"],
    ]);
    expect(state.specialSchedule!.royal).toEqual([]);
    expect(state.vehicleStock!.royal).toBe(0);
    // 同じ予定を再び処理しても増えない
    departSpecialTrains(state);
    expect(royalOf(state)).toHaveLength(2);
  });

  it("貨物列車の出庫先が占有されていれば、プールに残り、空いたターンに1編成ずつ出庫する", () => {
    const state = initialState();
    state.turnState.turn = 5;
    blockWith(state, "A-L01", "A-ASH-B");
    departSpecialTrains(state);
    expect(freightOf(state).map((f) => f.placement)).toEqual([
      { where: "facility", facilityId: "A-CARGO" },
      { where: "facility", facilityId: "A-CARGO" },
    ]);
    expect(state.specialSchedule!.freight).toHaveLength(1); // 第15ターンの予定だけが残る

    state.turnState.turn = 6;
    state.trains["A-L01"]!.placement = { where: "block", blockId: "A-ASH-G" };
    departSpecialTrains(state);
    expect(blockOf(state.trains["F-01"]!)).toBe("A-ASH-B");
    expect(state.trains["F-02"]!.placement).toEqual({ where: "facility", facilityId: "A-CARGO" });
    // 出庫先がふさがったままなら、2編成目は出庫しない（1ターン1編成）
    departSpecialTrains(state);
    expect(state.trains["F-02"]!.placement.where).toBe("facility");
    expect((state.board.nodes["A-CARGO"] as CargoBaseNode).pendingFreightIds).toEqual(["F-02"]);
  });

  it("未登場ストックを超える編成は発生させない", () => {
    const state = initialState();
    state.turnState.turn = 5;
    state.vehicleStock!.freight = 1;
    departSpecialTrains(state);
    expect(freightOf(state)).toHaveLength(1);
    expect(state.vehicleStock!.freight).toBe(0);
    expect(state.specialSchedule!.freight).toHaveLength(1); // 処理済みの第5ターンの予定は取り除く
  });

  it("予定がない状態・ストックがない状態では何もしない", () => {
    const state = initialState();
    delete state.specialSchedule;
    expect(departSpecialTrains(state)).toEqual([]);
    const noStock = initialState();
    delete noStock.vehicleStock;
    expect(departSpecialTrains(noStock)).toEqual([]);
  });
});

describe("王宮列車の自動進行", () => {
  it("目的地の車両基地への最短経路で進み、入庫すると盤面から消える（他社の基地へも入れる）", () => {
    const states = runUntil(40, (() => {
      const s = initialState();
      s.turnState.totalTurns = 40;
      return s;
    })());
    const arrived = [...states.values()].find((s) => royalOf(s).every((r) => r.placement.where === "offBoard") && royalOf(s).length === 2);
    expect(arrived, "2編成とも目的地へ到着する").toBeDefined();
    // 到着した基地に王宮列車は格納されない（在庫に加えない）
    for (const id of ["A-DEPOT", "B-DEPOT"]) {
      expect((arrived!.board.nodes[id] as DepotNode).storedTrainIds.some((t) => t.startsWith("R-"))).toBe(false);
    }
  });

  it("assignRoyalRoutes は目的地が分かる王宮列車だけ、移動候補のエッジを選ぶ", () => {
    const state = initialState();
    state.turnState.turn = 10;
    departSpecialTrains(state);
    assignRoyalRoutes(state, getMoveOptions);
    for (const r of royalOf(state)) {
      expect(r.control.motion).toBe("go");
      expect(getMoveOptions(state.board, r).some((e) => e.id === r.control.selectedEdgeId)).toBe(true);
    }
    // 目的地を持たない王宮列車は既定の移動先（選択なし）に任せる
    delete (state.trains["R-01"] as RoyalTrain).destinationId;
    state.trains["R-01"]!.control = { motion: "go", selectedEdgeId: null };
    assignRoyalRoutes(state, getMoveOptions);
    expect(state.trains["R-01"]!.control.selectedEdgeId).toBeNull();
  });
});
