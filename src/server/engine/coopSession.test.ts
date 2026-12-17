import { afterEach, describe, expect, it, vi } from "vitest";
import { createPresetGameState } from "../../shared/engine/createPresetGameState";
import { getMoveOptions, resolveSampleTurn } from "../../shared/engine/resolveSampleTurn";
import { COOP_NODE_IDS, COOP_TRAIN_IDS, createCoopGameState } from "../../shared/fixtures/coopGameState";
import type { TurnActions } from "../../shared/messages/protocol";
import type { CompanyId, GameState } from "../../shared/types/game";
import { COMPANY_IDS, TOTAL_TURNS } from "../../shared/types/game";
import type { LocalTrain } from "../../shared/types/train";
import type { CoopResult, SessionEvent } from "./coopSession";
import { CoopSession } from "./coopSession";
import { loadPreset } from "./loadPreset";

const T0 = Date.UTC(2026, 0, 1, 0, 0, 0);
const LIMIT_MS = 60_000;
const A_TRAIN = COOP_TRAIN_IDS.aRunning;
const B_TRAIN = COOP_TRAIN_IDS.bRunning;

const initialState = (): GameState => createCoopGameState({ gameId: "room-1", now: T0, seed: 7 });
const noop = (turn: number): TurnActions => ({ turn, trains: {}, exitReservations: {} });
const stopOf = (turn: number, trainId: string): TurnActions => ({
  turn,
  trains: { [trainId]: { motion: "stop", selectedEdgeId: null } },
  exitReservations: {},
});

function expectOk<T>(result: CoopResult<T>): Extract<CoopResult<T>, { ok: true }> {
  if (!result.ok) throw new Error(`拒否されました: ${result.rejection.code}`);
  return result;
}

function expectRejected(result: CoopResult<unknown>, code: string): void {
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.rejection.code).toBe(code);
}

function expectResolved(event: SessionEvent | null) {
  if (event?.type !== "resolved") throw new Error(`解決されていません: ${event?.type ?? "null"}`);
  return event.outcome;
}

/** 開始済み（第1ターンの Ready 待ち）のセッション。 */
function startedSession(state: GameState = initialState()): CoopSession {
  const session = new CoopSession(state);
  session.start(T0);
  return session;
}

/** 両社が Ready にして操作フェーズに入ったセッション（操作開始は now）。 */
function operationSession(state?: GameState, now = T0): CoopSession {
  const session = startedSession(state);
  for (const company of COMPANY_IDS) expectOk(session.ready(company, session.state.turnState.turn, now));
  return session;
}

/** 現在のターンを両社が開始する。第1ターンは Ready、第2ターン以降は演出後の開始通知（beginTurn）。 */
function startTurn(session: CoopSession, now: number) {
  const turn = session.state.turnState.turn;
  for (const company of COMPANY_IDS) {
    expectOk(turn === 1 ? session.ready(company, turn, now) : session.beginTurn(company, turn, now));
  }
}

/** 現在のターンを、両社が開始して noop を提出し、解決する。 */
function playTurn(session: CoopSession, now: number) {
  const turn = session.state.turnState.turn;
  startTurn(session, now);
  expectOk(session.submit("A", noop(turn), now));
  return expectResolved(expectOk(session.submit("B", noop(turn), now)).event);
}

afterEach(() => vi.restoreAllMocks());

describe("開始と Ready", () => {
  it("開始前は Ready・提出を受け付けず、start で playing になる", () => {
    const session = new CoopSession(initialState());
    expect(session.state.status).toBe("matching");
    expectRejected(session.ready("A", 1, T0), "notStarted");
    expectRejected(session.submit("A", noop(1), T0), "notStarted");
    expect(session.resolveDue(T0 + LIMIT_MS)).toBeNull();

    const before = session.revision;
    expect(session.start(T0)).toBe(true);
    expect(session.state.status).toBe("playing");
    expect(session.state.turnState.timer.phase).toBe("ready");
    expect(session.revision).toBe(before + 1);
    expect(session.start(T0)).toBe(false);
    expect(session.revision).toBe(before + 1);
  });

  it("片社だけでは操作フェーズに進まず、重複 Ready は何も変えない", () => {
    const session = startedSession();
    const first = expectOk(session.ready("A", 1, T0));
    expect(first.changed).toBe(true);
    expect(session.state.turnState.timer.phase).toBe("ready");
    expect(session.state.turnState.readyByCompany).toEqual({ A: true, B: false });

    const revision = session.revision;
    const again = expectOk(session.ready("A", 1, T0 + 1000));
    expect(again.changed).toBe(false);
    expect(again.accepted.revision).toBe(revision);
    expect(session.revision).toBe(revision);
    expect(session.deadline).toBeNull();
  });

  it("両社が Ready になると操作フェーズに入り、その時刻から各社60秒を締切にする（共有のタイマーには締切を入れない）", () => {
    const session = startedSession();
    expectOk(session.ready("A", 1, T0));
    expect(session.getSyncInfo("A", T0 + 1000).operation).toBe("notStarted");
    expectOk(session.ready("B", 1, T0 + 5000));
    expect(session.state.turnState.timer).toEqual({
      phase: "operation",
      startedAt: T0 + 5000,
      endsAt: null,
      durationSec: 60,
    });
    expect(session.deadline).toBe(T0 + 5000 + LIMIT_MS);
    for (const company of COMPANY_IDS) {
      expect(session.getSyncInfo(company, T0 + 6000)).toMatchObject({ operation: "operating", remainingMs: LIMIT_MS - 1000 });
    }
  });

  it("別のターン・別のフェーズの Ready は拒否する", () => {
    const session = startedSession();
    expectRejected(session.ready("A", 2, T0), "staleTurn");
    expectRejected(session.ready("A", Number.NaN, T0), "staleTurn");
    for (const company of COMPANY_IDS) expectOk(session.ready(company, 1, T0));
    expectRejected(session.ready("A", 1, T0), "wrongPhase");
  });
});

describe("操作の受付判定", () => {
  it("正常な操作は受理するが、確定状態の列車にはまだ反映せず、提出状況だけが変わる", () => {
    const session = operationSession();
    const revision = session.revision;
    const accepted = expectOk(session.submit("A", stopOf(1, A_TRAIN), T0 + 1000));
    expect(accepted.event).toBeNull();
    expect(accepted.accepted).toEqual({ turn: 1, revision: revision + 1 });
    expect(session.state.trains[A_TRAIN]!.control.motion).toBe("go");
    expect(session.state.turnState.submittedByCompany).toEqual({ A: true, B: false });
  });

  it("操作フェーズ前の提出は wrongPhase", () => {
    const session = startedSession();
    expectRejected(session.submit("A", noop(1), T0), "wrongPhase");
  });

  it("不正な操作はすべて invalidActions で拒否し、確定状態も revision も変えない", () => {
    const edge = getMoveOptions(initialState().board, initialState().trains[A_TRAIN]!)[0]!;
    const cases: Record<string, unknown> = {
      他社の列車: stopOf(1, B_TRAIN),
      存在しない列車: stopOf(1, "Z-T9"),
      行けない移動先: { turn: 1, trains: { [A_TRAIN]: { motion: "go", selectedEdgeId: "E-NONE" } }, exitReservations: {} },
      他社の拠点の出庫予約: { turn: 1, trains: {}, exitReservations: { [COOP_NODE_IDS.bDepot]: [] } },
      motion不正: { turn: 1, trains: { [A_TRAIN]: { motion: "fly", selectedEdgeId: edge.id } }, exitReservations: {} },
      selectedEdgeId不正: { turn: 1, trains: { [A_TRAIN]: { motion: "go", selectedEdgeId: 5 } }, exitReservations: {} },
      予約値不正: { turn: 1, trains: {}, exitReservations: { [COOP_NODE_IDS.aDepot]: 5 } },
      予約が文字列: { turn: 1, trains: {}, exitReservations: { [COOP_NODE_IDS.aDepot]: "E-OUT-X" } },
      予約の要素が数値: { turn: 1, trains: {}, exitReservations: { [COOP_NODE_IDS.aDepot]: [5] } },
      存在しない出庫先の重複予約: { turn: 1, trains: {}, exitReservations: { [COOP_NODE_IDS.aDepot]: ["E-NONE", "E-NONE"] } },
      trains欠落: { turn: 1, exitReservations: {} },
      trainsが配列: { turn: 1, trains: [], exitReservations: {} },
      null: null,
      文字列: "操作",
      ターン欠落: { trains: {}, exitReservations: {} },
      constructorキー: JSON.parse('{"turn":1,"trains":{"constructor":{"motion":"go","selectedEdgeId":null}},"exitReservations":{}}'),
      protoキー: JSON.parse('{"turn":1,"trains":{"__proto__":{"motion":"go","selectedEdgeId":null}},"exitReservations":{}}'),
    };
    for (const [label, payload] of Object.entries(cases)) {
      const session = operationSession();
      const before = structuredClone(session.state);
      const revision = session.revision;
      const result = session.submit("A", payload, T0 + 1000);
      expectRejected(result, "invalidActions");
      if (!result.ok) expect(result.rejection.message, label).not.toMatch(/[A-Z]-(T\d|DEPOT)|Z-T9|E-NONE/);
      expect(session.state, label).toEqual(before);
      expect(session.revision, label).toBe(revision);
    }
  });

  it("対象ターンが違う提出は staleTurn、二重提出は alreadySubmitted（最初の操作は有効なまま）", () => {
    const session = operationSession();
    expectRejected(session.submit("A", noop(2), T0 + 1000), "staleTurn");
    expectOk(session.submit("A", stopOf(1, A_TRAIN), T0 + 1000));
    const revision = session.revision;
    expectRejected(session.submit("A", noop(1), T0 + 2000), "alreadySubmitted");
    expect(session.revision).toBe(revision);
    expectOk(session.submit("B", noop(1), T0 + 3000));
    // 最初の（停止の）操作が解決に使われている
    expect(session.state.trains[A_TRAIN]!.control.motion).toBe("stop");
  });

  it("締切の1ms前までは受理し、締切時刻以降は deadlinePassed", () => {
    const before = operationSession();
    expectOk(before.submit("A", noop(1), T0 + LIMIT_MS - 1));

    const at = operationSession();
    const state = structuredClone(at.state);
    expectRejected(at.submit("A", noop(1), T0 + LIMIT_MS), "deadlinePassed");
    expectRejected(at.submit("A", noop(1), T0 + LIMIT_MS + 5000), "deadlinePassed");
    expect(at.state).toEqual(state);
  });
});

describe("締切と未提出", () => {
  it("締切前の resolveDue は何もしない", () => {
    const session = operationSession();
    expect(session.resolveDue(T0 + LIMIT_MS - 1)).toBeNull();
    expect(session.state.turnState.turn).toBe(1);
  });

  it("両社が未提出のまま締切になると、既存の操作状態を引き継いで解決する", () => {
    const session = operationSession();
    const outcome = expectResolved(session.resolveDue(T0 + LIMIT_MS));
    expect(outcome.turn).toBe(1);
    expect(session.state.turnState.turn).toBe(2);
    // 進行のまま移動し、直通境界へ入る
    expect(session.state.trains[A_TRAIN]!.placement).toEqual({ where: "block", blockId: "X-BORDER-B" });
    expect(session.state.trains[B_TRAIN]!.placement).toEqual({ where: "block", blockId: "X-BORDER-G" });
  });

  it("片社だけ提出していれば、その操作を適用し、未提出の会社は引き継ぐ", () => {
    const session = operationSession();
    expectOk(session.submit("A", stopOf(1, A_TRAIN), T0 + 1000));
    expectResolved(session.resolveDue(T0 + LIMIT_MS));
    expect(session.state.trains[A_TRAIN]!.placement).toEqual({ where: "block", blockId: COOP_NODE_IDS.aStart });
    expect(session.state.trains[A_TRAIN]!.control.motion).toBe("stop");
    expect(session.state.trains[B_TRAIN]!.placement).toEqual({ where: "block", blockId: "X-BORDER-G" });
  });

  it("ターン指定が現在と違う（古いタイマー）なら解決しない", () => {
    const session = operationSession();
    expect(session.resolveDue(T0 + LIMIT_MS, 2)).toBeNull();
    expect(session.state.turnState.turn).toBe(1);
    expectResolved(session.resolveDue(T0 + LIMIT_MS, 1));
  });
});

describe("重複した解決の防止", () => {
  it("両社の提出で解決したあと、締切が来ても再解決しない", () => {
    const session = operationSession();
    expectOk(session.submit("A", noop(1), T0 + 1000));
    expectResolved(expectOk(session.submit("B", noop(1), T0 + 2000)).event);
    const revision = session.revision;
    expect(session.resolveDue(T0 + LIMIT_MS)).toBeNull();
    expect(session.state.turnState.turn).toBe(2);
    expect(session.revision).toBe(revision);
  });

  it("締切での解決は一度だけで、その後の提出・解決要求は無効", () => {
    const session = operationSession();
    expectOk(session.submit("A", noop(1), T0 + 1000));
    expectResolved(session.resolveDue(T0 + LIMIT_MS));
    const revision = session.revision;
    expect(session.resolveDue(T0 + LIMIT_MS)).toBeNull();
    expectRejected(session.submit("B", noop(1), T0 + LIMIT_MS), "staleTurn");
    expect(session.revision).toBe(revision);
  });

  it("旧ターンの締切時刻は、次のターンの操作フェーズを解決しない", () => {
    const session = operationSession();
    expectResolved(session.resolveDue(T0 + LIMIT_MS, 1));
    const next = T0 + 70_000;
    for (const company of COMPANY_IDS) expectOk(session.beginTurn(company, 2, next));
    expect(session.resolveDue(next + LIMIT_MS, 1)).toBeNull();
    expect(session.state.turnState.turn).toBe(2);
    expectResolved(session.resolveDue(next + LIMIT_MS, 2));
  });
});

describe("会社間の列車の受け渡し", () => {
  function handoverSession() {
    const state = initialState();
    (state.trains[A_TRAIN] as LocalTrain).yellowPassengers = 1;
    const session = operationSession(state);
    expectOk(session.submit("A", noop(1), T0 + 1000));
    const outcome = expectResolved(expectOk(session.submit("B", noop(1), T0 + 2000)).event);
    return { session, outcome };
  }

  it("黄色の乗客を乗せた列車が境界へ入ると、受け取る側に渡る", () => {
    const { session, outcome } = handoverSession();
    expect(session.state.trains[A_TRAIN]!.placement).toEqual({ where: "block", blockId: "X-BORDER-B" });
    expect((session.state.trains[A_TRAIN] as LocalTrain).yellowPassengers).toBe(0);
    expect(outcome.resolution.log.handovers).toMatchObject([{ trainId: A_TRAIN, receiver: "B", passengers: 1 }]);

    const toB = session.getStateMessage("B", T0 + 3000).view;
    const toA = session.getStateMessage("A", T0 + 3000).view;
    expect(toB.trains[A_TRAIN]).toBeDefined();
    expect(toA.trains[A_TRAIN]).toBeUndefined();
    expect(toB.lastResolution).toMatchObject({ turn: 1, trainsReceived: [A_TRAIN] });
    expect(toB.lastResolution?.handoversReceived).toHaveLength(1);
    expect(toA.lastResolution?.handoversReceived).toEqual([]);
  });

  it("次のターンは受け取った B 社だけがその列車を操作できる", () => {
    const { session } = handoverSession();
    for (const company of COMPANY_IDS) expectOk(session.beginTurn(company, 2, T0 + 5000));
    expectRejected(session.submit("A", stopOf(2, A_TRAIN), T0 + 6000), "invalidActions");
    expectOk(session.submit("B", stopOf(2, A_TRAIN), T0 + 6000));
  });
});

describe("次ターンへの遷移", () => {
  it("ターンが進み、Ready・提出・未解決の操作がリセットされる", () => {
    const session = operationSession();
    expectOk(session.submit("A", stopOf(1, A_TRAIN), T0 + 1000));
    const revision = session.revision;
    expectOk(session.submit("B", noop(1), T0 + 2000));

    const { turnState } = session.state;
    expect(turnState.turn).toBe(2);
    expect(turnState.timer).toMatchObject({ phase: "ready", startedAt: T0 + 2000, endsAt: null });
    expect(turnState.readyByCompany).toEqual({ A: false, B: false });
    expect(turnState.submittedByCompany).toEqual({ A: false, B: false });
    expect(session.revision).toBeGreaterThan(revision + 1);
    expect(session.deadline).toBeNull();

    // 未解決の操作は消えており、次のターンの提出は新たに受理される
    for (const company of COMPANY_IDS) expectOk(session.beginTurn(company, 2, T0 + 3000));
    expectOk(session.submit("A", noop(2), T0 + 4000));
    expectOk(session.submit("B", noop(2), T0 + 4000));
    expect(session.state.turnState.turn).toBe(3);
  });
});

describe("50ターンの終了", () => {
  it("第50ターンの解決でゲームが終わり、以降の要求は gameOver", () => {
    const session = startedSession();
    const revisions = [session.revision];
    let last = playTurn(session, T0 + 1000);
    revisions.push(session.revision);
    for (let turn = 2; turn <= TOTAL_TURNS; turn++) {
      last = playTurn(session, T0 + turn * 1000);
      revisions.push(session.revision);
    }

    expect(TOTAL_TURNS).toBe(50);
    expect(last.turn).toBe(TOTAL_TURNS);
    expect(session.state.status).toBe("finished");
    expect(session.state.turnState.timer.phase).toBe("finished");
    expect(session.state.endedAt).toBe(T0 + TOTAL_TURNS * 1000);
    expect(session.state.turnLogs).toHaveLength(TOTAL_TURNS);
    expect(revisions.every((r, i) => i === 0 || r > revisions[i - 1]!)).toBe(true);

    const after = T0 + 60_000_000;
    expectRejected(session.ready("A", TOTAL_TURNS, after), "gameOver");
    expectRejected(session.beginTurn("A", TOTAL_TURNS, after), "gameOver");
    expectRejected(session.beginTurn("A", TOTAL_TURNS + 1, after), "gameOver");
    expectRejected(session.submit("A", noop(TOTAL_TURNS), after), "gameOver");
    expect(session.getSyncInfo("A", after)).toMatchObject({ operation: "closed", remainingMs: null });
    expect(session.resolveDue(after)).toBeNull();
    expect(session.abort("participantLeft", after)).toBeNull();
    expect(session.state.status).toBe("finished");
  });
});

describe("中断", () => {
  it("中断するとゲームは aborted になり、以降の要求は拒否される", () => {
    const session = operationSession();
    expectOk(session.submit("A", noop(1), T0 + 1000));
    const revision = session.revision;

    const message = session.abort("participantLeft", T0 + 2000);
    expect(message).toEqual({ gameId: "room-1", turn: 1, reason: "participantLeft" });
    expect(session.state.status).toBe("aborted");
    expect(session.state.endedAt).toBe(T0 + 2000);
    expect(session.revision).toBe(revision + 1);

    expectRejected(session.ready("A", 1, T0 + 3000), "gameOver");
    expectRejected(session.submit("B", noop(1), T0 + 3000), "gameOver");
    expect(session.resolveDue(T0 + LIMIT_MS)).toBeNull();
    expect(session.abort("internalError", T0 + 4000)).toBeNull();
    expect(session.revision).toBe(revision + 1);
  });

  it("解決中の例外ではゲームを中断し、確定状態を部分的に更新しない", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const session = new CoopSession(initialState(), {
      resolve: () => {
        throw new Error("解決に失敗");
      },
    });
    session.start(T0);
    for (const company of COMPANY_IDS) expectOk(session.ready(company, 1, T0));
    expectOk(session.submit("A", stopOf(1, A_TRAIN), T0 + 1000));
    const trainsBefore = structuredClone(session.state.trains);

    const result = expectOk(session.submit("B", noop(1), T0 + 2000));
    expect(result.event).toEqual({
      type: "aborted",
      message: { gameId: "room-1", turn: 1, reason: "internalError" },
    });
    expect(session.state.status).toBe("aborted");
    expect(session.state.turnState.turn).toBe(1);
    expect(session.state.trains).toEqual(trainsBefore);
    expect(session.state.turnLogs).toEqual([]);
  });
});

describe("配信用メッセージ", () => {
  it("同期情報は会社自身の操作状態を示し、残り時間は自社が操作中のときだけ", () => {
    const session = startedSession();
    expect(session.getSyncInfo("A", T0)).toEqual({
      revision: session.revision,
      serverNow: T0,
      remainingMs: null,
      operation: "notStarted",
    });
    for (const company of COMPANY_IDS) expectOk(session.ready(company, 1, T0));
    expect(session.getSyncInfo("A", T0 + 15_000)).toMatchObject({ operation: "operating", remainingMs: 45_000 });
    // 締切の処理前でも、締切を過ぎた会社は閉じた扱いで、残り時間は返さない
    expect(session.getSyncInfo("A", T0 + LIMIT_MS + 500)).toMatchObject({ operation: "closed", remainingMs: null });
    expectResolved(session.resolveDue(T0 + LIMIT_MS));
    // 解決後は次ターンの開始前
    expect(session.getSyncInfo("A", T0 + LIMIT_MS)).toMatchObject({ operation: "notStarted", remainingMs: null });
  });

  it("状態通知は受信者の会社向けで、相手の内部情報を含まない", () => {
    const session = operationSession();
    expectOk(session.submit("A", stopOf(1, A_TRAIN), T0 + 1000));
    for (const company of COMPANY_IDS) {
      const message = session.getStateMessage(company, T0 + 2000);
      expect(message.view.viewer).toBe(company);
      expect(message.revision).toBe(session.revision);
      // 確定済みの A 社は操作を閉じており、残り時間は未確定の B 社にだけ返る
      expect(message.operation).toBe(company === "A" ? "closed" : "operating");
      expect(message.remainingMs).toBe(company === "A" ? null : LIMIT_MS - 2000);
      expect(message.view.turnState.submittedByCompany).toEqual({ A: true, B: false });
      const json = JSON.stringify(message);
      for (const word of ["rngState", "turnLogs", `"${company === "A" ? "B" : "A"}-CARD`, '"drawPile":[']) {
        expect(json, word).not.toContain(word);
      }
    }
    // 相手（A社）の未確定の操作・列車は B 社の状態に現れない
    expect(session.getStateMessage("B", T0 + 2000).view.trains[A_TRAIN]).toBeUndefined();
  });

  it("解決結果の通知は受信者の会社向けで、解決の revision を持つ", () => {
    const session = operationSession();
    expectOk(session.submit("A", noop(1), T0 + 1000));
    const outcome = expectResolved(expectOk(session.submit("B", noop(1), T0 + 2000)).event);
    expect(outcome.revision).toBe(session.revision);
    for (const company of COMPANY_IDS) {
      const message = session.getTurnResolvedMessage(outcome, company);
      expect(message).toMatchObject({
        revision: session.revision,
        serverNow: T0 + 2000,
        remainingMs: null,
        operation: "notStarted",
      });
      expect(message.resolution).toMatchObject({ turn: 1, viewer: company });
      expect(message.resolution.state.lastResolution?.turn).toBe(1);
      const json = JSON.stringify(message);
      expect(json).not.toContain("rngState");
      expect(json).not.toContain("CARD");
      expect(json).not.toContain(company === "A" ? COOP_NODE_IDS.bDepot : COOP_NODE_IDS.aDepot);
    }
  });
});

describe("第2ターン以降の自動開始と会社別の締切", () => {
  const T1 = T0 + 10_000;

  /** 第1ターンを両社の提出で解決し、第2ターンの開始前（どちらも未開始）にしたセッション。 */
  function secondTurn(): CoopSession {
    const session = operationSession();
    expectOk(session.submit("A", noop(1), T0 + 1000));
    expectResolved(expectOk(session.submit("B", noop(1), T0 + 2000)).event);
    expect(session.state.turnState.turn).toBe(2);
    return session;
  }

  it("Ready は第1ターンだけで、第2ターン以降は開始通知を使う（第1ターンでは開始通知を使えない）", () => {
    const session = secondTurn();
    expectRejected(session.ready("A", 2, T1), "wrongPhase");
    expectRejected(session.ready("A", 1, T1), "staleTurn");
    expectRejected(session.beginTurn("A", 1, T1), "staleTurn");
    expectRejected(session.beginTurn("A", 3, T1), "staleTurn");
    expectRejected(session.beginTurn("A", Number.NaN, T1), "staleTurn");
    expect(session.deadline).toBeNull();

    const first = startedSession();
    expectRejected(first.beginTurn("A", 1, T0), "wrongPhase");
    expect(first.state.turnState.readyByCompany).toEqual({ A: false, B: false });
  });

  it("各社が別々の時刻に開始でき、それぞれの受理時刻から60秒を数える（相手の開始を待たない）", () => {
    const session = secondTurn();
    expect(session.getSyncInfo("A", T1)).toMatchObject({ operation: "notStarted", remainingMs: null });

    const a = expectOk(session.beginTurn("A", 2, T1));
    expect(a.changed).toBe(true);
    expect(session.state.turnState.timer).toMatchObject({ phase: "operation", endsAt: null });
    expect(session.getSyncInfo("A", T1 + 5000)).toMatchObject({ operation: "operating", remainingMs: LIMIT_MS - 5000 });
    expect(session.getSyncInfo("B", T1 + 5000)).toMatchObject({ operation: "notStarted", remainingMs: null });
    // B 社が開始する前でも、A 社は操作を提出できる
    expectOk(session.submit("A", noop(2), T1 + 6000));

    expectOk(session.beginTurn("B", 2, T1 + 20_000));
    expect(session.getSyncInfo("B", T1 + 25_000)).toMatchObject({ operation: "operating", remainingMs: LIMIT_MS - 5000 });
    // A 社は確定済みなので、未処理の締切は B 社のものだけ
    expect(session.deadline).toBe(T1 + 20_000 + LIMIT_MS);
  });

  it("重複・再送の開始通知は受理するが、開始時刻も締切も延ばさず、revision も変えない", () => {
    const session = secondTurn();
    expectOk(session.beginTurn("A", 2, T1));
    const revision = session.revision;
    const again = expectOk(session.beginTurn("A", 2, T1 + 30_000));
    expect(again.changed).toBe(false);
    expect(again.accepted).toEqual({ turn: 2, revision });
    expect(session.revision).toBe(revision);
    expect(session.deadline).toBe(T1 + LIMIT_MS);
    expect(session.getSyncInfo("A", T1 + 30_000).remainingMs).toBe(LIMIT_MS - 30_000);
  });

  it("開始前の提出は、相手がすでに開始していても拒否する", () => {
    const session = secondTurn();
    expectRejected(session.submit("A", noop(2), T1), "wrongPhase");
    expectOk(session.beginTurn("B", 2, T1));
    const revision = session.revision;
    expectRejected(session.submit("A", noop(2), T1 + 1000), "wrongPhase");
    expect(session.revision).toBe(revision);
    // B 社は開始済みなので提出でき、A 社が未開始のうちは解決しない
    expect(expectOk(session.submit("B", noop(2), T1 + 1000)).event).toBeNull();
    expect(session.state.turnState.turn).toBe(2);
  });

  it("片社だけ時間切れになっても全体は解決せず、相手の受付は続き、最後の確定で一度だけ解決する", () => {
    const session = secondTurn();
    expectOk(session.beginTurn("A", 2, T1));
    expectOk(session.beginTurn("B", 2, T1 + 20_000));

    const revision = session.revision;
    expect(session.resolveDue(T1 + LIMIT_MS)).toBeNull(); // A 社だけ時間切れ
    expect(session.revision).toBe(revision + 1); // 会社別の状態が変わったので再通知できる
    expect(session.state.turnState.turn).toBe(2);
    expect(session.getSyncInfo("A", T1 + LIMIT_MS)).toMatchObject({ operation: "closed", remainingMs: null });
    expect(session.getSyncInfo("B", T1 + LIMIT_MS)).toMatchObject({ operation: "operating", remainingMs: 20_000 });
    expect(session.deadline).toBe(T1 + 20_000 + LIMIT_MS);
    expectRejected(session.submit("A", noop(2), T1 + LIMIT_MS + 1), "deadlinePassed");

    // 同じ締切の再処理は何も変えない
    const after = session.revision;
    expect(session.resolveDue(T1 + LIMIT_MS + 1)).toBeNull();
    expect(session.revision).toBe(after);

    // B 社は自社の締切まで提出でき、その確定で一度だけ解決する
    const done = expectResolved(expectOk(session.submit("B", noop(2), T1 + LIMIT_MS + 5000)).event);
    expect(done.turn).toBe(2);
    expect(session.state.turnState.turn).toBe(3);
    expect(session.resolveDue(T1 + 20_000 + LIMIT_MS)).toBeNull();
  });

  it("早い側の締切では解決せず、両社の締切が過ぎた時点で一度だけ解決する", () => {
    const session = secondTurn();
    expectOk(session.beginTurn("A", 2, T1));
    expectOk(session.beginTurn("B", 2, T1 + 20_000));
    expect(session.resolveDue(T1 + LIMIT_MS)).toBeNull();
    expect(session.resolveDue(T1 + 20_000 + LIMIT_MS - 1)).toBeNull();
    expect(session.state.turnState.turn).toBe(2);
    expectResolved(session.resolveDue(T1 + 20_000 + LIMIT_MS, 2));
    expect(session.state.turnState.turn).toBe(3);
    expect(session.deadline).toBeNull();
    expect(session.resolveDue(T1 + 20_000 + LIMIT_MS, 2)).toBeNull();
  });

  it("締切と提出の競合：締切時刻以降の提出は拒否し、相手が確定済みなら締切の処理で一度だけ解決する", () => {
    const session = secondTurn();
    for (const company of COMPANY_IDS) expectOk(session.beginTurn(company, 2, T1));
    expectOk(session.submit("B", noop(2), T1 + 1000));

    // 締切の1ms前なら提出でき、その時点で解決する
    const early = secondTurn();
    for (const company of COMPANY_IDS) expectOk(early.beginTurn(company, 2, T1));
    expectOk(early.submit("B", noop(2), T1 + 1000));
    expectResolved(expectOk(early.submit("A", noop(2), T1 + LIMIT_MS - 1)).event);

    // 締切時刻ちょうどの提出は拒否（まだ締切の処理前でも）。状態は変えない
    const revision = session.revision;
    expectRejected(session.submit("A", noop(2), T1 + LIMIT_MS), "deadlinePassed");
    expect(session.revision).toBe(revision);
    expect(session.state.turnState.turn).toBe(2);
    expectResolved(session.resolveDue(T1 + LIMIT_MS, 2));
    expectRejected(session.submit("A", noop(2), T1 + LIMIT_MS), "staleTurn");
    expect(session.resolveDue(T1 + LIMIT_MS, 2)).toBeNull();
  });

  it("相手が開始しないまま先に開始した側が時間切れになっても解決せず、相手は遅れて開始しても自分の60秒を使える", () => {
    const session = secondTurn();
    expectOk(session.beginTurn("A", 2, T1));
    expect(session.resolveDue(T1 + LIMIT_MS + 1_000_000)).toBeNull();
    expect(session.state.turnState.turn).toBe(2);
    expect(session.deadline).toBeNull();

    const late = T1 + 2_000_000;
    expectOk(session.beginTurn("B", 2, late));
    expect(session.getSyncInfo("B", late)).toMatchObject({ operation: "operating", remainingMs: LIMIT_MS });
    expect(session.resolveDue(late + LIMIT_MS - 1)).toBeNull();
    expectResolved(session.resolveDue(late + LIMIT_MS));
  });

  it("解決・中断のあとは会社別の開始・締切の状態が残らない", () => {
    const session = secondTurn();
    expectOk(session.beginTurn("A", 2, T1));
    session.abort("participantLeft", T1 + 1000);
    expect(session.deadline).toBeNull();
    expectRejected(session.beginTurn("B", 2, T1 + 2000), "gameOver");
    expect(session.getSyncInfo("A", T1 + 2000)).toMatchObject({ operation: "closed", remainingMs: null });

    const next = secondTurn();
    expectOk(next.beginTurn("A", 2, T1));
    expectOk(next.beginTurn("B", 2, T1));
    expectResolved(next.resolveDue(T1 + LIMIT_MS));
    expect(next.deadline).toBeNull();
    for (const company of COMPANY_IDS) expect(next.getSyncInfo(company, T1 + LIMIT_MS)).toMatchObject({ operation: "notStarted" });
  });
});

describe("入力の保護", () => {
  it("渡した初期状態を変更しない", () => {
    const initial = initialState();
    const before = structuredClone(initial);
    const session = new CoopSession(initial);
    session.start(T0);
    for (const company of COMPANY_IDS) session.ready(company as CompanyId, 1, T0);
    session.resolveDue(T0 + LIMIT_MS);
    expect(initial).toEqual(before);
  });

  it("開始前でない状態は受け付けない", () => {
    const state = initialState();
    state.status = "playing";
    expect(() => new CoopSession(state)).toThrow();
  });
});

describe("プリセット設定の反映", () => {
  const rules = {
    penaltyValues: { overCapacity: 4, blockedAhead: 3, royalTrainStopped: 2, freightNotArrived: 5, yellowNotDelivered: 6 },
    normalDrawsPerTurn: 3,
  };
  const turnDraws = (outcome: ReturnType<typeof expectResolved>, company: CompanyId) =>
    outcome.resolution.log.spawns.filter((sp) => sp.reason === "turn" && sp.company === company).length;

  function sessionWith(options: ConstructorParameters<typeof CoopSession>[1]): CoopSession {
    const session = new CoopSession(initialState(), options);
    session.start(T0);
    return session;
  }

  it("ルーム設定の減点値とドロー枚数を、毎ターンの解決処理へ渡す", () => {
    const resolve = vi.fn(resolveSampleTurn);
    const session = sessionWith({ turnRules: rules, resolve });
    playTurn(session, T0);
    playTurn(session, T0 + 1000);
    expect(resolve).toHaveBeenCalledTimes(2);
    for (const call of resolve.mock.calls) {
      expect(call[1]).toEqual(rules.penaltyValues);
      expect(call[3]).toBe(3);
    }
  });

  it("ドロー枚数の設定が実際の乗客発生に反映される", () => {
    for (const draws of [0, 1, 3]) {
      const outcome = playTurn(sessionWith({ turnRules: { normalDrawsPerTurn: draws } }), T0);
      expect(turnDraws(outcome, "A")).toBe(draws);
      expect(turnDraws(outcome, "B")).toBe(draws);
    }
  });

  it("設定を省略すると既存の既定値（通常ドロー2枚）で解決する", () => {
    const resolve = vi.fn(resolveSampleTurn);
    const outcome = playTurn(sessionWith({ resolve }), T0);
    expect(resolve.mock.calls[0]![1]).toBeUndefined();
    expect(resolve.mock.calls[0]![3]).toBeUndefined();
    expect(turnDraws(outcome, "A")).toBe(2);
  });

  it("作成後に渡した設定オブジェクトを書き換えても、セッションの設定は変わらない", () => {
    const mutable = { normalDrawsPerTurn: 1 };
    const session = sessionWith({ turnRules: mutable });
    mutable.normalDrawsPerTurn = 5;
    expect(turnDraws(playTurn(session, T0), "A")).toBe(1);
  });

  it("プリセットから生成した全盤面の状態を、50ターン最後まで（第2ターン以降は自動開始で）同期処理で進められる", () => {
    const preset = loadPreset();
    const state = createPresetGameState(preset, { gameId: "room-1", now: T0, seed: 7, mode: "multi" });
    const session = new CoopSession(state, {
      turnRules: { penaltyValues: preset.penaltyValues, normalDrawsPerTurn: preset.deck.normalDrawsPerTurn },
    });
    session.start(T0);
    for (let i = 0; i < TOTAL_TURNS; i++) playTurn(session, T0 + i * 1000);
    expect(session.state.status).toBe("finished");
    // 貨物列車4編成・王宮列車2編成がすべて発車し、全42編成が盤面・拠点に出ている（予定は残らない）
    expect(session.state.vehicleStock).toEqual({ royal: 0, freight: 0 });
    expect(Object.keys(session.state.trains)).toHaveLength(42);
    expect(session.state.specialSchedule).toEqual({ freight: [], royal: [] });
  });
});
