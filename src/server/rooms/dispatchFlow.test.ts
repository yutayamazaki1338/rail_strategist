/**
 * 運行・入出庫ルールの通し確認（docs/17）。各社の車両基地18編成で始まり、第1ターンの上下線の出庫から、
 * 第5・第10・第15ターンの特殊列車の発車までを通して確かめる。
 * - ソロ：実際のサーバー（Colyseus）へ接続して、操作の確定と解決を繰り返す。
 * - 人同士の協力プレイ：ルームが使う同じセッション（CoopSession）を両社の操作で進め、会社別の公開データを確かめる
 *   （通信を含む25ターンの進行は CoopGameRoom.test.ts が確かめる）。
 */

import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@colyseus/sdk";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFullBoard } from "../../shared/board/fullBoard";
import { createPresetGameState } from "../../shared/engine/createPresetGameState";
import { collectTurnActions } from "../../shared/engine/turnActions";
import { validatePreset } from "../../shared/engine/validatePreset";
import type { InitialStateMessage, TurnActions, TurnResolvedMessage } from "../../shared/messages/protocol";
import { GAME_ROOM, MESSAGE } from "../../shared/messages/protocol";
import type { DepotNode } from "../../shared/types/board";
import type { CompanyId, GameState } from "../../shared/types/game";
import { COMPANY_IDS } from "../../shared/types/game";
import type { Train } from "../../shared/types/train";
import { CoopSession } from "../engine/coopSession";
import { createGameServer } from "../gameServer";

const preset = (() => {
  const raw = JSON.parse(readFileSync(new URL("../../../config/presets/normal.json", import.meta.url), "utf8"));
  const result = validatePreset(raw, createFullBoard());
  if (!result.ok) throw new Error(result.errors.join(String.fromCharCode(10)));
  return result.preset;
})();

/** 各社の車両基地の、緑線・青線の出庫先（出庫予約に使うエッジ）。 */
const EXIT_EDGES = {
  A: ["E-OUT-A-DEPOT-A-FW-G2", "E-OUT-A-DEPOT-A-WIS-B"],
  B: ["E-OUT-B-DEPOT-B-GRE-G", "E-OUT-B-DEPOT-B-GE-B1"],
} as const;

const countOf = (state: Pick<GameState, "trains">, kind: Train["kind"]): number =>
  Object.values(state.trains).filter((t) => t.kind === kind).length;
const onBoard = (state: Pick<GameState, "trains">, company: CompanyId): number =>
  Object.values(state.trains).filter((t) => t.owner === company && t.placement.where === "block").length;
const storedIn = (state: Pick<GameState, "board">, depotId: string): number => (state.board.nodes[depotId] as DepotNode).storedTrainIds.length;
const countdown = (state: Pick<GameState, "countdowns">, kind: "freight" | "royal") => state.countdowns.find((c) => c.kind === kind)!.nextTurn;

/** 状態のターン（解決後）ごとの、特殊列車の編成数（貨物, 王宮）。第4→5・第9→10・第14→15ターンで増える。 */
const SPECIAL_COUNTS: Record<number, [number, number]> = {
  2: [0, 0],
  4: [0, 0],
  5: [2, 0],
  9: [2, 0],
  10: [2, 2],
  14: [2, 2],
  15: [4, 2],
  16: [4, 2],
};

/** 状態のターン（解決後）ごとの次回の発車予定（貨物, 王宮）。 */
const COUNTDOWNS: Record<number, [number | null, number | null]> = {
  2: [5, 10],
  4: [5, 10],
  5: [15, 10],
  9: [15, 10],
  10: [15, null],
  14: [15, null],
  15: [null, null],
  16: [null, null],
};

describe("ソロ：開始状態から第15ターンまで（実際のサーバーへ接続）", () => {
  const httpServer = createServer();
  const gameServer = createGameServer(httpServer);
  let url = "";

  beforeAll(async () => {
    await gameServer.listen(0);
    url = `http://localhost:${(httpServer.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await gameServer.gracefullyShutdown(false);
  });

  it("各社18編成の車両基地から、第1ターンに上下線へ出庫し、第5・第10・第15ターンに特殊列車が発車する", async () => {
    const room = await new Client(url).create(GAME_ROOM);
    const commit = (actions: TurnActions) => room.request<TurnActions, TurnResolvedMessage>(MESSAGE.commitTurn, actions);
    const fetchState = async () => (await room.request<undefined, InitialStateMessage>(MESSAGE.initialState)).state;
    const initial = await fetchState();

    // 開始状態：盤面上0編成・各社の車両基地18編成・未登場の特殊列車6編成・次回予定は第5ターンと第10ターン
    expect(initial.turnState.turn).toBe(1);
    for (const company of COMPANY_IDS) {
      expect(onBoard(initial, company)).toBe(0);
      expect(storedIn(initial, `${company}-DEPOT`)).toBe(18);
      expect(storedIn(initial, `${company}-GARAGE`)).toBe(0);
    }
    expect(initial.vehicleStock).toEqual({ royal: 2, freight: 4 });
    expect(countdown(initial, "freight")).toBe(5);
    expect(countdown(initial, "royal")).toBe(10);

    // 他社（B社）の車両基地の予約は、操作データで直接指定してもサーバーが拒否し、状態は変わらない
    const foreign: TurnActions = { ...collectTurnActions(initial, "A"), exitReservations: { "B-DEPOT": [...EXIT_EDGES.B] } };
    await expect(commit(foreign)).rejects.toMatchObject({ name: "rejected" });
    expect(await fetchState()).toEqual(initial);

    // 第1ターン：A社の車両基地から緑線・青線へ1編成ずつ出庫を予約する
    let state = initial;
    for (let turn = 1; turn <= 15; turn++) {
      const actions = collectTurnActions(state, "A");
      if (turn === 1) actions.exitReservations["A-DEPOT"] = [...EXIT_EDGES.A];
      const result = await commit(actions);
      state = result.state;
      const at = state.turnState.turn;

      if (turn === 1) {
        expect(state.trains["A-L01"]!.placement).toEqual({ where: "block", blockId: "A-FW-G2" });
        expect(state.trains["A-L02"]!.placement).toEqual({ where: "block", blockId: "A-WIS-B" });
        expect(storedIn(state, "A-DEPOT")).toBe(16);
        expect(onBoard(state, "A")).toBe(2);
      }
      const counts = SPECIAL_COUNTS[at];
      if (counts) expect([countOf(state, "freight"), countOf(state, "royal")], `第${at}ターン（編成数）`).toEqual(counts);
      const next = COUNTDOWNS[at];
      if (next) expect([countdown(state, "freight"), countdown(state, "royal")], `第${at}ターン（次回予定）`).toEqual(next);
    }
    expect(state.turnState.turn).toBe(16);
    expect(state.vehicleStock).toEqual({ royal: 0, freight: 0 });
    // 第15ターンの貨物列車はB社の積み込み基地から、緑線（西行き）へ出ている（A社の積み込み基地の2編成とは別）
    expect(Object.values(state.trains).filter((t) => t.kind === "freight" && t.owner === "B")).toHaveLength(2);
    await room.leave();
  });
});

describe("人同士の協力プレイ：開始状態から第15ターンまで（両社の操作・会社別の公開データ）", () => {
  const T0 = Date.UTC(2026, 0, 1, 0, 0, 0);
  const noop = (turn: number): TurnActions => ({ turn, trains: {}, exitReservations: {} });

  function newSession(state?: GameState): CoopSession {
    const initial = state ?? createPresetGameState(preset, { gameId: "coop-flow", now: T0, seed: 3, mode: "multi" });
    const session = new CoopSession(initial, {
      turnRules: { penaltyValues: preset.penaltyValues, normalDrawsPerTurn: preset.deck.normalDrawsPerTurn },
    });
    session.start(T0);
    return session;
  }

  /** 両社が Ready して操作を確定し、1ターン解決する。reservations は第1ターンの出庫予約。 */
  function playTurn(session: CoopSession, at: number, reservations: Record<string, string[]> = {}): void {
    const turn = session.state.turnState.turn;
    for (const company of COMPANY_IDS) {
      const r = session.ready(company, turn, at);
      if (!r.ok) throw new Error(`Ready が拒否されました: ${r.rejection.code}`);
    }
    for (const company of COMPANY_IDS) {
      const actions = { ...noop(turn), exitReservations: reservations[company] ? { [`${company}-DEPOT`]: reservations[company]! } : {} };
      const r = session.submit(company, actions, at);
      if (!r.ok) throw new Error(`${company}社の操作が拒否されました: ${r.rejection.code} ${r.rejection.message}`);
    }
  }

  const viewOf = (session: CoopSession, company: CompanyId, at: number) => session.getStateMessage(company, at).view;

  it("両社が第1ターンに上下線へ出庫し、特殊列車の発車と次回予定が両社の画面に反映され、相手の内部情報は届かない", () => {
    const session = newSession();
    for (const company of COMPANY_IDS) {
      const v = viewOf(session, company, T0);
      expect(Object.values(v.trains).filter((t) => t.placement.where === "block")).toHaveLength(0);
      expect(storedIn(v, `${company}-DEPOT`)).toBe(18);
      expect([countdown(v, "freight"), countdown(v, "royal")]).toEqual([5, 10]);
    }

    for (let turn = 1; turn <= 15; turn++) {
      const at = T0 + turn * 1000;
      playTurn(session, at, turn === 1 ? { A: [...EXIT_EDGES.A], B: [...EXIT_EDGES.B] } : {});
      const state = session.state;
      const stateTurn = state.turnState.turn;
      const [a, b] = COMPANY_IDS.map((c) => viewOf(session, c, at));

      // 両社の画面で次回予定が一致し、サーバー状態とも一致する
      expect(a!.countdowns).toEqual(b!.countdowns);
      expect(a!.countdowns).toEqual(state.countdowns);
      const expected = COUNTDOWNS[stateTurn];
      if (expected) expect([countdown(a!, "freight"), countdown(a!, "royal")], `第${stateTurn}ターン（次回予定）`).toEqual(expected);
      const counts = SPECIAL_COUNTS[stateTurn];
      if (counts) expect([countOf(state, "freight"), countOf(state, "royal")], `第${stateTurn}ターン（編成数）`).toEqual(counts);

      if (turn === 1) {
        // 各社2編成が緑線・青線へ出庫し、それぞれ自社の画面にだけ見える
        for (const [company, view] of [["A", a], ["B", b]] as const) {
          expect(Object.values(view!.trains).filter((t) => t.owner === company && t.placement.where === "block"), `${company}社`).toHaveLength(2);
          expect(storedIn(view!, `${company}-DEPOT`)).toBe(16);
        }
        expect(a!.trains["B-L01"]).toBeUndefined();
        expect(b!.trains["A-L01"]).toBeUndefined();
      }
      if (stateTurn === 5) {
        // 貨物列車（A社の積み込み基地）は A社の画面にだけ見え、目的地（B社の拠点）は配信されない
        expect(a!.trains["F-01"]).toBeDefined();
        expect(b!.trains["F-01"]).toBeUndefined();
      }
      if (stateTurn === 10) {
        // 王宮列車は出現位置を管轄する会社だけに見える
        expect(a!.trains["R-01"]).toBeDefined();
        expect(b!.trains["R-01"]).toBeUndefined();
        expect(b!.trains["R-02"]).toBeDefined();
        expect(a!.trains["R-02"]).toBeUndefined();
      }
      if (stateTurn === 15) {
        expect(b!.trains["F-03"]).toBeDefined(); // 第15ターン：B社の積み込み基地から発車
      }
      // 相手会社の拠点・車両基地は、どの時点でも自社の画面に含まれない
      expect(JSON.stringify(a)).not.toContain('"B-DEPOT"');
      expect(JSON.stringify(a)).not.toContain('"B-CARGO"');
      expect(JSON.stringify(b)).not.toContain('"A-DEPOT"');
      expect(JSON.stringify(b)).not.toContain('"A-CARGO"');
      expect(JSON.stringify([a, b])).not.toContain("specialSchedule");
    }
    expect(session.state.vehicleStock).toEqual({ royal: 0, freight: 0 });
    expect(session.state.turnState.turn).toBe(16);
  });

  it("他社所有の編成は、自社の車両基地への入庫エッジを操作データで直接指定しても拒否される", () => {
    const state = createPresetGameState(preset, { gameId: "coop-foreign", now: T0, seed: 3, mode: "multi" });
    // B社所有の編成が、A社の区間（A社の車両基地へ入庫できる位置）を走っている
    const depot = state.board.nodes["B-DEPOT"] as DepotNode;
    depot.storedTrainIds = depot.storedTrainIds.filter((id) => id !== "B-L01");
    state.trains["B-L01"]!.placement = { where: "block", blockId: "A-WIS-G" };
    state.trains["B-L01"]!.control = { motion: "go", selectedEdgeId: null };
    const session = newSession(state);
    for (const company of COMPANY_IDS) expect(session.ready(company, 1, T0).ok).toBe(true);

    const intoOtherDepot: TurnActions = {
      turn: 1,
      trains: { "B-L01": { motion: "go", selectedEdgeId: "E-IN-A-WIS-G-A-DEPOT" } },
      exitReservations: {},
    };
    const rejected = session.submit("A", intoOtherDepot, T0);
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) expect(rejected.rejection.code).toBe("invalidActions");
    // 拒否では提出済みにならず、移動候補の別のエッジなら受け付ける
    expect(session.state.turnState.submittedByCompany).toEqual({ A: false, B: false });
    expect(session.submit("A", noop(1), T0).ok).toBe(true);
  });
});
