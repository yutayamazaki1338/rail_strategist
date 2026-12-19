import { describe, expect, it } from "vitest";
import { resolveSampleTurn } from "../../shared/engine/resolveSampleTurn";
import { COOP_NODE_IDS, COOP_TRAIN_IDS, createCoopGameState } from "../../shared/fixtures/coopGameState";
import { isBlock, isFacility } from "../../shared/types/board";
import type { CompanyId, GameState } from "../../shared/types/game";
import { COMPANY_IDS, TOTAL_TURNS, getOtherCompany } from "../../shared/types/game";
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
import { CoopSession } from "./coopSession";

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

  it.each(COMPANY_IDS)("%s社：通常発生の予定は枚数だけを公開し、解決の設定値にそろえる", (viewer) => {
    const state = makeState();
    const session = new CoopSession(state, { turnRules: { normalDrawsPerTurn: 3 } });
    const view = buildClientGameView(session.state as GameState, viewer);
    expect(view.normalDrawsPerTurn).toBe(3);
    expectNoLeak(view, foreignIds(state, viewer));
    const own = DECK_KINDS.flatMap((k) => state.decks[viewer][k].drawPile.map((c) => c.id));
    expectNoLeak(view, own);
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

describe("会社別の操作時間と共有ターン情報", () => {
  const noop = (turn: number) => ({ turn, trains: {}, exitReservations: {} });
  const LIMIT_MS = 60_000;

  /** 第1ターンを両社が提出して解決し、第2ターンの開始前（どちらも未開始）にしたセッション。 */
  function secondTurnSession(): CoopSession {
    const session = new CoopSession(makeState());
    session.start(NOW);
    for (const company of COMPANY_IDS) session.ready(company, 1, NOW);
    session.submit("A", noop(1), NOW);
    expect(session.submit("B", noop(1), NOW).ok).toBe(true);
    expect(session.state.turnState.turn).toBe(2);
    return session;
  }

  it("開始時刻が違う両社でも、ビューの共有ターン情報は同じで、どちらの開始時刻・締切も含まない", () => {
    const session = secondTurnSession();
    const startA = NOW + 100_000;
    const startB = NOW + 130_000;
    expect(session.beginTurn("A", 2, startA).ok).toBe(true);
    expect(session.beginTurn("B", 2, startB).ok).toBe(true);
    const now = NOW + 140_000;
    const a = session.getStateMessage("A", now);
    const b = session.getStateMessage("B", now);

    // 共有のターン情報は両社で一致し、時刻を含まない（残り時間は同期情報で受け取る）
    expect(a.view.turnState).toEqual(b.view.turnState);
    expect(a.view.turnState.timer).toMatchObject({ phase: "operation", startedAt: 0, endsAt: null });
    for (const message of [a, b]) {
      const json = JSON.stringify(message.view);
      for (const time of [startA, startB, startA + LIMIT_MS, startB + LIMIT_MS]) expect(json).not.toContain(String(time));
    }
    // 自社の操作状態と残り時間は会社ごとに異なる
    expect([a.operation, a.remainingMs]).toEqual(["operating", LIMIT_MS - 40_000]);
    expect([b.operation, b.remainingMs]).toEqual(["operating", LIMIT_MS - 10_000]);
  });

  it("相手だけが開始しているとき、自社は開始前のままで、相手の開始・締切は通知に現れない", () => {
    const session = secondTurnSession();
    const startB = NOW + 50_000;
    expect(session.beginTurn("B", 2, startB).ok).toBe(true);
    const now = NOW + 55_000;
    const a = session.getStateMessage("A", now);
    expect([a.operation, a.remainingMs]).toEqual(["notStarted", null]);
    expect(JSON.stringify(a)).not.toContain(String(startB));
    expect(JSON.stringify(a)).not.toContain(String(startB + LIMIT_MS));
    const b = session.getStateMessage("B", now);
    expect([b.operation, b.remainingMs]).toEqual(["operating", LIMIT_MS - 5_000]);
  });

  it("最終ターンの解決後は、別々の操作時間でも両社が同じ最終チーム減点（輸送控除後）を受け取る", () => {
    const prev = makeState();
    prev.turnState.turn = TOTAL_TURNS;
    prev.score.yellowTransported = 2;
    for (const trainId of [COOP_TRAIN_IDS.aRunning, COOP_TRAIN_IDS.bRunning]) {
      const train = prev.trains[trainId] as LocalTrain;
      train.yellowPassengers = 3;
      train.control = { motion: "stop", selectedEdgeId: null };
    }
    const resolution = resolveSampleTurn(prev, undefined, NOW);
    const { score } = resolution.state;
    const penalties = score.byCompany.A.total + score.byCompany.B.total;
    expect(penalties).toBeGreaterThan(score.yellowTransported);
    expect(score.teamTotal).toBe(penalties - score.yellowTransported);

    const a = buildClientTurnResolution(prev, resolution, "A").state;
    const b = buildClientTurnResolution(prev, resolution, "B").state;
    expect(a.status).toBe("finished");
    expect(a.score).toEqual(b.score);
    expect(a.score.teamTotal).toBe(score.teamTotal);
    expect(a.score.yellowTransported).toBe(score.yellowTransported);
    // 会社別の減点の内訳は変わらず、控除は最終チーム減点にだけ反映される
    expect(a.score.byCompany).toEqual(score.byCompany);
  });
});
