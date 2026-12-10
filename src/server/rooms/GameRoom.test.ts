import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { matchMaker } from "@colyseus/core";
import { Client } from "@colyseus/sdk";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { joinSoloRoom } from "../../client/network/roomClient";
import { resolveSampleTurn } from "../../shared/engine/resolveSampleTurn";
import { collectTurnActions } from "../../shared/engine/turnActions";
import { createInitialSampleBoardState, TRAIN_IDS } from "../../shared/fixtures/sampleBoardState";
import type {
  CommitTurnRejection,
  InitialStateMessage,
  TurnActions,
  TurnResolvedMessage,
} from "../../shared/messages/protocol";
import { GAME_ROOM, MESSAGE } from "../../shared/messages/protocol";
import type { GameState } from "../../shared/types/game";
import { DECK_KINDS } from "../../shared/types/passenger";
import { applyTurnActions } from "../engine/applyTurnActions";
import { createGameServer } from "../gameServer";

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

describe("GameRoom（ソロ入室）", () => {
  it("入室すると固定の初期盤面を受け取り、退出するとルームが破棄される", async () => {
    const session = await joinSoloRoom(url);

    // 山札の並びと乱数の状態を除けば、ルーム作成時刻で作った検証用盤面と一致する
    const fixture = createInitialSampleBoardState(session.initialState.startedAt);
    expect({ ...session.initialState, decks: fixture.decks, rngState: 0 }).toEqual(fixture);
    // 山札はシャッフルされているが、カードの内訳は検証用の山札と同じ
    const ids = (cards: { id: string }[]) => cards.map((c) => c.id).sort();
    for (const kind of DECK_KINDS) {
      expect(ids(session.initialState.decks.A[kind].drawPile)).toEqual(ids(fixture.decks.A[kind].drawPile));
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
    const draft = structuredClone(session.initialState);
    draft.trains[TRAIN_IDS.atStation]!.control = { motion: "stop", selectedEdgeId: null };

    const result = await session.commitTurn(draft);
    expect(result.state.turnState.turn).toBe(2);
    // 送ったのと同じ下書き（ターン1）をもう一度送ると、画面に出せるメッセージで拒否される
    await expect(session.commitTurn(draft)).rejects.toThrow("操作が受け付けられませんでした");

    await session.leave();
  });

  it("ルームごとに山札の並びが変わる", async () => {
    const first = await joinSoloRoom(url);
    const second = await joinSoloRoom(url);
    const order = (s: GameState) => s.decks.A.normal.drawPile.map((c) => c.id);
    // 通常の山札は10枚あり、2つのルームで偶然同じ並びになる確率は無視できる
    expect(order(second.initialState)).not.toEqual(order(first.initialState));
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

    // 回収テスト用の列車を停止に切り替えた下書きから、操作を取り出して送る
    const draft = structuredClone(initial);
    draft.trains[TRAIN_IDS.atStation]!.control = { motion: "stop", selectedEdgeId: null };
    const actions = collectTurnActions(draft, "A");
    const result = await commit(actions);

    expect(result.state.turnState.turn).toBe(2);
    // ローカルで同じ操作を反映・解決した結果と一致する（時刻だけはサーバーの解決時刻に合わせる）
    const expected = resolveSampleTurn(applyTurnActions(initial, actions, "A"), undefined, result.state.turnState.timer.startedAt);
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

    // 次のターン番号なら受け付ける
    const second = await commit({ ...actions, turn: 2 });
    expect(second.state.turnState.turn).toBe(3);

    await room.leave();
  });

  it("移動候補にないエッジを送ると拒否され、確定状態は変わらない", async () => {
    const { room, fetchState, commit, initial } = await openRoom();
    const actions = collectTurnActions(initial, "A");
    actions.trains[TRAIN_IDS.running] = { motion: "go", selectedEdgeId: "NO-SUCH-EDGE" };

    const reason = await rejectionOf(commit(actions));
    expect(reason.message).toContain("NO-SUCH-EDGE");
    expect(await fetchState()).toEqual(initial);

    await room.leave();
  });
});
