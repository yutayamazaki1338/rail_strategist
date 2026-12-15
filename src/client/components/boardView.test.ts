import { describe, expect, it } from "vitest";
import { buildClientGameView } from "../../server/engine/clientGameView";
import { collectTurnActions } from "../../shared/engine/turnActions";
import { COOP_NODE_IDS, COOP_TRAIN_IDS, createCoopGameState } from "../../shared/fixtures/coopGameState";
import { createInitialSampleBoardState } from "../../shared/fixtures/sampleBoardState";
import type { DepotNode } from "../../shared/types/board";
import type { CompanyId, GameState } from "../../shared/types/game";
import { COMPANY_IDS } from "../../shared/types/game";
import { DECK_KINDS } from "../../shared/types/passenger";
import type { Train } from "../../shared/types/train";
import { canOperateTrain, canReserveExit, fromClientGameView, fromGameState, isHiddenBorder } from "./boardView";

const newState = (): GameState => createCoopGameState({ gameId: "room-1", now: 0, seed: 1 });
const T = COOP_TRAIN_IDS;
const N = COOP_NODE_IDS;

/** 列車を指定のブロックに置く。 */
function place(state: GameState, trainId: string, blockId: string) {
  state.trains[trainId]!.placement = { where: "block", blockId };
}

describe("fromClientGameView（協力プレイの公開状態）", () => {
  it.each(COMPANY_IDS)("%s社：受信した範囲だけを表示データにし、秘匿情報を持たない", (company) => {
    const state = newState();
    const view = buildClientGameView(state, company);
    const snapshot = structuredClone(view);
    const display = fromClientGameView(view);

    expect(display.viewer).toBe(company);
    expect(Object.keys(display.board.stations)).toHaveLength(5);
    expect(Object.values(display.board.stations).every((s) => s.company === company)).toBe(true);
    expect(display.board.nodes["X-BORDER-B"]).toBeDefined();
    expect(display.board.nodes["X-BORDER-G"]).toBeDefined();
    expect(Object.values(display.board.nodes).every((n) => n.company === company || n.id.startsWith("X-BORDER"))).toBe(true);
    expect(display.deckCounts).toEqual(view.deckCounts);
    expect(display.request).toEqual(view.request);
    expect(display.score).toEqual(view.score);
    expect(display).not.toHaveProperty("decks");
    expect(display).not.toHaveProperty("rngState");
    expect(display).not.toHaveProperty("turnLogs");

    // 入力は変更されず、結果は入力と参照を共有しない
    expect(view).toEqual(snapshot);
    expect(display.board).not.toBe(view.board);
    expect(display.trains).not.toBe(view.trains);
  });
});

describe("fromGameState（ソロ・Bot 相手の確定状態）", () => {
  it("盤面と列車は全体を表示し、山札は指定会社の枚数だけ、要請は指定会社のものにする", () => {
    const state = newState();
    const snapshot = structuredClone(state);
    const display = fromGameState(state, "B");

    expect(display.viewer).toBe("B");
    expect(display.board).toEqual(state.board);
    expect(display.trains).toEqual(state.trains);
    for (const kind of DECK_KINDS) {
      expect(display.deckCounts[kind]).toEqual({
        drawPile: state.decks.B[kind].drawPile.length,
        discardPile: state.decks.B[kind].discardPile.length,
      });
    }
    expect(display.request).toEqual(state.requests.B);
    expect(display.lastResolution).toBeNull();
    expect(display).not.toHaveProperty("decks");
    expect(display).not.toHaveProperty("rngState");
    expect(display).not.toHaveProperty("turnLogs");

    expect(state).toEqual(snapshot);
    expect(display.board).not.toBe(state.board);
  });

  it("チュートリアルの盤面からも変換できる", () => {
    const display = fromGameState(createInitialSampleBoardState(), "A");
    expect(display.viewer).toBe("A");
    expect(Object.keys(display.deckCounts).sort()).toEqual([...DECK_KINDS].sort());
  });
});

describe("操作権（位置の管轄会社で判定）", () => {
  it("自社のブロックの列車は操作でき、相手のブロックの列車は操作できない", () => {
    const state = newState();
    expect(canOperateTrain(state, state.trains[T.aRunning]!, "A")).toBe(true);
    expect(canOperateTrain(state, state.trains[T.aRunning]!, "B")).toBe(false);
    expect(canOperateTrain(state, state.trains[T.bRunning]!, "B")).toBe(true);
    expect(canOperateTrain(state, state.trains[T.bRunning]!, "A")).toBe(false);
  });

  it("所有会社ではなく現在位置の管轄で決まる", () => {
    const state = newState();
    place(state, T.bRunning, N.aStart);
    expect(canOperateTrain(state, state.trains[T.bRunning]!, "A")).toBe(true);
    expect(canOperateTrain(state, state.trains[T.bRunning]!, "B")).toBe(false);
  });

  it("直通境界の列車は受け取る側だけが操作できる（青線境界はB社、緑線境界はA社）", () => {
    const state = newState();
    place(state, T.aRunning, "X-BORDER-B");
    expect(canOperateTrain(state, state.trains[T.aRunning]!, "B")).toBe(true);
    expect(canOperateTrain(state, state.trains[T.aRunning]!, "A")).toBe(false);
    place(state, T.bRunning, "X-BORDER-G");
    expect(canOperateTrain(state, state.trains[T.bRunning]!, "A")).toBe(true);
    expect(canOperateTrain(state, state.trains[T.bRunning]!, "B")).toBe(false);
  });

  it("拠点内の編成と王宮列車は、列車としては操作できない", () => {
    const state = newState();
    expect(canOperateTrain(state, state.trains[T.aStored]!, "A")).toBe(false);
    const royal = { ...state.trains[T.aRunning]!, kind: "royal", owner: "special" } as unknown as Train;
    expect(canOperateTrain(state, royal, "A")).toBe(false);
  });

  it("出庫予約は自社の車両基地だけできる", () => {
    const state = newState();
    const depotA = state.board.nodes[N.aDepot] as DepotNode;
    const depotB = state.board.nodes[N.bDepot] as DepotNode;
    expect(canReserveExit(depotA, "A")).toBe(true);
    expect(canReserveExit(depotA, "B")).toBe(false);
    expect(canReserveExit(depotB, "B")).toBe(true);
  });

  it("相手管轄の直通境界だけが「状態非公開」になる", () => {
    const { board } = newState();
    expect(isHiddenBorder(board.nodes["X-BORDER-B"]!, "A")).toBe(true);
    expect(isHiddenBorder(board.nodes["X-BORDER-G"]!, "A")).toBe(false);
    expect(isHiddenBorder(board.nodes["X-BORDER-G"]!, "B")).toBe(true);
    expect(isHiddenBorder(board.nodes[N.aStart]!, "B")).toBe(false);
  });
});

describe("collectTurnActions に公開状態を渡す", () => {
  const viewOf = (state: GameState, company: CompanyId) => fromClientGameView(buildClientGameView(state, company));

  it("A社の公開状態からは、A社の列車と出庫予約できるA社の拠点だけを取り出す", () => {
    const state = newState();
    const actions = collectTurnActions(viewOf(state, "A"), "A");
    expect(Object.keys(actions.trains)).toEqual([T.aRunning]);
    expect(actions.exitReservations).toHaveProperty(N.aDepot);
    for (const id of Object.keys(actions.exitReservations)) {
      expect(state.board.nodes[id]!.company).toBe("A");
    }
    // 元の状態から取り出した結果と同じ
    expect(actions).toEqual(collectTurnActions(state, "A"));
  });

  it("受け取った境界上の列車は、受け取る側の操作として取り出し、送る側からは取り出さない", () => {
    const state = newState();
    place(state, T.bRunning, "X-BORDER-G");
    const forA = collectTurnActions(viewOf(state, "A"), "A");
    expect(Object.keys(forA.trains).sort()).toEqual([T.aRunning, T.bRunning]);
    const forB = collectTurnActions(viewOf(state, "B"), "B");
    expect(Object.keys(forB.trains)).toEqual([]);
  });

  it("入力を変更せず、ソロの状態での結果も従来どおり", () => {
    const state = newState();
    const display = viewOf(state, "B");
    const snapshot = structuredClone(display);
    collectTurnActions(display, "B");
    expect(display).toEqual(snapshot);

    const solo = createInitialSampleBoardState();
    expect(collectTurnActions(solo, "B")).toEqual({ turn: 1, trains: {}, exitReservations: {} });
  });
});
