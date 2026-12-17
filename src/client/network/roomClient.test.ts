/**
 * 協力プレイの通信ラッパー（roomClient）の結合テスト（docs/15 3章・7章、docs/03 工程2）。
 * 実際に Colyseus のサーバーを起動し、SDK の2クライアントがラッパー経由で、マッチング・入室・同期・要求・通知を行う。
 */

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { matchMaker } from "@colyseus/core";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type {
  CoopAbortedMessage,
  CoopStateMessage,
  CoopTurnResolvedMessage,
  EntryExpiredMessage,
  MatchFoundMessage,
} from "../../shared/messages/protocol";
import type { CompanyId } from "../../shared/types/game";
import { COMPANY_IDS } from "../../shared/types/game";
import { createGameServer } from "../../server/gameServer";
import type { CoopGameRoom } from "../../server/rooms/CoopGameRoom";
import type { CoopRoomSession } from "./roomClient";
import { CoopRequestError, joinCoopRoom, joinMatchmakingRoom, joinSoloRoom } from "./roomClient";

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

/** 1人分の接続と、受け取った通知の記録。 */
interface Player {
  company: CompanyId;
  session: CoopRoomSession;
  states: CoopStateMessage[];
  resolved: CoopTurnResolvedMessage[];
  aborted: CoopAbortedMessage[];
  expired: EntryExpiredMessage[];
  disconnected: number[];
  unsubscribe: () => void;
}

const cleanups: (() => Promise<unknown>)[] = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((close) => close().catch(() => {})));
});

/** ラッパーの待機用ルーム接続で2人をマッチさせる（入室はしない）。 */
async function findMatch(): Promise<MatchFoundMessage[]> {
  const found = [0, 1].map(
    () =>
      new Promise<MatchFoundMessage>((resolve, reject) => {
        joinMatchmakingRoom({ onSearchAccepted: () => {}, onMatchFound: resolve, onRoomsFull: () => reject(new Error("満室")) }, url).then(
          (session) => {
            cleanups.push(() => session.leave());
            session.startSearch();
          },
          reject,
        );
      }),
  );
  return Promise.all(found);
}

/** 席予約で入室し、通知の購読まで済ませる（同期の開始＝初期状態の要求は別）。 */
async function enter(match: MatchFoundMessage, subscribe = true): Promise<Player> {
  const player = { company: match.company, states: [], resolved: [], aborted: [], expired: [], disconnected: [] } as unknown as Player;
  player.session = await joinCoopRoom(
    match.entry,
    { onEntryExpired: (m) => player.expired.push(m), onDisconnected: (c) => player.disconnected.push(c) },
    url,
  );
  cleanups.push(() => player.session.leave());
  player.unsubscribe = subscribe
    ? player.session.subscribe({
        onStateUpdated: (m) => player.states.push(m),
        onTurnResolved: (m) => player.resolved.push(m),
        onAborted: (m) => player.aborted.push(m),
      })
    : () => {};
  return player;
}

async function startMatch(): Promise<Record<CompanyId, Player>> {
  const matches = await findMatch();
  const players = await Promise.all(matches.map((m) => enter(m)));
  const byCompany = Object.fromEntries(players.map((p) => [p.company, p])) as Record<CompanyId, Player>;
  expect(Object.keys(byCompany).sort()).toEqual(["A", "B"]);
  return byCompany;
}

const noop = (turn: number) => ({ turn, trains: {}, exitReservations: {} });

async function syncBoth(players: Record<CompanyId, Player>) {
  return Promise.all(COMPANY_IDS.map((c) => players[c].session.requestInitialState()));
}

/** 両社が操作を始め、自社の操作中を示す通知が届くまで。第1ターンは Ready、第2ターン以降は開始通知（beginTurn）。 */
async function enterOperation(players: Record<CompanyId, Player>, turn = 1) {
  await Promise.all(COMPANY_IDS.map((c) => (turn === 1 ? players[c].session.ready(turn) : players[c].session.beginTurn(turn))));
  await vi.waitFor(
    () => {
      for (const c of COMPANY_IDS) {
        expect(players[c].states.at(-1)).toMatchObject({
          operation: "operating",
          view: { turnState: { turn, timer: { phase: "operation" } } },
        });
      }
    },
    { timeout: 3000, interval: 20 },
  );
}

/** 拒否された要求の公開コード（受理されたら失敗）。 */
async function rejectionCodeOf(request: Promise<unknown>): Promise<string | undefined> {
  const error = await request.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(CoopRequestError);
  return (error as CoopRequestError).rejection?.code;
}

describe("協力プレイ用接続（roomClient）", () => {
  it("購読後の初期状態要求で、マッチした会社向けの状態が返る", async () => {
    const players = await startMatch();
    const replies = await syncBoth(players);
    for (const [i, c] of COMPANY_IDS.entries()) {
      expect(replies[i]!.view.viewer).toBe(c);
      expect(replies[i]!.revision).toBeGreaterThan(0);
    }
  });

  it("Ready の受付後、操作フェーズの状態通知が両社に届く", async () => {
    const players = await startMatch();
    await syncBoth(players);
    const accepted = await players.A.session.ready(1);
    expect(accepted.turn).toBe(1);
    await players.B.session.ready(1);
    await vi.waitFor(() => expect(players.A.states.at(-1)?.view.turnState.timer.phase).toBe("operation"), { timeout: 3000 });
    expect(players.B.states.at(-1)?.remainingMs).not.toBeNull();
  });

  it("第1ターンの Ready と第2ターン以降の操作開始は別の要求として通り、会社別の状態が通知される", { timeout: 15_000 }, async () => {
    const players = await startMatch();
    await syncBoth(players);
    // 第1ターンは Ready。操作開始の要求は使えない
    expect(await rejectionCodeOf(players.A.session.beginTurn(1))).toBe("wrongPhase");
    await enterOperation(players);
    for (const c of COMPANY_IDS) await players[c].session.commitTurn(noop(1));
    await vi.waitFor(() => expect(COMPANY_IDS.every((c) => players[c].resolved.length === 1)).toBe(true), { timeout: 5000 });

    // 第2ターン：Ready は拒否され、古い・先のターンの開始も拒否される
    expect(await rejectionCodeOf(players.A.session.ready(2))).toBe("wrongPhase");
    expect(await rejectionCodeOf(players.A.session.beginTurn(1))).toBe("staleTurn");
    expect(await rejectionCodeOf(players.A.session.beginTurn(3))).toBe("staleTurn");

    // A社だけが開始：A社は操作中、B社は開始前の通知を受け取る（A社の残り時間は届かない）
    const accepted = await players.A.session.beginTurn(2);
    expect(accepted.turn).toBe(2);
    await vi.waitFor(
      () => expect(players.A.states.at(-1)).toMatchObject({ operation: "operating", view: { turnState: { turn: 2 } } }),
      { timeout: 3000 },
    );
    expect(players.A.states.at(-1)!.remainingMs).toBeGreaterThan(55_000);
    await vi.waitFor(
      () => expect(players.B.states.at(-1)).toMatchObject({ operation: "notStarted", remainingMs: null, view: { turnState: { turn: 2 } } }),
      { timeout: 3000 },
    );
    // 開始前の B社の確定は拒否され、重複した開始は受理される
    expect(await rejectionCodeOf(players.B.session.commitTurn(noop(2)))).toBe("wrongPhase");
    expect((await players.A.session.beginTurn(2)).revision).toBe(accepted.revision);

    // B社も開始すると、B社に自社の残り時間が通知される
    await players.B.session.beginTurn(2);
    await vi.waitFor(() => expect(players.B.states.at(-1)).toMatchObject({ operation: "operating" }), { timeout: 3000 });
    expect(players.B.states.at(-1)!.remainingMs).toBeGreaterThan(55_000);
  });

  it("操作確定の受付のあと、解決結果の通知が両社に届く", async () => {
    const players = await startMatch();
    await syncBoth(players);
    await enterOperation(players);
    for (const c of COMPANY_IDS) {
      const accepted = await players[c].session.commitTurn(noop(1));
      expect(accepted.turn).toBe(1);
    }
    await vi.waitFor(() => expect(COMPANY_IDS.every((c) => players[c].resolved.length === 1)).toBe(true), { timeout: 5000 });
    for (const c of COMPANY_IDS) {
      expect(players[c].resolved[0]!.resolution).toMatchObject({ turn: 1, viewer: c });
    }
  });

  it("サーバーの拒否は公開コード付きの CoopRequestError、同期前の要求も拒否される", async () => {
    const players = await startMatch();
    const early = await players.A.session.ready(1).catch((e: unknown) => e);
    expect(early).toBeInstanceOf(CoopRequestError);
    expect((early as CoopRequestError).rejection?.code).toBe("notSynced");

    await syncBoth(players);
    const stale = await players.A.session.ready(5).catch((e: unknown) => e);
    expect((stale as CoopRequestError).rejection?.code).toBe("staleTurn");

    await enterOperation(players);
    await players.A.session.commitTurn(noop(1));
    const twice = await players.A.session.commitTurn(noop(1)).catch((e: unknown) => e);
    expect(twice).toBeInstanceOf(CoopRequestError);
    expect((twice as CoopRequestError).rejection?.code).toBe("alreadySubmitted");
    expect((twice as CoopRequestError).message).toBe((twice as CoopRequestError).rejection?.message);
  });

  it("通信エラー（切断後の要求）は rejection のない CoopRequestError になる", async () => {
    const players = await startMatch();
    await players.A.session.leave();
    const error = await players.A.session.requestInitialState().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CoopRequestError);
    expect((error as CoopRequestError).rejection).toBeNull();
    expect((error as CoopRequestError).message).toContain("サーバーと通信できませんでした");
  });

  it("購読を解除すると以降の通知は届かず、ほかの購読には影響しない", async () => {
    const players = await startMatch();
    await syncBoth(players);
    players.A.unsubscribe();
    players.A.unsubscribe(); // 二重の解除も安全
    await players.A.session.ready(1);
    await players.B.session.ready(1);
    await vi.waitFor(() => expect(players.B.states.at(-1)?.view.turnState.timer.phase).toBe("operation"), { timeout: 3000 });
    expect(players.A.states).toHaveLength(0);
  });

  it("相手の退出で中断通知が届き、自分の退出では切断通知を出さない", async () => {
    const players = await startMatch();
    await syncBoth(players);
    await enterOperation(players);
    await players.B.session.leave();
    await vi.waitFor(() => expect(players.A.aborted).toHaveLength(1), { timeout: 3000 });
    expect(players.A.aborted[0]).toMatchObject({ turn: 1, reason: "participantLeft" });
    await vi.waitFor(() => expect(players.A.disconnected).toHaveLength(1), { timeout: 3000 });
    expect(players.B.disconnected).toEqual([]);
  });

  it("入室済みの人に入室期限切れの通知が届く", { timeout: 40_000 }, async () => {
    const matches = await findMatch();
    const lone = await enter(matches[0]!);
    const room = matchMaker.getLocalRoomById(lone.session.roomId) as unknown as CoopGameRoom;
    // 入室手続きが完了する前の接続には通知が届かないことがあるので少し待つ
    await new Promise((r) => setTimeout(r, 300));
    expect(await room.checkEntryDeadline(Date.now() - 1000)).toMatchObject({ status: "expired" });
    await vi.waitFor(() => expect(lone.expired).toEqual([{ roomId: lone.session.roomId }]), { timeout: 3000 });
    // 未使用の席予約が残るルームは、席予約の有効時間（20秒）が過ぎてから破棄される。破棄を待ってから次へ進む
    await vi.waitFor(() => expect(matchMaker.getLocalRoomById(lone.session.roomId)).toBeUndefined(), {
      timeout: 30_000,
      interval: 100,
    });
  });

  it("ソロの入室・初期状態の取得は従来どおり", async () => {
    const solo = await joinSoloRoom(url);
    expect(solo.initialState.turnState.turn).toBe(1);
    await solo.leave();
  });
});
