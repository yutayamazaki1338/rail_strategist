import { describe, expect, it } from "vitest";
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
