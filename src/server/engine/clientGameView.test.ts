import { describe, expect, it } from "vitest";
import { resolveSampleTurn } from "../../shared/engine/resolveSampleTurn";
import { COOP_NODE_IDS, COOP_TRAIN_IDS, createCoopGameState } from "../../shared/fixtures/coopGameState";
import { isBlock, isFacility } from "../../shared/types/board";
import type { CompanyId, GameState } from "../../shared/types/game";
import { COMPANY_IDS, getOtherCompany } from "../../shared/types/game";
import { DECK_KINDS } from "../../shared/types/passenger";
import type { FreightTrain, LocalTrain, RoyalTrain } from "../../shared/types/train";
import {
  HIDDEN_NODE_ID,
  buildClientBoard,
  buildClientGameView,
  buildClientTurnResolution,
  buildResolutionSummary,
  getVisibleNodeIds,
} from "./clientGameView";

const NOW = Date.UTC(2026, 0, 1, 0, 0, 0);
const makeState = (): GameState => createCoopGameState({ gameId: "room-1", now: NOW, seed: 42 });

/** 相手会社の内部情報のID（相手の内部ノード・駅・格納編成・カード）。受け取る側が知ってはいけないもの。 */
function foreignIds(state: GameState, viewer: CompanyId): string[] {
  const other = getOtherCompany(viewer);
  const nodes = Object.values(state.board.nodes)
    .filter((n) => n.company === other && !(isBlock(n) && n.location === "border"))
    .map((n) => n.id);
  const stations = Object.values(state.board.stations).filter((s) => s.company === other).map((s) => s.id);
  const cards = DECK_KINDS.flatMap((k) => state.decks[other][k].drawPile.map((c) => c.id));
  const stored = other === "A" ? COOP_TRAIN_IDS.aStored : COOP_TRAIN_IDS.bStored;
  return [...nodes, ...stations, ...cards, stored];
}

/** JSON 中に ID が文字列（値・キー）として現れないこと。 */
function expectNoLeak(payload: unknown, ids: string[]): void {
  const json = JSON.stringify(payload);
  for (const id of ids) expect(json, id).not.toContain(`"${id}"`);
  for (const word of ["rngState", "turnLogs", "\"drawPile\":[", "\"discardPile\":["]) expect(json, word).not.toContain(word);
}

describe("buildClientBoard / 公開範囲", () => {
  it.each(COMPANY_IDS)("%s社：自社の駅とノード、両社の境界のみ。エッジの両端は公開ノード", (viewer) => {
    const state = makeState();
    const board = buildClientBoard(state.board, viewer);
    const visible = getVisibleNodeIds(state.board, viewer);

    expect(Object.values(board.stations)).toHaveLength(5);
    expect(Object.values(board.stations).every((s) => s.company === viewer)).toBe(true);
    expect(new Set(Object.keys(board.nodes))).toEqual(visible);
    for (const node of Object.values(board.nodes)) {
      expect(node.company === viewer || (isBlock(node) && node.location === "border")).toBe(true);
    }
    expect(board.nodes["X-BORDER-G"]).toBeDefined();
    expect(board.nodes["X-BORDER-B"]).toBeDefined();
    for (const edge of Object.values(board.edges)) {
      expect(visible.has(edge.from) && visible.has(edge.to)).toBe(true);
    }
  });

  it("自社から相手の境界へ進む経路は残り、相手の内部へ至る経路は除く", () => {
    const state = makeState();
    const a = buildClientBoard(state.board, "A");
    const b = buildClientBoard(state.board, "B");
    const hasEdge = (board: typeof a, from: string, to: string) =>
      Object.values(board.edges).some((e) => e.from === from && e.to === to);
    expect(hasEdge(a, COOP_NODE_IDS.aStart, "X-BORDER-B")).toBe(true);
    expect(hasEdge(b, COOP_NODE_IDS.bStart, "X-BORDER-G")).toBe(true);
    expect(Object.values(a.edges).some((e) => e.from === "X-BORDER-B")).toBe(false);
    expect(Object.values(b.edges).some((e) => e.from === "X-BORDER-G")).toBe(false);
    // 受け取る側の境界からは自社の内部へ進める
    expect(Object.values(a.edges).some((e) => e.from === "X-BORDER-G")).toBe(true);
    expect(Object.values(b.edges).some((e) => e.from === "X-BORDER-B")).toBe(true);
  });

  it("特殊拠点は自社のものだけ", () => {
    const board = buildClientBoard(makeState().board, "A");
    const facilities = Object.values(board.nodes).filter(isFacility);
    expect(facilities.map((f) => f.id).sort()).toEqual(["A-CARGO", "A-DEPOT", "A-GARAGE"]);
  });
});

describe("buildClientGameView", () => {
  it.each(COMPANY_IDS)("%s社：自社の列車・山札の枚数・要請のみ。相手の内部情報を含まない", (viewer) => {
    const state = makeState();
    const view = buildClientGameView(state, viewer);
    const own = viewer === "A" ? [COOP_TRAIN_IDS.aRunning, COOP_TRAIN_IDS.aStored] : [COOP_TRAIN_IDS.bRunning, COOP_TRAIN_IDS.bStored];

    expect(view.viewer).toBe(viewer);
    expect(Object.keys(view.trains).sort()).toEqual([...own].sort());
    expect(view.deckCounts).toEqual({
      normal: { drawPile: 16, discardPile: 0 },
      green: { drawPile: 5, discardPile: 0 },
      blue: { drawPile: 5, discardPile: 0 },
      yellow: { drawPile: 5, discardPile: 0 },
    });
    expect(view.request).toEqual(state.requests[viewer]);
    expectNoLeak(view, foreignIds(state, viewer));
  });

  it("両社に共通の情報は一致する", () => {
    const state = makeState();
    const a = buildClientGameView(state, "A");
    const b = buildClientGameView(state, "B");
    for (const key of ["gameId", "status", "mode", "difficulty", "participants", "turnState", "score", "countdowns"] as const) {
      expect(a[key]).toEqual(b[key]);
    }
  });

  it("境界上の列車は受け取る側だけに見える", () => {
    const state = makeState();
    // A社の列車が青線の境界（B社が受け取る）にいる
    state.trains[COOP_TRAIN_IDS.aRunning]!.placement = { where: "block", blockId: "X-BORDER-B" };
    expect(buildClientGameView(state, "A").trains[COOP_TRAIN_IDS.aRunning]).toBeUndefined();
    expect(buildClientGameView(state, "B").trains[COOP_TRAIN_IDS.aRunning]).toBeDefined();
  });

  it("王宮列車は位置を管轄する会社だけに見える", () => {
    const state = makeState();
    const royal: RoyalTrain = {
      id: "R1",
      kind: "royal",
      owner: "special",
      placement: { where: "block", blockId: "A-AF-B2" },
      control: { motion: "go", selectedEdgeId: null },
    };
    state.trains.R1 = royal;
    expect(buildClientGameView(state, "A").trains.R1).toBeDefined();
    expect(buildClientGameView(state, "B").trains.R1).toBeUndefined();
  });

  it("王宮列車の目的地（相手会社の車両基地を含む）は配信しない", () => {
    const state = makeState();
    state.trains.R1 = {
      id: "R1",
      kind: "royal",
      owner: "special",
      placement: { where: "block", blockId: "A-AF-B2" },
      control: { motion: "go", selectedEdgeId: null },
      destinationId: "B-DEPOT",
    };
    const view = buildClientGameView(state, "A");
    expect(view.trains.R1).toBeDefined();
    expect("destinationId" in view.trains.R1!).toBe(false);
    expectNoLeak(view, ["B-DEPOT"]);
    // 元の状態の目的地は残る（システムの自動進行に使う）
    expect((state.trains.R1 as RoyalTrain).destinationId).toBe("B-DEPOT");
  });

  it("貨物列車の発生元・目的地は、閲覧会社に公開されていない拠点なら配信しない", () => {
    const state = makeState();
    const freight: FreightTrain = {
      id: "F1",
      kind: "freight",
      owner: "A",
      placement: { where: "block", blockId: "A-AF-B2" },
      control: { motion: "go", selectedEdgeId: null },
      originId: "A-CARGO",
      destinationId: "B-CARGO",
      spawnedTurn: 5,
      deliveredTurn: null,
    };
    state.trains.F1 = freight;
    const sent = buildClientGameView(state, "A").trains.F1 as FreightTrain;
    expect(sent).toMatchObject({ originId: "A-CARGO", destinationId: HIDDEN_NODE_ID });
    expectNoLeak(buildClientGameView(state, "A"), ["B-CARGO"]);
    // 自社の積み込み基地が目的地なら、そのまま見える
    freight.destinationId = "A-CARGO";
    freight.originId = "B-CARGO";
    expect(buildClientGameView(state, "A").trains.F1).toMatchObject({ originId: HIDDEN_NODE_ID, destinationId: "A-CARGO" });
  });

  it("公開エッジにない移動先の選択は null にし、公開エッジなら残す", () => {
    const state = makeState();
    const train = state.trains[COOP_TRAIN_IDS.aRunning] as LocalTrain;
    train.control.selectedEdgeId = "E-ADV-X-BORDER-B-B-LAR-B-MAIN";
    expect(buildClientGameView(state, "A").trains[train.id]!.control.selectedEdgeId).toBeNull();

    const toBorder = Object.values(state.board.edges).find((e) => e.from === COOP_NODE_IDS.aStart && e.to === "X-BORDER-B")!;
    train.control.selectedEdgeId = toBorder.id;
    expect(buildClientGameView(state, "A").trains[train.id]!.control.selectedEdgeId).toBe(toBorder.id);
  });

  it("元の状態を変更せず、返した値を書き換えても元の状態に影響しない", () => {
    const state = makeState();
    const before = structuredClone(state);
    const view = buildClientGameView(state, "A");
    expect(state).toEqual(before);

    view.board.stations["A-ST-BEXLEY"]!.waiting.green = 99;
    view.trains[COOP_TRAIN_IDS.aRunning]!.control.motion = "stop";
    view.score.teamTotal = 99;
    view.turnState.readyByCompany.A = true;
    expect(state).toEqual(before);
  });
});

describe("解決結果の秘匿", () => {
  /** A社の列車が黄色1名を乗せて境界へ進み、B社の列車も境界へ進む状態を解決する。 */
  function resolveHandover() {
    const prev = makeState();
    (prev.trains[COOP_TRAIN_IDS.aRunning] as LocalTrain).yellowPassengers = 1;
    const resolution = resolveSampleTurn(prev, undefined, NOW);
    return { prev, resolution };
  }

  it("受け取った列車・受け渡しは受け取る側にだけ共有される", () => {
    const { prev, resolution } = resolveHandover();
    const b = buildClientTurnResolution(prev, resolution, "B");
    const a = buildClientTurnResolution(prev, resolution, "A");

    expect(b.events.trainsReceived).toEqual([COOP_TRAIN_IDS.aRunning]);
    expect(b.events.handoversReceived).toMatchObject([{ trainId: COOP_TRAIN_IDS.aRunning, receiver: "B", passengers: 1 }]);
    expect(a.events.trainsReceived).toEqual([COOP_TRAIN_IDS.bRunning]);
    expect(a.events.handoversReceived).toEqual([]);

    // 送った側は、境界に入った列車が見えなくなる
    expect(a.stages.afterMove.trains[COOP_TRAIN_IDS.aRunning]).toBeUndefined();
    expect(b.stages.afterMove.trains[COOP_TRAIN_IDS.aRunning]).toBeDefined();
    expect(b.stages.afterMove.trains[COOP_TRAIN_IDS.bRunning]).toBeUndefined();
    expect(a.stages.afterMove.trains[COOP_TRAIN_IDS.bRunning]).toBeDefined();
  });

  it("確定状態の lastResolution は共有用の要約と一致する", () => {
    const { prev, resolution } = resolveHandover();
    for (const viewer of COMPANY_IDS) {
      const summary = buildResolutionSummary(prev, resolution, viewer);
      const result = buildClientTurnResolution(prev, resolution, viewer);
      expect(result.state.lastResolution).toEqual(summary);
      expect(result.stages.afterMove.lastResolution).toBeNull();
      expect(result.turn).toBe(prev.turnState.turn);
      expect(result.state.turnState.turn).toBe(prev.turnState.turn + 1);
    }
  });

  it("途中経過・イベントに相手の内部情報（ID・カード・ログ）が含まれない", () => {
    const { prev, resolution } = resolveHandover();
    for (const viewer of COMPANY_IDS) {
      const result = buildClientTurnResolution(prev, resolution, viewer);
      expectNoLeak(result, foreignIds(prev, viewer));
      const json = JSON.stringify(result);
      expect(json).not.toContain("CARD");
      expect(json).not.toContain("messages");
      expect(json).not.toContain("\"log\"");
    }
  });

  it("減点・回収・乗客発生は自社分のみ", () => {
    const prev = makeState();
    // A社の駅（フェントンブリッジ）で A-T1 が回収する想定ではなく、発生と減点の振り分けを確認する
    const resolution = resolveSampleTurn(prev, undefined, NOW);
    for (const viewer of COMPANY_IDS) {
      const { events } = buildClientTurnResolution(prev, resolution, viewer);
      expect(events.penaltyEvents.every((e) => e.company === viewer)).toBe(true);
      expect(events.spawns.every((s) => s.company === viewer)).toBe(true);
      expect(events.spawns.every((s) => prev.board.stations[s.stationId]!.company === viewer)).toBe(true);
      expect(events.collections.every((c) => prev.board.stations[c.stationId]!.company === viewer)).toBe(true);
      // 通常の山札から毎ターン2枚引く
      expect(events.spawns.filter((s) => s.reason === "turn")).toHaveLength(2);
    }
  });

  it("元の状態・解決結果を変更しない", () => {
    const { prev, resolution } = resolveHandover();
    const beforePrev = structuredClone(prev);
    const beforeResolution = structuredClone(resolution);
    for (const viewer of COMPANY_IDS) {
      const result = buildClientTurnResolution(prev, resolution, viewer);
      result.events.trainsReceived.push("X");
      result.state.board.stations = {};
    }
    expect(prev).toEqual(beforePrev);
    expect(resolution).toEqual(beforeResolution);
  });
});
