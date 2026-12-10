import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { matchMaker } from "@colyseus/core";
import { Client, type Room } from "@colyseus/sdk";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { MatchFoundMessage, SearchAcceptedMessage } from "../../shared/messages/protocol";
import { MATCHMAKING_MESSAGE, MATCHMAKING_ROOM } from "../../shared/messages/protocol";
import { createGameServer } from "../gameServer";
import type { CoopSeatAuth } from "./CoopGameRoom";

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

/** type の通知を1件待つ Promise。受信処理は呼んだ時点で登録するので、要求を送る前に呼ぶ。 */
function nextMessage<T>(room: Room, type: string): Promise<T> {
  return new Promise((resolve) => room.onMessage(type, (message: T) => resolve(message)));
}

describe("MatchmakingRoom（人同士のマッチングから入室まで）", () => {
  it("2人が検索するとA社・B社が割り当てられ、同じ協力プレイ用ルームの席予約で入室できる", async () => {
    const clients = [new Client(url), new Client(url)] as const;
    const joined: Room[] = [];
    try {
      // 1. 2人が同じ待機用ルームに入り、それぞれ検索を開始できる
      const waiting = [
        await clients[0].joinOrCreate(MATCHMAKING_ROOM),
        await clients[1].joinOrCreate(MATCHMAKING_ROOM),
      ] as const;
      joined.push(...waiting);
      expect(waiting[0].roomId).toBe(waiting[1].roomId);

      // 受信処理は検索開始の前に登録する
      const found = waiting.map((room) => nextMessage<MatchFoundMessage>(room, MATCHMAKING_MESSAGE.matchFound));
      const accepted: SearchAcceptedMessage[] = [];
      for (const room of waiting) {
        const acceptedMessage = nextMessage<SearchAcceptedMessage>(room, MATCHMAKING_MESSAGE.searchAccepted);
        room.send(MATCHMAKING_MESSAGE.startSearch);
        const message = await acceptedMessage;
        expect(typeof message.searchId).toBe("string");
        expect(message.remainingMs).toBeGreaterThan(0);
        accepted.push(message);
      }

      // 2. マッチ成立通知で、一方にA社、もう一方にB社が割り当てられる
      const matches = await Promise.all(found);
      expect(new Set(matches.map((m) => m.company))).toEqual(new Set(["A", "B"]));
      matches.forEach((match, i) => expect(match.searchId).toBe(accepted[i]!.searchId));

      // 3. 2人に届いた席予約が同じ協力プレイ用ルームを指している
      expect(matches[0]!.entry.roomId).toBe(matches[1]!.entry.roomId);
      expect(matches[0]!.entry.sessionId).not.toBe(matches[1]!.entry.sessionId);
      const coopRoomId = matches[0]!.entry.roomId;

      // 4. 各自が自分の席予約を consumeSeatReservation に渡すと、同じ協力プレイ用ルームに入室できる
      const entered = await Promise.all(matches.map((match, i) => clients[i]!.consumeSeatReservation(match.entry)));
      joined.push(...entered);
      for (const room of entered) expect(room.roomId).toBe(coopRoomId);

      const coopRoom = matchMaker.getLocalRoomById(coopRoomId);
      await vi.waitFor(() => expect(coopRoom?.clients).toHaveLength(2), { timeout: 3000, interval: 20 });
      matches.forEach((match, i) => {
        const client = coopRoom!.clients.find((c) => c.sessionId === entered[i]!.sessionId);
        expect((client?.auth as CoopSeatAuth | undefined)?.company).toBe(match.company);
      });
    } finally {
      await Promise.all(joined.map((room) => room.leave()));
    }
  });
});
