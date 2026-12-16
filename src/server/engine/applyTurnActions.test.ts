import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createFullBoard } from "../../shared/board/fullBoard";
import { createPresetGameState } from "../../shared/engine/createPresetGameState";
import { validatePreset } from "../../shared/engine/validatePreset";
import { createInitialSampleBoardState, NODE_IDS, TRAIN_IDS } from "../../shared/fixtures/sampleBoardState";
import { getExitOptions, getMoveOptions, resolveSampleTurn } from "../../shared/engine/resolveSampleTurn";
import { collectTurnActions } from "../../shared/engine/turnActions";
import type { TurnActions } from "../../shared/messages/protocol";
import type { DepotNode, TerminalGarageNode } from "../../shared/types/board";
import { buildExitReservation } from "../../shared/types/board";
import type { GameState } from "../../shared/types/game";
import { applyTurnActions, TurnActionError } from "./applyTurnActions";

/** 通常プリセットの検証済みの設定（全盤面の初期状態を作るのに使う）。 */
const preset = (() => {
  const raw = JSON.parse(readFileSync(new URL("../../../config/presets/normal.json", import.meta.url), "utf8"));
  const result = validatePreset(raw, createFullBoard());
  if (!result.ok) throw new Error(result.errors.join("\n"));
  return result.preset;
})();

const depotOf = (s: GameState) => s.board.nodes[NODE_IDS.depot] as DepotNode;

/** 初期状態の自社の操作（何も変えていない状態）。 */
const baseActions = (s: GameState): TurnActions => collectTurnActions(s, "A");

describe("collectTurnActions", () => {
  it("自社ブロック上の列車と、自社の出庫予約できる拠点の状態を集める（拠点内の編成は含めない）", () => {
    const s = createInitialSampleBoardState();
    const actions = collectTurnActions(s, "A");
    expect(actions.turn).toBe(1);
    expect(Object.keys(actions.trains).sort()).toEqual(
      [TRAIN_IDS.running, TRAIN_IDS.atStation, TRAIN_IDS.holdingYellow].sort(),
    );
    expect(actions.exitReservations).toEqual({ [NODE_IDS.depot]: [] });
  });

  it("他社の操作は集めない", () => {
    expect(collectTurnActions(createInitialSampleBoardState(), "B")).toEqual({ turn: 1, trains: {}, exitReservations: {} });
  });
});

describe("applyTurnActions", () => {
  it("下書きから取り出した操作を反映し、入力の状態は変更しない", () => {
    const s = createInitialSampleBoardState();
    const before = structuredClone(s);

    const draft = structuredClone(s);
    draft.trains[TRAIN_IDS.atStation]!.control = { motion: "stop", selectedEdgeId: null };
    const exit = getExitOptions(draft.board, depotOf(draft))[0]!;
    depotOf(draft).exitReservation = buildExitReservation(draft.board, [exit.id]);

    const next = applyTurnActions(s, collectTurnActions(draft, "A"), "A");
    expect(next.trains[TRAIN_IDS.atStation]?.control).toEqual({ motion: "stop", selectedEdgeId: null });
    expect(depotOf(next).exitReservation).toEqual(buildExitReservation(next.board, [exit.id]));
    expect(s).toEqual(before);
  });

  it("移動候補のエッジを選べる", () => {
    const s = createInitialSampleBoardState();
    const edge = getMoveOptions(s.board, s.trains[TRAIN_IDS.atStation]!).at(-1)!;
    const actions = baseActions(s);
    actions.trains[TRAIN_IDS.atStation] = { motion: "go", selectedEdgeId: edge.id };
    expect(applyTurnActions(s, actions, "A").trains[TRAIN_IDS.atStation]?.control.selectedEdgeId).toBe(edge.id);
  });

  it("含まれない列車は前ターンの状態を引き継ぐ", () => {
    const s = createInitialSampleBoardState();
    s.trains[TRAIN_IDS.running]!.control = { motion: "stop", selectedEdgeId: null };
    const next = applyTurnActions(s, { turn: 1, trains: {}, exitReservations: {} }, "A");
    expect(next.trains[TRAIN_IDS.running]?.control).toEqual({ motion: "stop", selectedEdgeId: null });
  });

  describe("不正な操作は拒否する", () => {
    const rejects = (mutate: (s: GameState, a: TurnActions) => void, company: "A" | "B" = "A") => {
      const s = createInitialSampleBoardState();
      const actions = baseActions(s);
      mutate(s, actions);
      expect(() => applyTurnActions(s, actions, company)).toThrow(TurnActionError);
    };

    it("現在と違うターンの操作", () => rejects((_, a) => (a.turn = 2)));
    it("終了したゲームへの操作", () => rejects((s) => (s.status = "finished")));
    it("存在しない列車", () => rejects((_, a) => (a.trains["NO-SUCH-TRAIN"] = { motion: "go", selectedEdgeId: null })));
    it("移動候補にないエッジ", () =>
      rejects((_, a) => (a.trains[TRAIN_IDS.running] = { motion: "go", selectedEdgeId: "NO-SUCH-EDGE" })));
    it("拠点内の編成", () => rejects((_, a) => (a.trains[TRAIN_IDS.inDepot] = { motion: "go", selectedEdgeId: null })));
    it("操作対象外の列車（王宮列車）", () =>
      rejects((s) => {
        (s.trains[TRAIN_IDS.running] as { kind: string }).kind = "royal";
      }));
    it("他社の列車・拠点", () => rejects(() => {}, "B"));
    it("出庫候補にないエッジの予約", () => rejects((_, a) => (a.exitReservations[NODE_IDS.depot] = ["NO-SUCH-EDGE"])));
    it("出庫予約できない拠点", () => rejects((_, a) => (a.exitReservations[NODE_IDS.wisterGreen] = [])));
    it("同じ方向（路線）への重複した予約", () =>
      rejects((s, a) => {
        const [first] = getExitOptions(s.board, depotOf(s));
        a.exitReservations[NODE_IDS.depot] = [first!.id, first!.id];
      }));
    it("配列でない出庫予約", () =>
      rejects((_, a) => ((a.exitReservations as Record<string, unknown>)[NODE_IDS.depot] = "E-OUT-X")));
  });
});

describe("車両基地の上下線の出庫予約（docs/17 3章）", () => {
  const exitOf = (s: GameState, line: "green" | "blue") => getExitOptions(s.board, depotOf(s)).find((e) => e.line === line)!;

  it("緑線・青線の予約を1回の操作に含められ、サーバーが両方を保持する", () => {
    const s = createInitialSampleBoardState();
    const green = exitOf(s, "green");
    const blue = exitOf(s, "blue");
    const actions = baseActions(s);
    actions.exitReservations[NODE_IDS.depot] = [green.id, blue.id];
    const next = applyTurnActions(s, actions, "A");
    expect(depotOf(next).exitReservation).toEqual({ green: green.id, blue: blue.id });
    // 送り直した内容が、そのまま集めた操作に戻る
    expect(collectTurnActions(next, "A").exitReservations[NODE_IDS.depot]).toEqual([green.id, blue.id]);
  });

  it("片方向だけの予約と、予約なしの操作が成立し、空配列で全解除できる", () => {
    const s = createInitialSampleBoardState();
    const green = exitOf(s, "green");
    const actions = baseActions(s);
    actions.exitReservations[NODE_IDS.depot] = [green.id];
    const one = applyTurnActions(s, actions, "A");
    expect(depotOf(one).exitReservation).toEqual({ green: green.id, blue: null });
    expect(applyTurnActions(s, baseActions(s), "A")).toEqual(s);
    actions.exitReservations[NODE_IDS.depot] = [];
    expect(depotOf(applyTurnActions(one, { ...actions, turn: one.turnState.turn }, "A")).exitReservation).toEqual({ green: null, blue: null });
  });

  it("同じ方向を2つのエッジで予約すること・他社拠点の予約は拒否され、状態は変わらない", () => {
    const full = createPresetGameState(preset, { gameId: "g", now: 0, seed: 1, mode: "multi" });
    // 終点車庫は同じ方向（青線）に本線と待避線の2つの出庫先を持つ。同じ方向を2件予約することはできない
    const sameLine = getExitOptions(full.board, full.board.nodes["A-GARAGE"] as TerminalGarageNode);
    expect(new Set(sameLine.map((e) => e.line)).size).toBe(1);
    expect(sameLine.length).toBeGreaterThan(1);
    const before = structuredClone(full);
    const dup: TurnActions = { turn: 1, trains: {}, exitReservations: { "A-GARAGE": [sameLine[0]!.id, sameLine[1]!.id] } };
    expect(() => applyTurnActions(full, dup, "A")).toThrow("重複");
    const foreign: TurnActions = { turn: 1, trains: {}, exitReservations: { "B-DEPOT": [] } };
    expect(() => applyTurnActions(full, foreign, "A")).toThrow("他社");
    expect(full).toEqual(before);
  });

  it("接続されていない出庫先（他の拠点の出庫エッジ）の予約を拒否する", () => {
    const full = createPresetGameState(preset, { gameId: "g", now: 0, seed: 1, mode: "multi" });
    const foreignEdge = getExitOptions(full.board, full.board.nodes["B-DEPOT"] as DepotNode)[0]!;
    const actions: TurnActions = { turn: 1, trains: {}, exitReservations: { "A-DEPOT": [foreignEdge.id] } };
    expect(() => applyTurnActions(full, actions, "A")).toThrow("出庫できません");
  });

  it("送った両方向の予約がターン解決で2編成の出庫になり、閉塞した方向は基地に残る", () => {
    const full = createPresetGameState(preset, { gameId: "g", now: 0, seed: 1, mode: "multi" });
    const actions: TurnActions = {
      turn: 1,
      trains: {},
      exitReservations: { "A-DEPOT": ["E-OUT-A-DEPOT-A-FW-G2", "E-OUT-A-DEPOT-A-WIS-B"] },
    };
    const applied = applyTurnActions(full, actions, "A");
    const { state } = resolveSampleTurn(applied, undefined, 0);
    expect(state.trains["A-L01"]!.placement).toEqual({ where: "block", blockId: "A-FW-G2" });
    expect(state.trains["A-L02"]!.placement).toEqual({ where: "block", blockId: "A-WIS-B" });
    expect((state.board.nodes["A-DEPOT"] as DepotNode).storedTrainIds).toHaveLength(16);

    // 青線の出庫先を停止中の列車がふさいでいれば、緑線の編成だけが出庫する
    const blocked = structuredClone(applied);
    const depot = blocked.board.nodes["A-DEPOT"] as DepotNode;
    depot.storedTrainIds = depot.storedTrainIds.filter((id) => id !== "A-L03");
    blocked.trains["A-L03"]!.placement = { where: "block", blockId: "A-WIS-B" };
    blocked.trains["A-L03"]!.control = { motion: "stop", selectedEdgeId: null };
    const result = resolveSampleTurn(blocked, undefined, 0).state;
    expect(result.trains["A-L01"]!.placement).toEqual({ where: "block", blockId: "A-FW-G2" });
    expect(result.trains["A-L02"]!.placement).toEqual({ where: "facility", facilityId: "A-DEPOT" });
  });

  it("終点車庫の1件の予約が成立する", () => {
    const full = createPresetGameState(preset, { gameId: "g", now: 0, seed: 1, mode: "multi" });
    const garage = full.board.nodes["A-GARAGE"] as TerminalGarageNode;
    const edge = getExitOptions(full.board, garage)[0]!;
    const actions: TurnActions = { turn: 1, trains: {}, exitReservations: { "A-GARAGE": [edge.id] } };
    const next = applyTurnActions(full, actions, "A");
    expect((next.board.nodes["A-GARAGE"] as TerminalGarageNode).exitReservation[edge.line]).toBe(edge.id);
  });
});

describe("他社所有の編成の入庫制限（docs/17 2章）", () => {
  /** B社所有の編成を、A社の基地へ入庫できるブロック（A-WIS-G）に置いた全盤面の状態。 */
  function foreignTrainState(): GameState {
    const state = createPresetGameState(preset, { gameId: "g", now: 0, seed: 1, mode: "multi" });
    const depot = state.board.nodes["B-DEPOT"] as DepotNode;
    depot.storedTrainIds = depot.storedTrainIds.filter((id) => id !== "B-L01");
    state.trains["B-L01"]!.placement = { where: "block", blockId: "A-WIS-G" };
    state.trains["B-L01"]!.control = { motion: "go", selectedEdgeId: null };
    return state;
  }

  it("操作データで他社の基地への入庫エッジを直接指定しても拒否される（協力プレイでは直通後の編成を受け取った会社が操作する）", () => {
    const state = foreignTrainState();
    const entry = Object.values(state.board.edges).find((e) => e.kind === "entry" && e.from === "A-WIS-G" && e.to === "A-DEPOT")!;
    const actions: TurnActions = { turn: 1, trains: { "B-L01": { motion: "go", selectedEdgeId: entry.id } }, exitReservations: {} };
    expect(() => applyTurnActions(state, actions, "A")).toThrow(TurnActionError);
  });

  it("自社所有の編成なら同じ入庫エッジを指定できる", () => {
    const state = foreignTrainState();
    state.trains["B-L01"]!.owner = "A";
    const entry = Object.values(state.board.edges).find((e) => e.kind === "entry" && e.from === "A-WIS-G" && e.to === "A-DEPOT")!;
    const actions: TurnActions = { turn: 1, trains: { "B-L01": { motion: "go", selectedEdgeId: entry.id } }, exitReservations: {} };
    expect(applyTurnActions(state, actions, "A").trains["B-L01"]?.control.selectedEdgeId).toBe(entry.id);
  });
});
