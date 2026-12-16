import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createFullBoard } from "../../shared/board/fullBoard";
import { createPresetGameState } from "../../shared/engine/createPresetGameState";
import { validatePreset } from "../../shared/engine/validatePreset";
import { createInitialSampleBoardState, NODE_IDS, TRAIN_IDS } from "../../shared/fixtures/sampleBoardState";
import { getExitOptions, getMoveOptions } from "../../shared/engine/resolveSampleTurn";
import { collectTurnActions } from "../../shared/engine/turnActions";
import type { TurnActions } from "../../shared/messages/protocol";
import type { DepotNode } from "../../shared/types/board";
import type { GameState } from "../../shared/types/game";
import { applyTurnActions, TurnActionError } from "./applyTurnActions";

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
    expect(actions.exitReservations).toEqual({ [NODE_IDS.depot]: null });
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
    depotOf(draft).exitReservation = exit.id;

    const next = applyTurnActions(s, collectTurnActions(draft, "A"), "A");
    expect(next.trains[TRAIN_IDS.atStation]?.control).toEqual({ motion: "stop", selectedEdgeId: null });
    expect(depotOf(next).exitReservation).toBe(exit.id);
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
    it("出庫候補にないエッジの予約", () => rejects((_, a) => (a.exitReservations[NODE_IDS.depot] = "NO-SUCH-EDGE")));
    it("出庫予約できない拠点", () => rejects((_, a) => (a.exitReservations[NODE_IDS.wisterGreen] = null)));
  });
});

describe("他社所有の編成の入庫制限（docs/17 2章）", () => {
  const preset = (() => {
    const raw = JSON.parse(readFileSync(new URL("../../../config/presets/normal.json", import.meta.url), "utf8"));
    const result = validatePreset(raw, createFullBoard());
    if (!result.ok) throw new Error(result.errors.join("\n"));
    return result.preset;
  })();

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
