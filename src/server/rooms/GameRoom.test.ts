import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { matchMaker } from "@colyseus/core";
import { Client } from "@colyseus/sdk";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { joinSoloRoom } from "../../client/network/roomClient";
import { createPresetGameState } from "../../shared/engine/createPresetGameState";
import { createFullBoard } from "../../shared/board/fullBoard";
import { getExitOptions, resolveSampleTurn } from "../../shared/engine/resolveSampleTurn";
import type { DepotNode, FacilityNode } from "../../shared/types/board";
import { buildExitReservation } from "../../shared/types/board";
import { collectTurnActions } from "../../shared/engine/turnActions";
import type {
  CommitTurnRejection,
  InitialStateMessage,
  TurnActions,
  TurnResolvedMessage,
} from "../../shared/messages/protocol";
import { GAME_ROOM, MESSAGE } from "../../shared/messages/protocol";
import type { GameState } from "../../shared/types/game";
import { TOTAL_TURNS } from "../../shared/types/game";
import { DECK_KINDS } from "../../shared/types/passenger";
import { applyTurnActions } from "../engine/applyTurnActions";
import { loadPreset } from "../engine/loadPreset";
import { createGameServer } from "../gameServer";
import { GameRoom } from "./GameRoom";
import { MAX_GAME_ROOMS } from "./roomCapacity";

const httpServer = createServer();
const gameServer = createGameServer(httpServer);
let url = "";

const PRESET = loadPreset();

/** 検証に使うA社の車両基地と、その出庫先（フリントン・ベイ側の先頭の出庫エッジ）。 */
const DEPOT_ID = "A-DEPOT";
const EXIT_EDGE_ID = (() => {
  const board = createFullBoard();
  return getExitOptions(board, board.nodes[DEPOT_ID] as FacilityNode)[0]!.id;
})();

/** A社の車両基地の出庫予約を1件設定した下書き。 */
function withExitReservation(state: GameState, edgeId: string | null): GameState {
  const draft = structuredClone(state);
  (draft.board.nodes[DEPOT_ID] as DepotNode).exitReservation = buildExitReservation(draft.board, edgeId ? [edgeId] : []);
  return draft;
}

beforeAll(async () => {
  await gameServer.listen(0);
  url = `http://localhost:${(httpServer.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await gameServer.gracefullyShutdown(false);
});

/** ソロルームの枠が空きなくなるまで作り、確保できた室数を返す（作ったルームはすべて閉じる）。 */
async function countFreeRoomSlots(): Promise<number> {
  await vi.waitFor(async () => expect(await matchMaker.query({ name: GAME_ROOM })).toHaveLength(0), {
    timeout: 5000,
    interval: 50,
  });
  const created: string[] = [];
  try {
    for (;;) {
      try {
        created.push((await matchMaker.createRoom(GAME_ROOM, {})).roomId);
      } catch {
        break;
      }
    }
  } finally {
    await Promise.all(created.map((id) => matchMaker.getLocalRoomById(id)?.disconnect()));
  }
  await vi.waitFor(async () => expect(await matchMaker.query({ name: GAME_ROOM })).toHaveLength(0), {
    timeout: 5000,
    interval: 50,
  });
  return created.length;
}

/** ルームが次に読み込むゲーム設定を差し替える（1回だけ）。 */
function overrideNextPreset(implementation: () => unknown) {
  const spy = vi.spyOn(GameRoom.prototype as unknown as { loadGamePreset(): unknown }, "loadGamePreset");
  spy.mockImplementationOnce(implementation);
  return spy;
}

describe("GameRoom（ソロ入室）", () => {
  it("入室すると正式な初期配置を受け取り、退出するとルームが破棄される", async () => {
    const session = await joinSoloRoom(url);
    const state = session.initialState;

    // 山札の並びと乱数の状態を除けば、プリセットから作った状態（ソロ）と一致する
    const expected = createPresetGameState(PRESET, { gameId: state.gameId, now: state.startedAt, seed: 1, mode: "solo" });
    expect({ ...state, decks: expected.decks, rngState: expected.rngState }).toEqual(expected);
    expect(state).toMatchObject({ mode: "solo", status: "playing", difficulty: "normal" });
    expect(state.participants.B.kind).toBe("bot");

    // 各社の車両基地15編成・終点車庫3編成（駅構内・線路上は空）、未登場ストック（王宮2・貨物4）
    expect(Object.keys(state.trains)).toHaveLength(36);
    expect(Object.values(state.trains).every((t) => t.placement.where === "facility")).toBe(true);
    for (const company of ["A", "B"] as const) {
      const stored = (facility: string) => (state.board.nodes[`${company}-${facility}`] as { storedTrainIds: string[] }).storedTrainIds;
      expect(stored("DEPOT")).toHaveLength(15);
      expect(stored("GARAGE")).toEqual([`${company}-L16`, `${company}-L17`, `${company}-L18`]);
      expect(Object.values(state.trains).filter((t) => t.owner === company && t.placement.where === "block")).toHaveLength(0);
    }
    expect(state.vehicleStock).toEqual({ royal: 2, freight: 4 });
    // 山札はシャッフルされているが、カードの内訳は設定のカード表どおり（各社31枚）
    const ids = (cards: { id: string }[]) => cards.map((c) => c.id).sort();
    for (const company of ["A", "B"] as const) {
      for (const kind of DECK_KINDS) {
        expect(ids(state.decks[company][kind].drawPile)).toEqual(ids(expected.decks[company][kind].drawPile));
      }
    }

    expect(await matchMaker.query({ name: GAME_ROOM })).toHaveLength(1);
    await session.leave();
    await vi.waitFor(async () => expect(await matchMaker.query({ name: GAME_ROOM })).toHaveLength(0), {
      timeout: 3000,
      interval: 20,
    });
  });

  it("接続ラッパーの commitTurn で、下書きの操作が解決されて次のターンが返る", async () => {
    const session = await joinSoloRoom(url);
    const draft = withExitReservation(session.initialState, EXIT_EDGE_ID);

    const result = await session.commitTurn(draft);
    expect(result.state.turnState.turn).toBe(2);
    // 第1ターンの出庫予約が解決され、A社の編成が1つ盤面に出る
    const onBoard = Object.values(result.state.trains).filter((t) => t.owner === "A" && t.placement.where === "block");
    expect(onBoard).toHaveLength(1);
    // 送ったのと同じ下書き（ターン1）をもう一度送ると、画面に出せるメッセージで拒否される
    await expect(session.commitTurn(draft)).rejects.toThrow("操作が受け付けられませんでした");

    await session.leave();
  });

  it("ルームごとに山札の並びとゲームIDが変わる", async () => {
    const first = await joinSoloRoom(url);
    const second = await joinSoloRoom(url);
    const order = (s: GameState) => s.decks.A.normal.drawPile.map((c) => c.id);
    // 通常の山札は16枚あり、2つのルームで偶然同じ並びになる確率は無視できる
    expect(order(second.initialState)).not.toEqual(order(first.initialState));
    expect(second.initialState.gameId).not.toBe(first.initialState.gameId);
    await first.leave();
    await second.leave();
  });

  it("再入室すると別のルームになる", async () => {
    const first = await new Client(url).create(GAME_ROOM);
    await first.leave();
    const second = await new Client(url).create(GAME_ROOM);
    expect(second.roomId).not.toBe(first.roomId);
    await second.leave();
  });
});

describe("GameRoom（操作確定と1ターン解決）", () => {
  /** SDK で入室し、確定状態を取得する関数とともに返す。 */
  async function openRoom() {
    const room = await new Client(url).create(GAME_ROOM);
    const fetchState = async () => (await room.request<undefined, InitialStateMessage>(MESSAGE.initialState)).state;
    const commit = (actions: TurnActions) => room.request<TurnActions, TurnResolvedMessage>(MESSAGE.commitTurn, actions);
    return { room, fetchState, commit, initial: await fetchState() };
  }

  /** 拒否された request のエラーから、サーバーが返した理由を取り出す。 */
  async function rejectionOf(promise: Promise<unknown>): Promise<CommitTurnRejection> {
    const error = await promise.then(
      () => expect.fail("拒否されるはずの操作が受け付けられました"),
      (e: unknown) => e as Error & { reason: CommitTurnRejection },
    );
    expect(error.name).toBe("rejected");
    return error.reason;
  }

  it("操作を送ると、サーバーが解決した盤面と次のターン番号が返る", async () => {
    const { room, fetchState, commit, initial } = await openRoom();

    // 車両基地の出庫を予約した下書きから、操作を取り出して送る
    const draft = withExitReservation(initial, EXIT_EDGE_ID);
    const actions = collectTurnActions(draft, "A");
    const result = await commit(actions);

    expect(result.state.turnState.turn).toBe(2);
    // ローカルで同じ操作を反映・解決した結果と一致する（時刻だけはサーバーの解決時刻に合わせる）
    const expected = resolveSampleTurn(
      applyTurnActions(initial, actions, "A"),
      PRESET.penaltyValues,
      result.state.turnState.timer.startedAt,
      PRESET.deck.normalDrawsPerTurn,
    );
    expect(result).toEqual(expected);
    // 返った盤面がサーバーの確定状態になっている
    expect(await fetchState()).toEqual(result.state);

    await room.leave();
  });

  it("同じターンの操作を2回送ると、2回目は拒否され、確定状態は変わらない", async () => {
    const { room, fetchState, commit, initial } = await openRoom();
    const actions = collectTurnActions(initial, "A");
    const first = await commit(actions);

    const reason = await rejectionOf(commit(actions));
    expect(reason.message).toContain("ターン 1");
    expect(await fetchState()).toEqual(first.state);

    // 次のターン番号なら受け付ける（解決後の盤面から取り出した操作）
    const second = await commit(collectTurnActions(first.state, "A"));
    expect(second.state.turnState.turn).toBe(3);

    await room.leave();
  });

  it("移動候補にないエッジを送ると拒否され、確定状態は変わらない", async () => {
    const { room, fetchState, commit, initial } = await openRoom();
    const actions = collectTurnActions(initial, "A");
    actions.exitReservations[DEPOT_ID] = ["NO-SUCH-EDGE"];

    const reason = await rejectionOf(commit(actions));
    expect(reason.message).toContain("NO-SUCH-EDGE");
    expect(await fetchState()).toEqual(initial);

    await room.leave();
  });

  it("第50ターンまで進められ（第25ターンでは終わらず）、終了後の状態は終了になり、終盤の減点が精算される", async () => {
    const { room, commit, initial } = await openRoom();
    expect(TOTAL_TURNS).toBe(50);
    expect(initial.turnState.totalTurns).toBe(50);
    let state = initial;
    for (let turn = 1; turn <= TOTAL_TURNS; turn++) {
      expect(state.turnState.turn).toBe(turn);
      const result = await commit(collectTurnActions(state, "A"));
      expect(result.log.turn).toBe(turn);
      state = result.state;
      // 最終ターンの解決までは、終了せずに次のターンへ進む（第25ターンでも終わらない）
      if (turn < TOTAL_TURNS) {
        expect(state.status).toBe("playing");
        expect(state.turnState.turn).toBe(turn + 1);
      }
      // 指定ターンの前後で発車数が変わる（第4→5：貨物2編成、第9→10：王宮2編成、第14→15：貨物がさらに2編成）
      const count = (kind: string) => Object.values(state.trains).filter((t) => t.kind === kind).length;
      const expected = { 4: [0, 0], 5: [2, 0], 9: [2, 0], 10: [2, 2], 14: [2, 2], 15: [4, 2] }[state.turnState.turn];
      if (expected) expect([count("freight"), count("royal")], `第${state.turnState.turn}ターン`).toEqual(expected);
    }
    expect(state.status).toBe("finished");
    expect(state.turnState.timer.phase).toBe("finished");
    expect(state.turnLogs).toHaveLength(TOTAL_TURNS);
    expect(state.turnLogs.at(-1)!.turn).toBe(TOTAL_TURNS);
    // 終盤（最終ターンの精算を含む）まで、会社別の減点は各ターンの減点イベントの合計と一致する
    const events = state.turnLogs.flatMap((l) => l.penaltyEvents);
    for (const company of ["A", "B"] as const) {
      expect(state.score.byCompany[company].total).toBe(events.filter((e) => e.company === company).reduce((sum, e) => sum + e.points, 0));
    }
    // 最終チーム減点は、会社別の減点の合計から黄色の輸送完了人数を差し引いた値（下限0）
    const { score } = state;
    expect(score.teamTotal).toBe(Math.max(0, score.byCompany.A.total + score.byCompany.B.total - score.yellowTransported));
    // 特殊列車がすべて発車し、全42編成になっている
    expect(state.vehicleStock).toEqual({ royal: 0, freight: 0 });
    expect(Object.keys(state.trains)).toHaveLength(42);
    await room.leave();
  });
});

describe("GameRoom（プリセットの設定）", () => {
  it("ルームが読み込んだ設定（通常ドロー枚数・減点値）が毎ターンの解決に使われる", async () => {
    const turnSpawns = (result: TurnResolvedMessage) => result.log.spawns.filter((s) => s.reason === "turn").length;
    const overrides = {
      ...PRESET,
      penaltyValues: { overCapacity: 5, blockedAhead: 5, royalTrainStopped: 5, freightNotArrived: 5, yellowNotDelivered: 5 },
      deck: { ...PRESET.deck, normalDrawsPerTurn: 1 },
    };
    const spy = overrideNextPreset(() => overrides);
    try {
      const room = await new Client(url).create(GAME_ROOM);
      let state = (await room.request<undefined, InitialStateMessage>(MESSAGE.initialState)).state;
      for (let turn = 1; turn <= TOTAL_TURNS; turn++) {
        const result = await room.request<TurnActions, TurnResolvedMessage>(MESSAGE.commitTurn, collectTurnActions(state, "A"));
        // 通常ドローは各社1枚ずつ（設定のとおり）で、既定の2枚ずつではない
        expect(turnSpawns(result)).toBe(2);
        for (const event of result.log.penaltyEvents) expect(event.points).toBe(event.count * 5);
        state = result.state;
      }
      // 減点値は5点なので、会社別の減点は5点刻み（最終チーム減点は輸送控除後のため5点刻みとは限らない）
      expect(state.score.byCompany.A.total % 5).toBe(0);
      expect(state.score.byCompany.B.total % 5).toBe(0);
      await room.leave();
    } finally {
      spy.mockRestore();
    }
  });

  it("プリセットの検証に失敗するとルームの作成を拒否し、確保した枠を戻す", async () => {
    const spy = overrideNextPreset(() => {
      throw new Error("プリセットの検証に失敗しました");
    });
    try {
      await expect(matchMaker.createRoom(GAME_ROOM, {})).rejects.toThrow();
    } finally {
      spy.mockRestore();
    }
    expect(await countFreeRoomSlots()).toBe(MAX_GAME_ROOMS);
  });

  it("初期状態の生成に失敗した場合も、確保した枠を戻す", async () => {
    const spy = vi.spyOn(GameRoom.prototype as unknown as { createInitialGame(): unknown }, "createInitialGame");
    spy.mockImplementationOnce(() => {
      throw new Error("初期化に失敗しました");
    });
    try {
      await expect(matchMaker.createRoom(GAME_ROOM, {})).rejects.toThrow();
    } finally {
      spy.mockRestore();
    }
    expect(await countFreeRoomSlots()).toBe(MAX_GAME_ROOMS);
  });

  it("全テストのあとにルーム枠がすべて戻っている", async () => {
    expect(await countFreeRoomSlots()).toBe(MAX_GAME_ROOMS);
  });
});
