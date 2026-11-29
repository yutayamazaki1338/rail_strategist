import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { matchMaker } from "@colyseus/core";
import { Client } from "@colyseus/sdk";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { joinSoloRoom } from "../../client/network/roomClient";
import { createInitialSampleBoardState } from "../../shared/fixtures/sampleBoardState";
import { GAME_ROOM } from "../../shared/messages/protocol";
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

    // ルーム作成時刻で作った検証用盤面と一致する
    expect(session.initialState).toEqual(createInitialSampleBoardState(session.initialState.startedAt));

    expect(await matchMaker.query({ name: GAME_ROOM })).toHaveLength(1);
    await session.leave();
    await vi.waitFor(async () => expect(await matchMaker.query({ name: GAME_ROOM })).toHaveLength(0), {
      timeout: 3000,
      interval: 20,
    });
  });

  it("再入室すると別のルームになる", async () => {
    const first = await new Client(url).create(GAME_ROOM);
    await first.leave();
    const second = await new Client(url).create(GAME_ROOM);
    expect(second.roomId).not.toBe(first.roomId);
    await second.leave();
  });
});
