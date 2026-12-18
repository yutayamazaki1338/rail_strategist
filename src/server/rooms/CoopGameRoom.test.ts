/**
 * 協力プレイのサーバー側同期基盤の結合テスト（docs/14 7章、docs/03 工程8）。
 * 実際に Colyseus のサーバーを起動し、SDK の2クライアントで、既存のマッチングから入室して同期の流れを検証する。
 * 操作タイマー（会社別の60秒）を実時間で確認するテストが1つだけある。会社別の締切の検証は、片社の締切時刻だけを
 * 間近に書き換えて、実時間の60秒を待たずに確かめる。
 */

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { matchMaker } from "@colyseus/core";
import { Client, type Room } from "@colyseus/sdk";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createPresetGameState } from "../../shared/engine/createPresetGameState";
import type {
  CoopAbortedMessage,
  CoopRejectCode,
  CoopRejection,
  CoopRequestAccepted,
  CoopStateMessage,
  CoopTurnResolvedMessage,
  EntryExpiredMessage,
  MatchFoundMessage,
} from "../../shared/messages/protocol";
import {
  COOP_BOT_GAME_ROOM,
  COOP_GAME_ROOM,
  COOP_MESSAGE,
  MATCH_ENTRY_MESSAGE,
  MATCHMAKING_MESSAGE,
  MATCHMAKING_ROOM,
} from "../../shared/messages/protocol";
import { isBlock } from "../../shared/types/board";
import type { CompanyId, GameState } from "../../shared/types/game";
import { COMPANY_IDS, getOtherCompany, TOTAL_TURNS } from "../../shared/types/game";
import type { PassengerCounts } from "../../shared/types/passenger";
import { DECK_KINDS } from "../../shared/types/passenger";
import { loadPreset } from "../engine/loadPreset";
import { createGameServer } from "../gameServer";
import { CoopGameRoom } from "./CoopGameRoom";
import { MAX_GAME_ROOMS } from "./roomCapacity";

// ---------------------------------------------------------------------------
// 初期配置（config/presets/normal.json）から決まる定数
// ---------------------------------------------------------------------------

const PRESET = loadPreset();

/** 初期配置で、拠点に格納されている最後の編成のID（先頭の編成とは別の編成を、盤面へ置く検証用に使う）。 */
function lastStoredIn(facilityId: string): string {
  const trains = PRESET.initialSetup.trains.filter((t) => t.placement.where === "facility" && t.placement.facilityId === facilityId);
  const train = trains.at(-1);
  if (!train) throw new Error(`初期配置に拠点 ${facilityId} の編成がありません`);
  return train.id;
}

/** 初期配置で、拠点に格納されている先頭の編成のID。 */
function storedIn(facilityId: string): string {
  const train = PRESET.initialSetup.trains.find((t) => t.placement.where === "facility" && t.placement.facilityId === facilityId);
  if (!train) throw new Error(`初期配置に拠点 ${facilityId} の編成がありません`);
  return train.id;
}

/**
 * 検証に使う編成：各社の直通境界へ進める位置の編成と、車両基地に格納された編成。
 * 初期配置は全編成が車両基地なので、running の2編成は startRunningMatch で駅構内の本線へ置く。
 */
const NODE_IDS = { aStart: "A-BEX-B-MAIN", bStart: "B-LAR-G-MAIN", aDepot: "A-DEPOT", bDepot: "B-DEPOT" } as const;
const TRAIN_IDS = {
  aRunning: lastStoredIn(NODE_IDS.aDepot),
  bRunning: lastStoredIn(NODE_IDS.bDepot),
  aStored: storedIn(NODE_IDS.aDepot),
  bStored: storedIn(NODE_IDS.bDepot),
} as const;

const referenceState = (): GameState => createPresetGameState(PRESET, { gameId: "reference", now: 0, seed: 1, mode: "multi" });

/** 会社の編成のID（初期配置）。 */
const trainIdsOf = (company: CompanyId): string[] =>
  Object.values(referenceState().trains).filter((t) => t.owner === company).map((t) => t.id);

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

// ---------------------------------------------------------------------------
// ヘルパー
// ---------------------------------------------------------------------------

/** 1人分の接続。受け取った通知と応答をすべて記録する（秘匿の検査に使う）。 */
interface Player {
  company: CompanyId;
  room: Room;
  states: CoopStateMessage[];
  resolved: CoopTurnResolvedMessage[];
  aborted: CoopAbortedMessage[];
  /** 受け取ったすべてのペイロード（通知・応答・拒否理由）。 */
  received: unknown[];
}

type Reply<T> = { ok: true; value: T } | { ok: false; rejection: CoopRejection };

/** テストごとに閉じる接続。 */
const cleanups: (() => Promise<unknown>)[] = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((close) => close().catch(() => {})));
});

/** 2クライアントが既存のマッチングで成立するまで進める（入室はしない）。 */
async function findMatch() {
  const clients = [new Client(url), new Client(url)] as const;
  const waiting = [await clients[0].joinOrCreate(MATCHMAKING_ROOM), await clients[1].joinOrCreate(MATCHMAKING_ROOM)];
  cleanups.push(...waiting.map((room) => () => room.leave()));
  const found = waiting.map(
    (room) => new Promise<MatchFoundMessage>((resolve) => room.onMessage(MATCHMAKING_MESSAGE.matchFound, resolve)),
  );
  for (const room of waiting) room.send(MATCHMAKING_MESSAGE.startSearch);
  const matches = await Promise.all(found);
  return { clients, matches };
}

/** 席予約で入室し、通知の受信を登録する（同期の開始＝coopInitialState の要求は別）。 */
async function enter(client: Client, match: MatchFoundMessage): Promise<Player> {
  const room = await client.consumeSeatReservation(match.entry);
  cleanups.push(() => room.leave());
  const player: Player = { company: match.company, room, states: [], resolved: [], aborted: [], received: [] };
  room.onMessage(COOP_MESSAGE.stateUpdated, (m: CoopStateMessage) => {
    player.states.push(m);
    player.received.push(m);
  });
  room.onMessage(COOP_MESSAGE.turnResolved, (m: CoopTurnResolvedMessage) => {
    player.resolved.push(m);
    player.received.push(m);
  });
  room.onMessage(COOP_MESSAGE.aborted, (m: CoopAbortedMessage) => {
    player.aborted.push(m);
    player.received.push(m);
  });
  return player;
}

/** マッチングから2人が入室するまで。 */
async function startMatch(): Promise<Record<CompanyId, Player>> {
  const { clients, matches } = await findMatch();
  const players = await Promise.all(matches.map((match, i) => enter(clients[i]!, match)));
  const byCompany = Object.fromEntries(players.map((p) => [p.company, p])) as Record<CompanyId, Player>;
  expect(Object.keys(byCompany).sort()).toEqual(["A", "B"]);
  return byCompany;
}

/**
 * 入室後のルームの確定状態で、各社の車両基地の最後の編成を直通境界へ進める本線に進行状態で置く
 * （TRAIN_IDS.aRunning / bRunning。基地の格納リストからも外す）。
 */
function placeRunningTrains(roomId: string): void {
  const room = matchMaker.getLocalRoomById(roomId) as unknown as { session?: { state: GameState } } | undefined;
  const state = room?.session?.state;
  if (!state) throw new Error(`ルーム ${roomId} の状態が見つかりません`);
  const placements = [
    { trainId: TRAIN_IDS.aRunning, depotId: NODE_IDS.aDepot, blockId: NODE_IDS.aStart },
    { trainId: TRAIN_IDS.bRunning, depotId: NODE_IDS.bDepot, blockId: NODE_IDS.bStart },
  ];
  for (const { trainId, depotId, blockId } of placements) {
    const depot = state.board.nodes[depotId] as { storedTrainIds: string[] };
    depot.storedTrainIds = depot.storedTrainIds.filter((id) => id !== trainId);
    state.trains[trainId]!.placement = { where: "block", blockId };
    state.trains[trainId]!.control = { motion: "go", selectedEdgeId: null };
  }
}

/** startMatch のあと、両社の running 編成を盤面へ置いた状態で始める。 */
async function startRunningMatch(): Promise<Record<CompanyId, Player>> {
  const players = await startMatch();
  placeRunningTrains(players.A.room.roomId);
  return players;
}

async function request<T = unknown>(player: Player, type: string, payload?: unknown): Promise<Reply<T>> {
  try {
    const value = await player.room.request<unknown, T>(type, payload);
    player.received.push(value);
    return { ok: true, value };
  } catch (e) {
    if (e instanceof Error && e.name === "rejected") {
      const rejection = (e as Error & { reason: CoopRejection }).reason;
      player.received.push(rejection);
      return { ok: false, rejection };
    }
    throw e;
  }
}

function accepted<T>(reply: Reply<T>): T {
  if (!reply.ok) throw new Error(`拒否されました: ${reply.rejection.code}`);
  return reply.value;
}

function expectRejected(reply: Reply<unknown>, code: CoopRejectCode): CoopRejection {
  expect(reply.ok).toBe(false);
  if (reply.ok) throw new Error("拒否されるはずの要求が受理されました");
  expect(reply.rejection.code).toBe(code);
  return reply.rejection;
}

const initialStateOf = async (player: Player) => accepted(await request<CoopStateMessage>(player, COOP_MESSAGE.initialState));
const noop = (turn: number) => ({ turn, trains: {}, exitReservations: {} });
const trainOrder = (turn: number, trainId: string, motion: "go" | "stop") => ({
  turn,
  trains: { [trainId]: { motion, selectedEdgeId: null } },
  exitReservations: {},
});

/**
 * 両社が操作を開始する。第1ターンは両社が同期を開始して Ready、第2ターン以降は各社の開始通知（beginTurn、
 * 実際の画面では演出終了後に自動で送る）。操作開始の通知（応答とは別に届く）が両社に届くまで待つ。
 */
async function enterOperation(players: Record<CompanyId, Player>, turn = 1): Promise<void> {
  if (turn === 1) {
    for (const company of COMPANY_IDS) await initialStateOf(players[company]);
    for (const company of COMPANY_IDS) accepted(await request<CoopRequestAccepted>(players[company], COOP_MESSAGE.ready, { turn }));
  } else {
    for (const company of COMPANY_IDS) accepted(await request<CoopRequestAccepted>(players[company], COOP_MESSAGE.beginTurn, { turn }));
  }
  await vi.waitFor(
    () => {
      for (const company of COMPANY_IDS) {
        expect(players[company].states.at(-1)).toMatchObject({
          operation: "operating",
          view: { turnState: { turn, timer: { phase: "operation" } } },
        });
      }
    },
    { timeout: 3000, interval: 20 },
  );
}

/** 協力プレイ用ルームの内部（会社別の開始・締切）。片社の締切だけを間近にする検証に使う。 */
interface RoomInternals {
  session: { own: Record<CompanyId, { startedAt: number; endsAt: number } | null> };
  armDeadlineTimer(): void;
}
const internalsOf = (roomId: string): RoomInternals => {
  const room = matchMaker.getLocalRoomById(roomId) as unknown as RoomInternals | undefined;
  if (!room?.session) throw new Error(`ルーム ${roomId} が見つかりません`);
  return room;
};

/** 現在のターンを、両社の操作確定で解決するまで進める。orders で会社ごとの操作を指定できる。 */
async function playTurn(
  players: Record<CompanyId, Player>,
  orders: Partial<Record<CompanyId, (turn: number) => unknown>> = {},
): Promise<number> {
  const turn = players.A.resolved.length + 1;
  await enterOperation(players, turn);
  for (const company of COMPANY_IDS) {
    const order = orders[company]?.(turn) ?? noop(turn);
    accepted(await request<CoopRequestAccepted>(players[company], COOP_MESSAGE.commitTurn, order));
  }
  await vi.waitFor(() => expect(COMPANY_IDS.every((c) => players[c].resolved.length === turn)).toBe(true), {
    timeout: 5000,
    interval: 20,
  });
  return turn;
}

const latestView = (player: Player) => player.resolved.at(-1)!.resolution.state;

/**
 * 相手会社の内部情報のID（相手の内部ノード・駅・編成・山札のカード）。受信者に届いてはいけないもの。
 * 編成は境界に入ると受け取る側に見えるので、直通境界へ進める編成（各社の running）は含めない。
 * 複数ターンにわたって進めたあとは、他の編成も境界を越えうるので、trains: false で編成を除く。
 */
function foreignIds(viewer: CompanyId, { trains: includeTrains = true } = {}): string[] {
  const reference = referenceState();
  const other = getOtherCompany(viewer);
  const nodes = Object.values(reference.board.nodes)
    .filter((n) => n.company === other && !(isBlock(n) && n.location === "border"))
    .map((n) => n.id);
  const stations = Object.values(reference.board.stations).filter((s) => s.company === other).map((s) => s.id);
  const cards = DECK_KINDS.flatMap((k) => reference.decks[other][k].drawPile.map((c) => c.id));
  const crossing = other === "A" ? TRAIN_IDS.aRunning : TRAIN_IDS.bRunning;
  const trains = includeTrains ? trainIdsOf(other).filter((id) => id !== crossing) : [];
  return [...nodes, ...stations, ...cards, ...trains];
}

/** 入室後のルームの確定状態の駅に待機乗客を置く（初期配置の待機乗客は 0 人なので、回収・受け渡しの検証に使う）。 */
function seedWaiting(roomId: string, stationId: string, waiting: Partial<PassengerCounts>): void {
  const room = matchMaker.getLocalRoomById(roomId) as unknown as { session?: { state: GameState } } | undefined;
  const station = room?.session?.state.board.stations[stationId];
  if (!station) throw new Error(`ルーム ${roomId} の駅 ${stationId} が見つかりません`);
  station.waiting = { ...station.waiting, ...waiting };
}

/** 秘匿対象の項目名（乱数・ログ・山札の中身・車両ストック・設定・生の確定状態）。 */
const FORBIDDEN_FRAGMENTS = ['"rngState"', '"turnLogs"', '"decks"', '"vehicleStock"', '"specialSchedule"', '"penaltyValues"', '"composition"', '"drawPile":[', '"discardPile":[', '"log"', '"messages"'];

function expectNoLeak(payloads: unknown[], ids: string[]): void {
  const json = JSON.stringify(payloads);
  for (const id of ids) expect(json, `漏洩: ${id}`).not.toContain(`"${id}"`);
  for (const fragment of FORBIDDEN_FRAGMENTS) expect(json, `漏洩: ${fragment}`).not.toContain(fragment);
}

/** 協力プレイ用ルームの内部（タイマー）を観察する。 */
function deadlineTimerOf(roomId: string): unknown {
  const room = matchMaker.getLocalRoomById(roomId) as unknown as { deadlineTimer?: unknown } | undefined;
  return room?.deadlineTimer;
}

async function expectRoomDisposed(roomId: string, timeout = 3000): Promise<void> {
  await vi.waitFor(() => expect(matchMaker.getLocalRoomById(roomId)).toBeUndefined(), { timeout, interval: 20 });
}

/**
 * 協力プレイ用ルームを空きがなくなるまで作り、確保できた室数を返す（作ったルームはすべて閉じる）。
 * 枠が解放されていなければ、10室に満たない。
 */
async function countFreeRoomSlots(): Promise<number> {
  await vi.waitFor(async () => expect(await matchMaker.query({ name: COOP_GAME_ROOM })).toHaveLength(0), {
    timeout: 5000,
    interval: 50,
  });
  const created: string[] = [];
  try {
    for (;;) {
      try {
        created.push((await matchMaker.createRoom(COOP_GAME_ROOM, {})).roomId);
      } catch {
        break;
      }
    }
  } finally {
    await Promise.all(created.map((id) => matchMaker.getLocalRoomById(id)?.disconnect()));
  }
  await vi.waitFor(async () => expect(await matchMaker.query({ name: COOP_GAME_ROOM })).toHaveLength(0), {
    timeout: 5000,
    interval: 50,
  });
  return created.length;
}

// ---------------------------------------------------------------------------
// 1. 入室・初期状態
// ---------------------------------------------------------------------------

describe("入室と初期状態", () => {
  it("マッチングから入室すると A社・B社が割り当てられ、会社別の初期状態を受け取る", async () => {
    const players = await startMatch();
    expect(players.A.room.roomId).toBe(players.B.room.roomId);

    const states = { A: await initialStateOf(players.A), B: await initialStateOf(players.B) };
    for (const company of COMPANY_IDS) {
      const { view } = states[company];
      expect(view.viewer).toBe(company);
      expect(view.gameId).toBe(players.A.room.roomId);
      expect(view.status).toBe("playing");
      expect(view.turnState).toMatchObject({
        turn: 1,
        totalTurns: TOTAL_TURNS,
        readyByCompany: { A: false, B: false },
        submittedByCompany: { A: false, B: false },
      });
      expect(view.turnState.timer.phase).toBe("ready");
      expect(states[company].remainingMs).toBeNull();
      expect(states[company].operation).toBe("notStarted");
      // 自社の駅だけ（5駅）と、両社の境界ブロック
      expect(Object.values(view.board.stations)).toHaveLength(5);
      expect(Object.values(view.board.stations).every((s) => s.company === company)).toBe(true);
      expect(view.board.nodes["X-BORDER-G"]).toBeDefined();
      expect(view.board.nodes["X-BORDER-B"]).toBeDefined();
      // 自社の編成（車両基地15・終点車庫3）と、自社の山札の枚数のみ
      expect(Object.keys(view.trains).sort()).toEqual(trainIdsOf(company).sort());
      expect(Object.keys(view.trains)).toHaveLength(18);
      expect(DECK_KINDS.map((k) => view.deckCounts[k].drawPile)).toEqual([16, 5, 5, 5]);
    }
    // 両社で共通の情報は一致する
    expect(states.A.view.turnState).toEqual(states.B.view.turnState);
    expect(states.A.revision).toBe(states.B.revision);
    expect(states.A.view.score).toEqual(states.B.view.score);

    // 同期要求を繰り返しても状態は変わらない
    expect((await initialStateOf(players.A)).revision).toBe(states.A.revision);
    expectNoLeak(players.A.received, foreignIds("A"));
    expectNoLeak(players.B.received, foreignIds("B"));
  });

  it("正式な初期配置（各社の車両基地15編成・終点車庫3編成・駅構内と線路上は空）で始まり、車両ストックや設定は配信されない", async () => {
    const players = await startMatch();
    for (const company of COMPANY_IDS) {
      const { view } = await initialStateOf(players[company]);
      const own = Object.values(view.trains);
      expect(own.filter((t) => t.placement.where === "block")).toHaveLength(0);
      expect(own.filter((t) => t.placement.where === "facility")).toHaveLength(18);
      const at = (facilityId: string) =>
        own.filter((t) => t.placement.where === "facility" && t.placement.facilityId === facilityId).map((t) => t.id);
      expect(at(`${company}-DEPOT`)).toHaveLength(15);
      expect(at(`${company}-GARAGE`).sort()).toEqual([`${company}-L16`, `${company}-L17`, `${company}-L18`]);
      expect(own.every((t) => t.owner === company)).toBe(true);
      expect(view.difficulty).toBe("normal");
      const json = JSON.stringify(players[company].received);
      for (const fragment of ["vehicleStock", "specialSchedule", "penaltyValues", "normalDrawsPerTurn"]) expect(json).not.toContain(fragment);
    }
  });

  it("両社の入室がそろうまではゲームが始まらず、そろうと同期済みの人へ開始が通知される", async () => {
    const { clients, matches } = await findMatch();
    const first = await enter(clients[0], matches[0]!);
    const before = await initialStateOf(first);
    expect(before.view.status).toBe("matching");
    expectRejected(await request(first, COOP_MESSAGE.ready, { turn: 1 }), "notStarted");
    expectRejected(await request(first, COOP_MESSAGE.beginTurn, { turn: 2 }), "notStarted");
    expectRejected(await request(first, COOP_MESSAGE.commitTurn, noop(1)), "notStarted");

    await enter(clients[1], matches[1]!);
    await vi.waitFor(() => expect(first.states.at(-1)?.view.status).toBe("playing"), { timeout: 3000, interval: 20 });
    expect(first.states.at(-1)!.revision).toBeGreaterThan(before.revision);
  });

  it("同期を始める前の Ready・操作確定は拒否される", async () => {
    const players = await startMatch();
    expectRejected(await request(players.A, COOP_MESSAGE.ready, { turn: 1 }), "notSynced");
    expectRejected(await request(players.A, COOP_MESSAGE.beginTurn, { turn: 2 }), "notSynced");
    expectRejected(await request(players.A, COOP_MESSAGE.commitTurn, noop(1)), "notSynced");
    // 同期前は通知も届かない
    await initialStateOf(players.B);
    accepted(await request(players.B, COOP_MESSAGE.ready, { turn: 1 }));
    await new Promise((r) => setTimeout(r, 200));
    expect(players.A.states).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// 2. ゲーム進行・同期
// ---------------------------------------------------------------------------

describe("Ready・操作フェーズ", () => {
  it("第1ターンの Ready が両社に同期され、両社そろうと各社60秒の操作フェーズに入る", async () => {
    const players = await startMatch();
    const init = await initialStateOf(players.A);
    await initialStateOf(players.B);

    const readyA = accepted(await request<CoopRequestAccepted>(players.A, COOP_MESSAGE.ready, { turn: 1 }));
    expect(readyA.turn).toBe(1);
    await vi.waitFor(() => expect(players.B.states.at(-1)?.view.turnState.readyByCompany).toEqual({ A: true, B: false }));
    for (const company of COMPANY_IDS) {
      const last = players[company].states.at(-1)!;
      expect(last.revision).toBeGreaterThan(init.revision);
      expect(last.view.turnState.timer.phase).toBe("ready");
      expect(last.remainingMs).toBeNull();
      expect(last.operation).toBe("notStarted");
    }
    expect(players.A.states.at(-1)!.revision).toBe(players.B.states.at(-1)!.revision);

    // 重複 Ready は受理されるが、状態は変わらず通知も増えない
    const count = players.B.states.length;
    expect(accepted(await request<CoopRequestAccepted>(players.A, COOP_MESSAGE.ready, { turn: 1 })).revision).toBe(readyA.revision);
    await new Promise((r) => setTimeout(r, 150));
    expect(players.B.states).toHaveLength(count);

    accepted(await request(players.B, COOP_MESSAGE.ready, { turn: 1 }));
    await vi.waitFor(() => expect(players.A.states.at(-1)?.view.turnState.timer.phase).toBe("operation"));
    for (const company of COMPANY_IDS) {
      const last = players[company].states.at(-1)!;
      const { timer } = last.view.turnState;
      // 共有のターン情報に締切は含めず、自社の残り時間は同期情報で受け取る
      expect(timer).toMatchObject({ phase: "operation", durationSec: 60, startedAt: 0, endsAt: null });
      expect(last.operation).toBe("operating");
      expect(last.remainingMs).toBeGreaterThan(55_000);
      expect(last.remainingMs).toBeLessThanOrEqual(60_000);
    }
    expect(players.A.states.at(-1)!.revision).toBe(players.B.states.at(-1)!.revision);
    expect(deadlineTimerOf(players.A.room.roomId)).toBeDefined();
  });
});

describe("操作確定とターン解決", () => {
  it("両社の操作確定で解決され、結果が会社別に届いて次のターンへ進む", async () => {
    const players = await startRunningMatch();
    seedWaiting(players.A.room.roomId, "A-ST-BEXLEY", { yellow: 1 });
    await enterOperation(players);

    // A社が停止を確定。確定済みの内容は相手に見えず、提出状況だけが両社に同期される
    accepted(await request(players.A, COOP_MESSAGE.commitTurn, trainOrder(1, TRAIN_IDS.aRunning, "stop")));
    await vi.waitFor(() => expect(players.B.states.at(-1)?.view.turnState.submittedByCompany).toEqual({ A: true, B: false }));
    expect(players.A.resolved).toHaveLength(0);
    expect(JSON.stringify(players.B.received)).not.toContain(`"${TRAIN_IDS.aRunning}"`);

    accepted(await request(players.B, COOP_MESSAGE.commitTurn, noop(1)));
    await vi.waitFor(() => expect(COMPANY_IDS.every((c) => players[c].resolved.length === 1)).toBe(true));

    for (const company of COMPANY_IDS) {
      const message = players[company].resolved[0]!;
      const { resolution } = message;
      expect(resolution).toMatchObject({ turn: 1, viewer: company });
      expect(resolution.state.turnState).toMatchObject({
        turn: 2,
        readyByCompany: { A: false, B: false },
        submittedByCompany: { A: false, B: false },
      });
      expect(resolution.state.turnState.timer.phase).toBe("ready");
      expect(message.remainingMs).toBeNull();
      // 次ターンは各社が演出後に開始通知を送るまで、操作を始めていない
      expect(message.operation).toBe("notStarted");
      expect(resolution.state.lastResolution?.turn).toBe(1);
      // 途中経過（移動後・回収後）も受信者の会社向けの状態
      expect(resolution.stages.afterMove.viewer).toBe(company);
      expect(resolution.stages.afterCollect.viewer).toBe(company);
    }
    expect(players.A.resolved[0]!.revision).toBe(players.B.resolved[0]!.revision);

    // 自社が停止した列車は、その場で黄色の乗客を回収する（A社）。B社の進行中の列車は境界へ進み、受け取ったA社に見える
    const a = latestView(players.A);
    expect(a.trains[TRAIN_IDS.aRunning]).toMatchObject({
      placement: { where: "block", blockId: NODE_IDS.aStart },
      control: { motion: "stop" },
      yellowPassengers: 1,
    });
    expect(a.trains[TRAIN_IDS.bRunning]?.placement).toEqual({ where: "block", blockId: "X-BORDER-G" });
    expect(players.A.resolved[0]!.resolution.events.trainsReceived).toEqual([TRAIN_IDS.bRunning]);
    expect(latestView(players.B).trains[TRAIN_IDS.bRunning]).toBeUndefined();
    expect(deadlineTimerOf(players.A.room.roomId)).toBeUndefined();
  });

  it("黄色の乗客を乗せた列車が境界へ入ると受け取る側に渡り、以降は受け取った側だけが操作できる", async () => {
    const players = await startRunningMatch();
    seedWaiting(players.A.room.roomId, "A-ST-BEXLEY", { yellow: 1 });
    // ターン1：A社が停止して黄色の乗客を回収。ターン2：進行して直通境界（B社が受け取る）へ入る
    await playTurn(players, { A: (turn) => trainOrder(turn, TRAIN_IDS.aRunning, "stop") });
    await playTurn(players, { A: (turn) => trainOrder(turn, TRAIN_IDS.aRunning, "go") });

    const toB = players.B.resolved[1]!.resolution;
    const toA = players.A.resolved[1]!.resolution;
    expect(toB.events.trainsReceived).toEqual([TRAIN_IDS.aRunning]);
    expect(toB.events.handoversReceived).toMatchObject([
      { trainId: TRAIN_IDS.aRunning, receiver: "B", passengers: 1 },
    ]);
    expect(toB.events.spawns.some((s) => s.reason === "received")).toBe(true);
    expect(toB.state.lastResolution?.trainsReceived).toEqual([TRAIN_IDS.aRunning]);
    // 黄色1人の輸送完了が、両社に同じチームの実績として届く
    expect(toB.state.score.yellowTransported).toBe(1);
    expect(toA.state.score.yellowTransported).toBe(1);
    expect(toB.state.trains[TRAIN_IDS.aRunning]?.placement).toEqual({ where: "block", blockId: "X-BORDER-B" });
    // 送った側からは境界上の列車が見えない
    expect(toA.events.handoversReceived).toEqual([]);
    expect(toA.state.trains[TRAIN_IDS.aRunning]).toBeUndefined();
    expect(toA.stages.afterMove.trains[TRAIN_IDS.aRunning]).toBeUndefined();
    expect(toA.events.spawns.some((s) => s.reason === "received")).toBe(false);

    // ターン3：B社が受け取った列車を操作できる。A社は送り出した列車を操作できない。B社は A社の駅へ進んだ自社の列車を操作できない
    await enterOperation(players, 3);
    expectRejected(await request(players.A, COOP_MESSAGE.commitTurn, trainOrder(3, TRAIN_IDS.aRunning, "stop")), "invalidActions");
    expect(latestView(players.A).trains[TRAIN_IDS.bRunning]).toBeDefined();
    expectRejected(await request(players.B, COOP_MESSAGE.commitTurn, trainOrder(3, TRAIN_IDS.bRunning, "stop")), "invalidActions");
    accepted(await request(players.B, COOP_MESSAGE.commitTurn, trainOrder(3, TRAIN_IDS.aRunning, "stop")));
    accepted(await request(players.A, COOP_MESSAGE.commitTurn, noop(3)));
    await vi.waitFor(() => expect(players.B.resolved).toHaveLength(3));
    expect(latestView(players.B).trains[TRAIN_IDS.aRunning]).toMatchObject({
      placement: { where: "block", blockId: "X-BORDER-B" },
      control: { motion: "stop" },
    });
  });

  it("締切（実時間60秒）に達すると、未提出の会社は操作状態を引き継いで一度だけ解決される", { timeout: 90_000 }, async () => {
    const players = await startRunningMatch();
    await enterOperation(players);
    // 自社の締切（サーバー時刻）は、通知時刻に残り時間を足したもの（共有のターン情報には含まれない）
    const lastA = players.A.states.at(-1)!;
    expect(lastA.view.turnState.timer.endsAt).toBeNull();
    const endsAt = lastA.serverNow + lastA.remainingMs!;

    // A社だけが停止を確定する。B社は未提出
    accepted(await request(players.A, COOP_MESSAGE.commitTurn, trainOrder(1, TRAIN_IDS.aRunning, "stop")));
    await new Promise((r) => setTimeout(r, 1500));
    expect(players.A.resolved).toHaveLength(0);
    expect(players.A.states.at(-1)!.view.turnState.timer.phase).toBe("operation");

    await vi.waitFor(() => expect(COMPANY_IDS.every((c) => players[c].resolved.length === 1)).toBe(true), {
      timeout: 70_000,
      interval: 200,
    });
    expect(Date.now()).toBeGreaterThanOrEqual(endsAt - 100);

    // A社の操作は適用され、B社の進行中の列車は引き継いだ「進行」で境界へ進む
    expect(latestView(players.A).trains[TRAIN_IDS.aRunning]?.control.motion).toBe("stop");
    expect(latestView(players.A).trains[TRAIN_IDS.bRunning]?.placement).toEqual({ where: "block", blockId: "X-BORDER-G" });
    expect(players.A.resolved[0]!.resolution.state.turnState.turn).toBe(2);
    expect(deadlineTimerOf(players.A.room.roomId)).toBeUndefined();

    // 締切の解決は一度だけ。その後の同じターンへの操作は拒否される
    await new Promise((r) => setTimeout(r, 1500));
    for (const company of COMPANY_IDS) expect(players[company].resolved).toHaveLength(1);
    expectRejected(await request(players.B, COOP_MESSAGE.commitTurn, noop(1)), "staleTurn");
  });
});

describe("第2ターン以降の自動開始と会社別の締切", () => {
  it("各社の開始通知で別々の時刻に始まり、相手の開始を待たずに操作でき、重複した通知は何も変えない", async () => {
    const players = await startRunningMatch();
    await playTurn(players); // 第1ターン（両社のReadyで開始）
    const turn = 2;

    const first = accepted(await request<CoopRequestAccepted>(players.A, COOP_MESSAGE.beginTurn, { turn }));
    await vi.waitFor(
      () => expect(players.A.states.at(-1)).toMatchObject({ operation: "operating", view: { turnState: { turn } } }),
      { timeout: 3000, interval: 20 },
    );
    expect(players.A.states.at(-1)!.remainingMs).toBeGreaterThan(55_000);
    // B社にも状態は届くが、B社自身は開始前で、A社の開始時刻・残り時間は含まれない
    await vi.waitFor(
      () => expect(players.B.states.at(-1)).toMatchObject({ operation: "notStarted", remainingMs: null, view: { turnState: { turn } } }),
      { timeout: 3000, interval: 20 },
    );
    expect(players.B.states.at(-1)!.view.turnState.timer).toMatchObject({ startedAt: 0, endsAt: null });

    // 重複した開始通知は受理されるが、状態は変わらず通知も増えない
    const count = players.B.states.length;
    expect(accepted(await request<CoopRequestAccepted>(players.A, COOP_MESSAGE.beginTurn, { turn })).revision).toBe(first.revision);
    await new Promise((r) => setTimeout(r, 150));
    expect(players.B.states).toHaveLength(count);

    // B社が開始する前でも、A社は操作を確定できる。B社の確定は開始前なので拒否される
    expectRejected(await request(players.B, COOP_MESSAGE.commitTurn, noop(turn)), "wrongPhase");
    accepted(await request(players.A, COOP_MESSAGE.commitTurn, noop(turn)));
    expect(players.A.resolved).toHaveLength(1);

    // B社は遅れて開始しても、自分の開始から60秒を使える
    await new Promise((r) => setTimeout(r, 400));
    accepted(await request(players.B, COOP_MESSAGE.beginTurn, { turn }));
    await vi.waitFor(() => expect(players.B.states.at(-1)).toMatchObject({ operation: "operating", view: { turnState: { turn } } }), {
      timeout: 3000,
      interval: 20,
    });
    expect(players.B.states.at(-1)!.remainingMs).toBeGreaterThan(59_000);
    accepted(await request(players.B, COOP_MESSAGE.commitTurn, noop(turn)));
    await vi.waitFor(() => expect(COMPANY_IDS.every((c) => players[c].resolved.length === 2)).toBe(true));
    expect(players.A.resolved[1]!.resolution.state.turnState.turn).toBe(3);
  });

  it("古いターン・先のターンの開始通知と、第1ターンの Ready の再利用を拒否する", async () => {
    const players = await startRunningMatch();
    for (const company of COMPANY_IDS) await initialStateOf(players[company]);
    // 第1ターンは Ready で始める。開始通知は使えない
    expectRejected(await request(players.A, COOP_MESSAGE.beginTurn, { turn: 1 }), "wrongPhase");
    expectRejected(await request(players.A, COOP_MESSAGE.beginTurn, { turn: 2 }), "staleTurn");
    await playTurn(players);
    // 第2ターン：Ready は使えず、古い（第1ターン）・先（第3ターン）の開始通知も受け付けない
    expectRejected(await request(players.A, COOP_MESSAGE.ready, { turn: 2 }), "wrongPhase");
    expectRejected(await request(players.A, COOP_MESSAGE.beginTurn, { turn: 1 }), "staleTurn");
    expectRejected(await request(players.A, COOP_MESSAGE.beginTurn, { turn: 3 }), "staleTurn");
    expectRejected(await request(players.A, COOP_MESSAGE.beginTurn, {}), "staleTurn");
    expect(players.A.states.at(-1)!.operation).not.toBe("operating");
  });

  it("片社が自社の締切に達しても全体は解決されず、相手の受付は続き、相手の確定で一度だけ解決される", async () => {
    const players = await startRunningMatch();
    await playTurn(players);
    await enterOperation(players, 2);
    const roomId = players.A.room.roomId;

    // A社の締切だけを間近にする（実時間の60秒を待たないための検証用の書き換え）
    const room = internalsOf(roomId);
    room.session.own.A!.endsAt = Date.now() + 300;
    room.armDeadlineTimer();

    await vi.waitFor(() => expect(players.A.states.at(-1)).toMatchObject({ operation: "closed", remainingMs: null }), {
      timeout: 3000,
      interval: 20,
    });
    // B社は操作中のまま（自社の残り時間が通知される）で、全体はまだ解決されない
    await vi.waitFor(() => expect(players.B.states.at(-1)).toMatchObject({ operation: "operating" }), { timeout: 3000, interval: 20 });
    expect(players.B.states.at(-1)!.remainingMs).toBeGreaterThan(50_000);
    for (const company of COMPANY_IDS) expect(players[company].resolved).toHaveLength(1);
    expect(deadlineTimerOf(roomId)).toBeDefined(); // 残りの会社の締切に予約し直している

    expectRejected(await request(players.A, COOP_MESSAGE.commitTurn, noop(2)), "deadlinePassed");
    accepted(await request(players.B, COOP_MESSAGE.commitTurn, noop(2)));
    await vi.waitFor(() => expect(COMPANY_IDS.every((c) => players[c].resolved.length === 2)).toBe(true));

    // 解決は一度だけで、予約は残らない
    await new Promise((r) => setTimeout(r, 500));
    for (const company of COMPANY_IDS) expect(players[company].resolved).toHaveLength(2);
    expect(deadlineTimerOf(roomId)).toBeUndefined();
  });

  it("第2ターンで片社だけ開始した状態の退出で中断され、締切の予約が残らず枠が戻る", async () => {
    const players = await startRunningMatch();
    const roomId = players.A.room.roomId;
    await playTurn(players);
    accepted(await request(players.A, COOP_MESSAGE.beginTurn, { turn: 2 }));
    expect(deadlineTimerOf(roomId)).toBeDefined();

    await players.B.room.leave();
    await vi.waitFor(() => expect(players.A.aborted).toHaveLength(1), { timeout: 3000, interval: 20 });
    expect(players.A.aborted[0]).toEqual({ gameId: roomId, turn: 2, reason: "participantLeft" });
    expect(deadlineTimerOf(roomId)).toBeUndefined();
    await expectRoomDisposed(roomId);
    expect(await countFreeRoomSlots()).toBe(MAX_GAME_ROOMS);
  });
});

// ---------------------------------------------------------------------------
// 3. 異常系・情報秘匿
// ---------------------------------------------------------------------------

describe("不正な要求の拒否", () => {
  it("フェーズ・ターンが違う Ready・操作確定を拒否する", async () => {
    const players = await startMatch();
    for (const company of COMPANY_IDS) await initialStateOf(players[company]);
    expectRejected(await request(players.A, COOP_MESSAGE.commitTurn, noop(1)), "wrongPhase");
    expectRejected(await request(players.A, COOP_MESSAGE.ready, { turn: 2 }), "staleTurn");
    expectRejected(await request(players.A, COOP_MESSAGE.ready, { turn: "1" }), "staleTurn");
    expectRejected(await request(players.A, COOP_MESSAGE.ready), "staleTurn");

    for (const company of COMPANY_IDS) accepted(await request(players[company], COOP_MESSAGE.ready, { turn: 1 }));
    expectRejected(await request(players.A, COOP_MESSAGE.ready, { turn: 1 }), "wrongPhase");
    expectRejected(await request(players.A, COOP_MESSAGE.commitTurn, noop(2)), "staleTurn");
  });

  it("他社の列車・拠点への操作や壊れた操作を、相手の情報を明かさずに拒否し、状態を変えない", async () => {
    const players = await startRunningMatch();
    await enterOperation(players);
    const before = await initialStateOf(players.A);

    const attempts: unknown[] = [
      trainOrder(1, TRAIN_IDS.bRunning, "stop"),
      trainOrder(1, "Z-T9", "stop"),
      { turn: 1, trains: {}, exitReservations: { [NODE_IDS.bDepot]: [] } },
      { turn: 1, trains: { [TRAIN_IDS.aRunning]: { motion: "go", selectedEdgeId: "E-NONE" } }, exitReservations: {} },
      { turn: 1, trains: { [TRAIN_IDS.aRunning]: { motion: "fly", selectedEdgeId: null } }, exitReservations: {} },
      { turn: 1, trains: [], exitReservations: {} },
      "操作",
      null,
    ];
    for (const attempt of attempts) {
      const rejection = expectRejected(await request(players.A, COOP_MESSAGE.commitTurn, attempt), "invalidActions");
      expect(rejection.message).not.toMatch(/[A-Z]-(L\d+|DEPOT)|Z-T9|E-NONE/);
    }

    // 拒否では提出済みにならず、状態と revision も変わらない
    const after = await initialStateOf(players.A);
    expect(after.revision).toBe(before.revision);
    expect(after.view.turnState.submittedByCompany).toEqual({ A: false, B: false });
    expect(after.view.trains[TRAIN_IDS.aRunning]!.control.motion).toBe("go");
    expect(players.B.states.at(-1)!.revision).toBe(before.revision);
  });

  it("二重提出と、解決後の同じターンへの提出を拒否し、解決は一度だけ行われる", async () => {
    const players = await startRunningMatch();
    await enterOperation(players);
    accepted(await request(players.A, COOP_MESSAGE.commitTurn, trainOrder(1, TRAIN_IDS.aRunning, "stop")));
    expectRejected(await request(players.A, COOP_MESSAGE.commitTurn, noop(1)), "alreadySubmitted");
    accepted(await request(players.B, COOP_MESSAGE.commitTurn, noop(1)));
    await vi.waitFor(() => expect(COMPANY_IDS.every((c) => players[c].resolved.length === 1)).toBe(true));

    expectRejected(await request(players.A, COOP_MESSAGE.commitTurn, noop(1)), "staleTurn");
    expectRejected(await request(players.B, COOP_MESSAGE.commitTurn, noop(1)), "staleTurn");
    await new Promise((r) => setTimeout(r, 300));
    for (const company of COMPANY_IDS) expect(players[company].resolved).toHaveLength(1);
    // 最初の確定内容（停止）が使われ、二重提出の内容は使われていない
    expect(latestView(players.A).trains[TRAIN_IDS.aRunning]?.control.motion).toBe("stop");
  });
});

describe("情報秘匿", () => {
  it("両社が受け取るすべてのペイロードに、相手の非公開情報（盤面・山札・乱数・ログ・未確定操作）がない", async () => {
    const players = await startRunningMatch();
    await enterOperation(players);
    accepted(await request(players.A, COOP_MESSAGE.commitTurn, trainOrder(1, TRAIN_IDS.aRunning, "stop")));
    await vi.waitFor(() => expect(players.B.states.at(-1)?.view.turnState.submittedByCompany.A).toBe(true));

    // 解決前：B社には A社の列車（自社に来る前）の情報が一切届かない
    expectNoLeak(players.B.received, [...foreignIds("B"), TRAIN_IDS.aRunning]);
    expectNoLeak(players.A.received, [...foreignIds("A"), TRAIN_IDS.bRunning]);

    accepted(await request(players.B, COOP_MESSAGE.commitTurn, noop(1)));
    await vi.waitFor(() => expect(COMPANY_IDS.every((c) => players[c].resolved.length === 1)).toBe(true));

    // 解決後（途中経過・イベントを含む）
    for (const company of COMPANY_IDS) {
      expectNoLeak(players[company].received, foreignIds(company));
      const json = JSON.stringify(players[company].resolved);
      expect(json).not.toContain("CARD");
    }
  });
});

describe("複数ルーム", () => {
  it("ルーム間で状態が独立している", async () => {
    const first = await startRunningMatch();
    const second = await startRunningMatch();
    expect(first.A.room.roomId).not.toBe(second.A.room.roomId);
    const before = await initialStateOf(second.A);
    await initialStateOf(second.B);
    expect(before.view.gameId).toBe(second.A.room.roomId);

    await playTurn(first, { A: (turn) => trainOrder(turn, TRAIN_IDS.aRunning, "stop") });
    expect(first.A.resolved).toHaveLength(1);

    // 2つ目のルームは、1つ目の Ready・提出・解決の影響を受けない
    const after = await initialStateOf(second.A);
    expect(after.revision).toBe(before.revision);
    expect(after.view.turnState).toEqual(before.view.turnState);
    expect(after.view.turnState.turn).toBe(1);
    expect(after.view.trains[TRAIN_IDS.aRunning]).toMatchObject({
      placement: { where: "block", blockId: NODE_IDS.aStart },
      control: { motion: "go" },
    });
    expect(second.A.states).toHaveLength(0);
    expect(second.B.resolved).toHaveLength(0);

    // 2つ目のルームを進めても、1つ目は変わらない
    const firstView = latestView(first.A);
    await playTurn(second);
    expect(latestView(first.A)).toEqual(firstView);
    expect(first.A.resolved).toHaveLength(1);
  });
});

describe("プリセットの設定", () => {
  it("ルームが読み込んだ設定（通常ドロー枚数）が毎ターンの解決に使われる", async () => {
    const turnSpawns = (players: Record<CompanyId, Player>) =>
      players.A.resolved[0]!.resolution.events.spawns.filter((s) => s.reason === "turn").length;

    const normal = await startMatch();
    await playTurn(normal);
    expect(turnSpawns(normal)).toBeGreaterThan(0);

    const noDraws = { ...PRESET, deck: { ...PRESET.deck, normalDrawsPerTurn: 0 } };
    const spy = vi.spyOn(CoopGameRoom.prototype as unknown as { loadGamePreset(): unknown }, "loadGamePreset");
    spy.mockImplementationOnce(() => noDraws);
    try {
      const configured = await startMatch();
      await playTurn(configured);
      expect(turnSpawns(configured)).toBe(0);
    } finally {
      spy.mockRestore();
    }
  });

  it("プリセットの検証に失敗するとルームの作成を拒否し、確保した枠を戻す", async () => {
    const spy = vi.spyOn(CoopGameRoom.prototype as unknown as { loadGamePreset(): unknown }, "loadGamePreset");
    spy.mockImplementationOnce(() => {
      throw new Error("プリセットの検証に失敗しました");
    });
    try {
      await expect(matchMaker.createRoom(COOP_GAME_ROOM, {})).rejects.toThrow();
    } finally {
      spy.mockRestore();
    }
    expect(await countFreeRoomSlots()).toBe(MAX_GAME_ROOMS);
  });
});

// ---------------------------------------------------------------------------
// 4. 終了・リソース管理
// ---------------------------------------------------------------------------

describe("ゲームの終了と退出", () => {
  it("50ターンで終了し、最終スコアが両社で一致し、以降の要求は拒否され、全員退出でルームが破棄されて枠が戻る", { timeout: 120_000 }, async () => {
    const players = await startMatch();
    const roomId = players.A.room.roomId;
    for (let turn = 1; turn <= TOTAL_TURNS; turn++) await playTurn(players);

    for (const company of COMPANY_IDS) {
      const { resolved } = players[company];
      expect(resolved).toHaveLength(TOTAL_TURNS);
      expect(resolved.map((m) => m.resolution.turn)).toEqual(Array.from({ length: TOTAL_TURNS }, (_, i) => i + 1));
      const revisions = resolved.map((m) => m.revision);
      expect(revisions.every((r, i) => i === 0 || r > revisions[i - 1]!)).toBe(true);
      const last = latestView(players[company]);
      expect(last.status).toBe("finished");
      expect(last.turnState.timer.phase).toBe("finished");
      expect(last.turnState.turn).toBe(TOTAL_TURNS);
      // 最終チーム減点 = 会社別の減点の合計 − 黄色の輸送完了人数（下限0）。会社別の内訳は残る
      const { score } = last;
      expect(score.teamTotal).toBe(Math.max(0, score.byCompany.A.total + score.byCompany.B.total - score.yellowTransported));
      expect(players[company].resolved.at(-1)!.operation).toBe("closed");
      expectNoLeak(players[company].received, foreignIds(company, { trains: false }));
    }
    expect(TOTAL_TURNS).toBe(50);
    expect(latestView(players.A).score).toEqual(latestView(players.B).score);
    expect(players.A.resolved.at(-1)!.revision).toBe(players.B.resolved.at(-1)!.revision);

    expectRejected(await request(players.A, COOP_MESSAGE.ready, { turn: TOTAL_TURNS }), "gameOver");
    expectRejected(await request(players.A, COOP_MESSAGE.beginTurn, { turn: TOTAL_TURNS }), "gameOver");
    expectRejected(await request(players.A, COOP_MESSAGE.beginTurn, { turn: TOTAL_TURNS + 1 }), "gameOver");
    expectRejected(await request(players.B, COOP_MESSAGE.commitTurn, noop(TOTAL_TURNS)), "gameOver");
    expect(deadlineTimerOf(roomId)).toBeUndefined();

    // 終了後の退出は中断ではない。両者が退出するとルームが破棄され、枠が戻る
    await players.A.room.leave();
    await new Promise((r) => setTimeout(r, 200));
    expect(players.B.aborted).toHaveLength(0);
    expect(matchMaker.getLocalRoomById(roomId)).toBeDefined();
    await players.B.room.leave();
    await expectRoomDisposed(roomId);
    expect(await countFreeRoomSlots()).toBe(MAX_GAME_ROOMS);
  });

  it("操作フェーズ中の退出で、相手に中断が通知され、タイマーが解除されルームの枠が戻る", async () => {
    const players = await startMatch();
    const roomId = players.A.room.roomId;
    await enterOperation(players);
    expect(deadlineTimerOf(roomId)).toBeDefined();
    accepted(await request(players.A, COOP_MESSAGE.commitTurn, noop(1)));

    await players.A.room.leave();
    await vi.waitFor(() => expect(players.B.aborted).toHaveLength(1), { timeout: 3000, interval: 20 });
    expect(players.B.aborted[0]).toEqual({ gameId: roomId, turn: 1, reason: "participantLeft" });
    expect(deadlineTimerOf(roomId)).toBeUndefined();
    await expectRoomDisposed(roomId);
    expect(players.B.resolved).toHaveLength(0);
    expect(await countFreeRoomSlots()).toBe(MAX_GAME_ROOMS);
  });

  it("接続が切れた（同意のない退出）場合も中断する", async () => {
    const players = await startMatch();
    const roomId = players.A.room.roomId;
    for (const company of COMPANY_IDS) await initialStateOf(players[company]);

    await players.B.room.leave(false);
    await vi.waitFor(() => expect(players.A.aborted).toHaveLength(1), { timeout: 3000, interval: 20 });
    expect(players.A.aborted[0]).toMatchObject({ gameId: roomId, turn: 1, reason: "participantLeft" });
    await expectRoomDisposed(roomId);
    expect(await countFreeRoomSlots()).toBe(MAX_GAME_ROOMS);
  });
});

// ---------------------------------------------------------------------------
// 既存機能の維持（入室期限・Bot 用ルーム）
// ---------------------------------------------------------------------------

describe("既存の入室期限・Bot 用ルームの維持", () => {
  // 未使用の席予約が残るルームは、席予約の有効時間（20秒）が過ぎてから破棄される（Colyseus の仕様）
  it("ゲーム開始後は入室期限の判定でルームを閉じない（開始前に1人だけなら従来どおり期限切れにする）", { timeout: 40_000 }, async () => {
    const started = await startMatch();
    const startedRoom = matchMaker.getLocalRoomById(started.A.room.roomId) as unknown as CoopGameRoom;
    expect(await startedRoom.checkEntryDeadline(Date.now() - 1000)).toEqual({ status: "continued" });
    expect(startedRoom.clients).toHaveLength(2);

    const { clients, matches } = await findMatch();
    const lone = await enter(clients[0], matches[0]!);
    const expired = new Promise<EntryExpiredMessage>((resolve) => lone.room.onMessage(MATCH_ENTRY_MESSAGE.entryExpired, resolve));
    const room = matchMaker.getLocalRoomById(lone.room.roomId) as unknown as CoopGameRoom;
    // 入室の手続きが完了する前の接続には通知が届かないことがあるので、本番の判定（期限の20秒後）に合わせて少し待つ
    await new Promise((r) => setTimeout(r, 300));
    expect(await room.checkEntryDeadline(Date.now() - 1000)).toEqual({ status: "expired", entered: [lone.company] });
    expect(await expired).toEqual({ roomId: lone.room.roomId });
    await expectRoomDisposed(lone.room.roomId, 30_000);
  });

  it("Bot 用ルームにはゲーム同期を適用せず、入室・退出は従来どおり", async () => {
    const room = await matchMaker.createRoom(COOP_BOT_GAME_ROOM, {});
    const seat = await matchMaker.reserveSeatFor(room, {}, { company: "A" });
    const joined = await new Client(url).consumeSeatReservation(seat);
    cleanups.push(() => joined.leave());
    const player: Player = { company: "A", room: joined, states: [], resolved: [], aborted: [], received: [] };
    expectRejected(await request(player, COOP_MESSAGE.initialState), "notStarted");
    expectRejected(await request(player, COOP_MESSAGE.ready, { turn: 1 }), "notStarted");
    expectRejected(await request(player, COOP_MESSAGE.beginTurn, { turn: 2 }), "notStarted");
    expectRejected(await request(player, COOP_MESSAGE.commitTurn, noop(1)), "notStarted");
    await joined.leave();
    await expectRoomDisposed(room.roomId);
  });

  it("全テストのあとにルーム枠がすべて戻っている", async () => {
    expect(await countFreeRoomSlots()).toBe(MAX_GAME_ROOMS);
  });
});
