/**
 * 協力プレイのクライアント側の同期状態・操作下書きの単体テスト（docs/15 5章・6章）。
 * 通信・画面・タイマーは使わない。サーバー側の CoopSession（Colyseus に依存しない進行）で、実際の revision の付き方の
 * 状態通知・解決通知を作り、クライアント側の状態管理へ順に渡す。
 */

import { describe, expect, it } from "vitest";
import { CoopSession, type SessionEvent } from "../../server/engine/coopSession";
import { COOP_NODE_IDS, COOP_TRAIN_IDS, createCoopGameState } from "../../shared/fixtures/coopGameState";
import type {
  CoopRejection,
  CoopStateMessage,
  CoopTurnResolvedMessage,
  TurnActions,
} from "../../shared/messages/protocol";
import { getExitOptions } from "../../shared/engine/resolveSampleTurn";
import type { DepotNode } from "../../shared/types/board";
import type { CompanyId } from "../../shared/types/game";
import { COMPANY_IDS, TOTAL_TURNS } from "../../shared/types/game";
import type { CoopClientAction, CoopClientState } from "./coopClientState";
import {
  canBegin,
  canCommit,
  canEdit,
  canReady,
  createCoopClientState,
  getDisplayView,
  getRemainingMs,
  getTurnPhase,
  prepareBegin,
  prepareCommit,
  prepareReady,
  reduceCoopClient,
} from "./coopClientState";

const T0 = 1_000_000;
const TRAIN = COOP_TRAIN_IDS.aRunning;
const STOP = { motion: "stop", selectedEdgeId: null } as const;

const rejection = (code: CoopRejection["code"]): CoopRejection => ({ code, message: code });
const noop = (turn: number): TurnActions => ({ turn, trains: {}, exitReservations: {} });

function newSession(): CoopSession {
  const session = new CoopSession(createCoopGameState({ gameId: "game-1", now: 0, seed: 1 }));
  session.start(T0);
  return session;
}

/** サーバー側の状態通知（会社別）。 */
const stateMsg = (session: CoopSession, company: CompanyId, at = T0): CoopStateMessage => session.getStateMessage(company, at);

function resolvedMsg(session: CoopSession, event: SessionEvent | null, company: CompanyId): CoopTurnResolvedMessage {
  if (event?.type !== "resolved") throw new Error("解決されていません");
  return session.getTurnResolvedMessage(event.outcome, company);
}

/** 両社が操作フェーズに入る。第1ターンは Ready、第2ターン以降は開始通知（beginTurn）。 */
function toOperation(session: CoopSession, turn = 1, at = T0): void {
  for (const c of COMPANY_IDS) {
    const r = turn === 1 ? session.ready(c, turn, at) : session.beginTurn(c, turn, at);
    if (!r.ok) throw new Error(r.rejection.code);
  }
}

/** 操作確定。解決が起きたら、会社別の解決通知を返す。 */
function submit(session: CoopSession, company: CompanyId, actions: TurnActions, at: number) {
  const r = session.submit(company, actions, at);
  if (!r.ok) throw new Error(r.rejection.code);
  return r;
}

/** 両社が noop で提出して解決し、A社向けの解決通知を返す。 */
function resolveTurn(session: CoopSession, turn: number, at: number): { A: CoopTurnResolvedMessage; B: CoopTurnResolvedMessage } {
  toOperation(session, turn, at);
  submit(session, "A", noop(turn), at + 1);
  const { event } = submit(session, "B", noop(turn), at + 2);
  return { A: resolvedMsg(session, event, "A"), B: resolvedMsg(session, event, "B") };
}

function run(state: CoopClientState, ...actions: CoopClientAction[]): CoopClientState {
  return actions.reduce(reduceCoopClient, state);
}

const received = (message: CoopStateMessage, now = 100): CoopClientAction => ({ type: "stateReceived", message, now });
const resolved = (message: CoopTurnResolvedMessage, now = 100): CoopClientAction => ({ type: "resolved", message, now });

/** A社の画面が、操作フェーズの状態（締切は now=100 から60秒後）を受信した状態。 */
function operating() {
  const session = newSession();
  toOperation(session);
  const state = run(createCoopClientState("A"), received(stateMsg(session, "A")));
  return { session, state };
}

describe("初期状態と確定状態の取り込み", () => {
  it("受信前は読込中で、操作も Ready もできない", () => {
    const state = createCoopClientState("A");
    expect(state.confirmed).toBeNull();
    expect(canReady(state)).toBe(false);
    expect(canEdit(state, 0)).toBe(false);
    expect(getDisplayView(state)).toBeNull();
  });

  it("初期状態の応答を確定状態にし、自社の操作を下書きにする", () => {
    const session = newSession();
    const state = run(createCoopClientState("A"), received(stateMsg(session, "A")));
    expect(state.confirmed?.viewer).toBe("A");
    expect(state.revision).toBe(session.revision);
    expect(state.draft).toMatchObject({ turn: 1 });
    expect(Object.keys(state.draft!.trains)).toEqual([TRAIN]);
    expect(canReady(state)).toBe(true);
  });

  it("担当会社と違う状態は取り込まず、同期を開始せずに終了する", () => {
    const state = run(createCoopClientState("B"), received(stateMsg(newSession(), "A")));
    expect(state.confirmed).toBeNull();
    expect(state.ended).toEqual({ kind: "viewerMismatch" });
  });

  it("初期応答より先に届いた新しい通知を、古い応答で戻さない", () => {
    const session = newSession();
    const initial = stateMsg(session, "A");
    session.ready("B", 1, T0);
    const notified = stateMsg(session, "A");
    expect(notified.revision).toBeGreaterThan(initial.revision);

    const state = run(createCoopClientState("A"), received(notified), received(initial));
    expect(state.revision).toBe(notified.revision);
    expect(state.confirmed?.turnState.readyByCompany.B).toBe(true);
  });

  it("古い revision の通知は拒否し、同じ revision では確定状態を置き換えない", () => {
    const { state } = operating();
    const same = run(state, received({ ...stateMsg(newSession(), "A"), revision: state.revision }));
    expect(same.confirmed).toBe(state.confirmed);
    const older = run(state, received({ ...stateMsg(newSession(), "A"), revision: state.revision - 1 }));
    expect(older.confirmed).toBe(state.confirmed);
  });

  it("別のゲームの通知は無視する", () => {
    const { session, state } = operating();
    session.submit("B", noop(1), T0 + 500);
    const message = stateMsg(session, "A", T0 + 500);
    const other = { ...message, view: { ...message.view, gameId: "other-game" } };
    expect(run(state, received(other))).toBe(state);
  });

  it("入力のメッセージを変更しない", () => {
    const session = newSession();
    const message = stateMsg(session, "A");
    const snapshot = structuredClone(message);
    const state = run(createCoopClientState("A"), received(message));
    expect(message).toEqual(snapshot);
    run(state, { type: "editTrain", trainId: TRAIN, control: STOP, now: 100 });
    expect(message).toEqual(snapshot);
  });
});

describe("操作の下書き", () => {
  it("編集は下書きだけに入り、確定状態は変わらない。表示用の状態に反映される", () => {
    const { state } = operating();
    const edited = run(state, { type: "editTrain", trainId: TRAIN, control: STOP, now: 100 });
    expect(edited.draft!.trains[TRAIN]).toEqual(STOP);
    expect(edited.confirmed).toBe(state.confirmed);
    expect(edited.confirmed!.trains[TRAIN]!.control).not.toEqual(STOP);
    const snapshot = structuredClone(edited.confirmed);
    expect(getDisplayView(edited)!.trains[TRAIN]!.control).toEqual(STOP);
    expect(edited.confirmed).toEqual(snapshot);
  });

  it("自社が操作できる列車・拠点以外は編集できない", () => {
    const { state } = operating();
    expect(run(state, { type: "editTrain", trainId: COOP_TRAIN_IDS.bRunning, control: STOP, now: 100 })).toBe(state);
    expect(run(state, { type: "editExit", nodeId: COOP_NODE_IDS.bDepot, edgeIds: [], now: 100 })).toBe(state);
  });

  it("出庫予約も下書きに入る", () => {
    const { state } = operating();
    const edited = run(state, { type: "editExit", nodeId: COOP_NODE_IDS.aDepot, edgeIds: ["E-OUT-X", "E-OUT-Y"], now: 100 });
    expect(edited.draft!.exitReservations[COOP_NODE_IDS.aDepot]).toEqual(["E-OUT-X", "E-OUT-Y"]);
  });

  it("車両基地の緑線・青線の予約が下書きと表示に両方保たれ、片方向だけ解除できる", () => {
    const { state } = operating();
    const depot = getDisplayView(state)!.board.nodes[COOP_NODE_IDS.aDepot] as DepotNode;
    const [green, blue] = (["green", "blue"] as const).map((line) => getExitOptions(getDisplayView(state)!.board, depot).find((e) => e.line === line)!.id);
    const both = run(state, { type: "editExit", nodeId: COOP_NODE_IDS.aDepot, edgeIds: [green!, blue!], now: 100 });
    const shown = getDisplayView(both)!.board.nodes[COOP_NODE_IDS.aDepot] as DepotNode;
    expect(shown.exitReservation).toEqual({ green, blue });
    expect(prepareCommit(both, 100)!.exitReservations[COOP_NODE_IDS.aDepot]).toEqual([green, blue]);

    // 青線だけ解除すると、緑線の予約は残る。確定状態は変わらない
    const greenOnly = run(both, { type: "editExit", nodeId: COOP_NODE_IDS.aDepot, edgeIds: [green!], now: 100 });
    const left = getDisplayView(greenOnly)!.board.nodes[COOP_NODE_IDS.aDepot] as DepotNode;
    expect(left.exitReservation).toEqual({ green, blue: null });
    expect((both.confirmed!.board.nodes[COOP_NODE_IDS.aDepot] as DepotNode).exitReservation).toEqual({ green: null, blue: null });
  });

  it("Ready 待ち・操作確定後は、出庫予約を変更できない", () => {
    const session = newSession();
    const ready = run(createCoopClientState("A"), received(stateMsg(session, "A")));
    expect(canEdit(ready, 100)).toBe(false);
    expect(run(ready, { type: "editExit", nodeId: COOP_NODE_IDS.aDepot, edgeIds: ["E-OUT-X"], now: 100 })).toBe(ready);

    const { state } = operating();
    const sent = run(state, { type: "commitSent", now: 100 });
    expect(run(sent, { type: "editExit", nodeId: COOP_NODE_IDS.aDepot, edgeIds: ["E-OUT-X"], now: 100 })).toBe(sent);
    const accepted = run(sent, { type: "commitAccepted", accepted: { turn: 1, revision: 9 } });
    expect(run(accepted, { type: "editExit", nodeId: COOP_NODE_IDS.aDepot, edgeIds: [], now: 100 })).toBe(accepted);
  });

  it("操作フェーズの外では編集できない", () => {
    const session = newSession();
    const state = run(createCoopClientState("A"), received(stateMsg(session, "A")));
    expect(run(state, { type: "editTrain", trainId: TRAIN, control: STOP, now: 100 })).toBe(state);
  });

  it("同じターンの通知（相手の提出）では、編集中の下書きを保持する", () => {
    const { session, state } = operating();
    const edited = run(state, { type: "editTrain", trainId: TRAIN, control: STOP, now: 100 });
    submit(session, "B", noop(1), T0 + 1000);
    const next = run(edited, received(stateMsg(session, "A", T0 + 1000), 1100));
    expect(next.confirmed!.turnState.submittedByCompany.B).toBe(true);
    expect(next.draft!.trains[TRAIN]).toEqual(STOP);
    expect(canEdit(next, 1100)).toBe(true);
  });
});

describe("Ready・操作確定・締切", () => {
  it("Ready は重複して送れず、相手の Ready を仮定しない", () => {
    const session = newSession();
    const state = run(createCoopClientState("A"), received(stateMsg(session, "A")));
    expect(prepareReady(state)).toEqual({ turn: 1 });
    const pending = run(state, { type: "readySent" });
    expect(prepareReady(pending)).toBeNull();
    expect(run(pending, { type: "readySent" })).toBe(pending);
    const sent = run(pending, { type: "readyAccepted", accepted: { turn: 1, revision: 2 } });
    expect(canReady(sent)).toBe(false);
    expect(sent.confirmed!.turnState.readyByCompany).toEqual({ A: false, B: false });
  });

  it("Ready が拒否・結果不明なら、押し直せるように戻す", () => {
    const state = run(createCoopClientState("A"), received(stateMsg(newSession(), "A")), { type: "readySent" });
    const back = run(state, { type: "readyRejected", rejection: rejection("staleTurn") });
    expect(back.ready).toBe("idle");
    expect(back.rejection?.code).toBe("staleTurn");
    expect(canReady(run(state, { type: "readyRejected", rejection: null }))).toBe(true);
  });

  it("操作確定でロックし、受付応答だけでは確定状態も演出も変わらない", () => {
    const { state } = operating();
    const edited = run(state, { type: "editTrain", trainId: TRAIN, control: STOP, now: 100 });
    const actions = prepareCommit(edited, 100)!;
    expect(actions).toEqual({ turn: 1, trains: { [TRAIN]: STOP }, exitReservations: expect.any(Object) });

    const pending = run(edited, { type: "commitSent", now: 100 });
    expect(prepareCommit(pending, 100)).toBeNull();
    expect(run(pending, { type: "editTrain", trainId: TRAIN, control: { motion: "go", selectedEdgeId: null }, now: 100 })).toBe(pending);

    const accepted = run(pending, { type: "commitAccepted", accepted: { turn: 1, revision: 9 } });
    expect(accepted.commit).toBe("accepted");
    expect(accepted.confirmed).toBe(state.confirmed);
    expect(accepted.resolutions).toEqual([]);
    expect(canCommit(accepted, 100)).toBe(false);
  });

  it("締切は受信時刻から数え、同じ操作フェーズでは延びない", () => {
    const { session, state } = operating();
    expect(state.deadlineAt).toBe(100 + 60_000);
    expect(getRemainingMs(state, 30_100)).toBe(30_000);

    // 遅れて届いた通知（残り時間が相対的に長い）でも締切を延ばさない
    submit(session, "B", noop(1), T0 + 1000);
    const late = run(state, received(stateMsg(session, "A", T0 + 1000), 20_100));
    expect(late.deadlineAt).toBe(60_100);
    // 短くなる場合は短い方に合わせる
    const shorter = run(state, received({ ...stateMsg(session, "A", T0 + 1000), remainingMs: 30_000 }, 20_100));
    expect(shorter.deadlineAt).toBe(50_100);
  });

  it("0秒になると編集・確定ができなくなるが、ターンは進めない", () => {
    const { state } = operating();
    expect(canEdit(state, 60_099)).toBe(true);
    expect(canEdit(state, 60_100)).toBe(false);
    expect(canCommit(state, 60_100)).toBe(false);
    expect(run(state, { type: "commitSent", now: 60_100 })).toBe(state);
    expect(getRemainingMs(state, 70_000)).toBe(0);
    expect(state.confirmed!.turnState.turn).toBe(1);
  });
});

describe("操作確定の拒否", () => {
  const pendingCommit = () => {
    const { session, state } = operating();
    const edited = run(state, { type: "editTrain", trainId: TRAIN, control: STOP, now: 100 });
    return { session, state: run(edited, { type: "commitSent", now: 100 }) };
  };

  it("操作内容の不正は、同じターンで未提出・締切前なら下書きを保持して再操作できる", () => {
    const { state } = pendingCommit();
    const back = run(state, { type: "commitRejected", rejection: rejection("invalidActions"), now: 200 });
    expect(back.commit).toBe("idle");
    expect(back.rejection?.code).toBe("invalidActions");
    expect(back.draft!.trains[TRAIN]).toEqual(STOP);
    expect(canEdit(back, 200)).toBe(true);
  });

  it("操作内容の不正でも、締切後なら再操作させない", () => {
    const { state } = pendingCommit();
    const closed = run(state, { type: "commitRejected", rejection: rejection("invalidActions"), now: 61_000 });
    expect(closed.commit).toBe("closed");
  });

  it.each(["alreadySubmitted", "deadlinePassed", "staleTurn", "wrongPhase", "gameOver"] as const)(
    "%s は再送・再操作を許さない",
    (code) => {
      const { state } = pendingCommit();
      const closed = run(state, { type: "commitRejected", rejection: rejection(code), now: 200 });
      expect(closed.commit).toBe("closed");
      expect(closed.rejection?.code).toBe(code);
      expect(prepareCommit(closed, 200)).toBeNull();
      expect(canEdit(closed, 200)).toBe(false);
    },
  );

  it("通信結果が不明なら自動再送せずロックし、確定状態の再取得で整理する", () => {
    const { session, state } = pendingCommit();
    const unknown = run(state, { type: "commitRejected", rejection: null, now: 200 });
    expect(unknown.commit).toBe("unknown");
    expect(prepareCommit(unknown, 200)).toBeNull();

    // サーバーが受理していなかった（同じ revision の再取得）：締切前なので再操作できる
    const reopened = run(unknown, received(stateMsg(session, "A"), 300));
    expect(reopened.commit).toBe("idle");
    expect(reopened.draft!.trains[TRAIN]).toEqual(STOP);

    // 締切後に再取得して未提出なら、再操作させない
    expect(run(unknown, received(stateMsg(session, "A"), 61_000)).commit).toBe("closed");

    // サーバーが受理していた：提出済みの確定状態を受け取る
    submit(session, "A", noop(1), T0 + 500);
    expect(run(unknown, received(stateMsg(session, "A", T0 + 500), 300)).commit).toBe("accepted");
  });
});

describe("ターン解決と次ターン", () => {
  /** 操作確定を受け付けてもらった A社の画面に、解決通知を渡す前の状態。 */
  function committed() {
    const { session, state } = operating();
    const sent = run(state, { type: "commitSent", now: 100 }, { type: "commitAccepted", accepted: { turn: 1, revision: 9 } });
    submit(session, "A", noop(1), T0 + 1);
    const { event } = submit(session, "B", noop(1), T0 + 2);
    return { session, state: sent, message: resolvedMsg(session, event, "A") };
  }

  it("解決通知で確定状態を更新して演出を積み、次ターンの下書きを作り直す", () => {
    const { state, message } = committed();
    const next = run(state, resolved(message));
    expect(next.revision).toBe(message.revision);
    expect(next.confirmed!.turnState.turn).toBe(2);
    expect(next.resolutions).toHaveLength(1);
    expect(next.lastResolvedTurn).toBe(1);
    expect(next.draft!.turn).toBe(2);
    expect(next.commit).toBe("idle");
    expect(next.ready).toBe("idle");
    expect(next.rejection).toBeNull();
  });

  it("重複した解決通知と、古い revision の解決通知は適用しない", () => {
    const { state, message } = committed();
    const once = run(state, resolved(message));
    expect(run(once, resolved(message))).toBe(once);

    // 確定状態がすでに先へ進んでいるときの古い解決通知は、状態を戻さず演出もしない
    const ahead = run(state, received({ ...stateMsg(newSession(), "A"), revision: message.revision + 5 }));
    const stale = run(ahead, resolved(message));
    expect(stale.resolutions).toEqual([]);
    expect(stale.revision).toBe(ahead.revision);
    expect(stale.lastResolvedTurn).toBe(1);
  });

  it("演出中に届いた次ターンの状態を確定状態に保持し、演出が終わるまで操作開始・Ready・操作を許さない", () => {
    const { session, state, message } = committed();
    const fx = run(state, resolved(message));
    expect(canReady(fx)).toBe(false);
    expect(canBegin(fx)).toBe(false);
    expect(getTurnPhase(fx, 100)).toBe("presenting");

    // 相手が先に次ターンの操作を始めた通知（自社は演出中なので、持ち時間は進まない）
    session.beginTurn("B", 2, T0 + 3);
    const notified = run(fx, received(stateMsg(session, "A", T0 + 3)));
    expect(notified.revision).toBeGreaterThan(fx.revision);
    expect(notified.confirmed!.turnState.turn).toBe(2);
    expect(notified.operation).toBe("notStarted");
    expect(notified.deadlineAt).toBeNull();
    expect(notified.resolutions).toHaveLength(1);
    expect(canBegin(notified)).toBe(false);
    expect(prepareBegin(notified)).toBeNull();
    expect(canReady(notified)).toBe(false);

    // 演出が終わると、Ready ではなく操作開始の要求を送れる
    const done = run(notified, { type: "resolutionFinished" });
    expect(done.resolutions).toEqual([]);
    expect(prepareReady(done)).toBeNull();
    expect(prepareBegin(done)).toEqual({ turn: 2 });
  });

  it("最終ターンの解決で終了し、演出はそのあと再生できる。終了後の通知は無効", () => {
    const session = newSession();
    let last: CoopTurnResolvedMessage | null = null;
    for (let turn = 1; turn <= TOTAL_TURNS; turn += 1) last = resolveTurn(session, turn, T0 + turn * 100_000).A;
    const state = run(createCoopClientState("A"), received(stateMsg(newSession(), "A")), resolved(last!));
    expect(state.confirmed!.status).toBe("finished");
    expect(state.ended).toEqual({ kind: "finished" });
    expect(state.resolutions).toHaveLength(1);
    expect(TOTAL_TURNS).toBe(50);
    expect(canReady(state)).toBe(false);
    expect(canBegin(state)).toBe(false);
    expect(canEdit(state, 100)).toBe(false);
    // 最終演出が終わっても、第51ターンの開始要求は出さず、操作も再開しない
    const finished = run(state, { type: "resolutionFinished" });
    expect(finished.resolutions).toEqual([]);
    expect(prepareBegin(finished)).toBeNull();
    expect(run(finished, { type: "beginSent" })).toBe(finished);
    expect(getTurnPhase(finished, 100)).toBe("ended");
    expect(canEdit(finished, 100)).toBe(false);
    expect(run(state, received({ ...stateMsg(session, "A"), revision: state.revision + 1 }))).toBe(state);
  });
});

describe("第2ターン以降の自動開始（初回だけ Ready）", () => {
  /** 第1ターンを両社の提出で解決し、A社の画面に解決通知を渡した状態（演出キューに1件、次は第2ターンの開始前）。 */
  function afterFirstTurn() {
    const session = newSession();
    const first = run(createCoopClientState("A"), received(stateMsg(session, "A")));
    toOperation(session, 1, T0);
    submit(session, "A", noop(1), T0 + 1);
    const { event } = submit(session, "B", noop(1), T0 + 2);
    const state = run(first, resolved(resolvedMsg(session, event, "A")));
    return { session, state, ready: run(state, { type: "resolutionFinished" }) };
  }

  it("Ready は第1ターンだけ。第2ターン以降は、演出後に開始要求を一度だけ送る", () => {
    const first = run(createCoopClientState("A"), received(stateMsg(newSession(), "A")));
    expect(canReady(first)).toBe(true);
    expect(canBegin(first)).toBe(false);
    expect(getTurnPhase(first, 100)).toBe("ready");

    const { state, ready } = afterFirstTurn();
    expect(getTurnPhase(state, 100)).toBe("presenting");
    expect(canReady(ready)).toBe(false);
    expect(prepareReady(ready)).toBeNull();
    expect(getTurnPhase(ready, 100)).toBe("starting");
    expect(canEdit(ready, 100)).toBe(false);
    expect(prepareBegin(ready)).toEqual({ turn: 2 });

    // 送信中・受付済みは重複して送らない
    const pending = run(ready, { type: "beginSent" });
    expect(prepareBegin(pending)).toBeNull();
    expect(run(pending, { type: "beginSent" })).toBe(pending);
    const sent = run(pending, { type: "beginAccepted", accepted: { turn: 2, revision: 99 } });
    expect(sent.begin).toBe("sent");
    expect(prepareBegin(sent)).toBeNull();
    // 受付応答だけでは操作は始まらない（自社の状態通知を受けるまで）
    expect(sent.operation).toBe("notStarted");
    expect(canEdit(sent, 100)).toBe(false);
    // 別のターンの受付応答は反映しない
    expect(run(pending, { type: "beginAccepted", accepted: { turn: 3, revision: 99 } })).toBe(pending);
  });

  it("開始が受理されると、自社の残り時間が表示され、操作できる", () => {
    const { session, ready } = afterFirstTurn();
    const sent = run(ready, { type: "beginSent" }, { type: "beginAccepted", accepted: { turn: 2, revision: 99 } });
    session.beginTurn("A", 2, T0 + 10_000);
    const operatingState = run(sent, received(stateMsg(session, "A", T0 + 15_000), 500));
    expect(operatingState.operation).toBe("operating");
    // 開始の5秒後に届いた通知なので、残りは55秒
    expect(operatingState.deadlineAt).toBe(500 + 55_000);
    expect(getRemainingMs(operatingState, 500)).toBe(55_000);
    expect(getTurnPhase(operatingState, 500)).toBe("operating");
    expect(canEdit(operatingState, 500)).toBe(true);
    expect(canCommit(operatingState, 500)).toBe(true);
    expect(prepareCommit(operatingState, 500)).toMatchObject({ turn: 2 });
    expect(canBegin(operatingState)).toBe(false);
  });

  it("相手だけが開始済みでも、自社は開始前のままで、自社の開始要求を送れる（相手の状態に依存しない）", () => {
    const { session, ready } = afterFirstTurn();
    session.beginTurn("B", 2, T0 + 5_000);
    const notified = run(ready, received(stateMsg(session, "A", T0 + 6_000), 200));
    expect(notified.confirmed!.turnState.timer.phase).toBe("operation");
    expect(notified.operation).toBe("notStarted");
    expect(notified.deadlineAt).toBeNull();
    expect(getRemainingMs(notified, 300)).toBeNull();
    expect(getTurnPhase(notified, 300)).toBe("starting");
    expect(canEdit(notified, 300)).toBe(false);
    expect(canReady(notified)).toBe(false);
    expect(prepareBegin(notified)).toEqual({ turn: 2 });
  });

  it("再送・古い通知・重複した通知で、自社の残り時間を巻き戻さない", () => {
    const { session, ready } = afterFirstTurn();
    session.beginTurn("A", 2, T0 + 10_000);
    const started = run(ready, received(stateMsg(session, "A", T0 + 10_000), 500));
    expect(started.deadlineAt).toBe(500 + 60_000);

    // 同じ revision の再送は確定状態を置き換えず、締切も変えない
    expect(run(started, received({ ...stateMsg(session, "A", T0 + 10_000), remainingMs: 60_000 }, 5_000))).toBe(started);
    // 古い revision の通知は無視する
    expect(run(started, received({ ...stateMsg(session, "A", T0 + 10_000), revision: started.revision - 1 }, 5_000))).toBe(started);
    // 新しい revision で、残り時間が相対的に長く見える通知（遅れて届いた）でも、締切を延ばさない
    const later = run(started, received({ ...stateMsg(session, "A", T0 + 10_000), revision: started.revision + 1, remainingMs: 59_000 }, 5_000));
    expect(later.deadlineAt).toBe(500 + 60_000);
    // 短い場合は短い方に合わせる
    const shorter = run(started, received({ ...stateMsg(session, "A", T0 + 10_000), revision: started.revision + 1, remainingMs: 30_000 }, 5_000));
    expect(shorter.deadlineAt).toBe(5_000 + 30_000);
  });

  it("開始要求の拒否は同じターンへ再送せず、通信結果が不明のときだけ再送できる。ターンが変わると戻る", () => {
    const { ready } = afterFirstTurn();
    const pending = run(ready, { type: "beginSent" });

    const rejected = run(pending, { type: "beginRejected", rejection: rejection("staleTurn") });
    expect(rejected.begin).toBe("rejected");
    expect(rejected.rejection?.code).toBe("staleTurn");
    expect(canBegin(rejected)).toBe(false);
    expect(prepareBegin(rejected)).toBeNull();

    const unknown = run(pending, { type: "beginRejected", rejection: null });
    expect(unknown.begin).toBe("idle");
    expect(prepareBegin(unknown)).toEqual({ turn: 2 });

    // 送っていないときの拒否・受付は無視する
    expect(run(ready, { type: "beginRejected", rejection: rejection("staleTurn") })).toBe(ready);
    expect(run(ready, { type: "beginAccepted", accepted: { turn: 2, revision: 1 } })).toBe(ready);
  });

  it("ターンが進むと開始要求の状態を作り直し、次のターンも自動開始できる", () => {
    const { session, ready } = afterFirstTurn();
    const sent = run(ready, { type: "beginSent" }, { type: "beginAccepted", accepted: { turn: 2, revision: 99 } });
    expect(sent.begin).toBe("sent");
    const { A } = resolveTurn(session, 2, T0 + 100_000);
    const next = run(sent, resolved(A, 200), { type: "resolutionFinished" });
    expect(next.confirmed!.turnState.turn).toBe(3);
    expect(next.begin).toBe("idle");
    expect(next.operation).toBe("notStarted");
    expect(prepareBegin(next)).toEqual({ turn: 3 });
  });

  it("自社の締切後は操作できず、相手の操作中・解決待ちでも状態を進めない", () => {
    const { session, ready } = afterFirstTurn();
    const sent = run(ready, { type: "beginSent" }, { type: "beginAccepted", accepted: { turn: 2, revision: 99 } });
    session.beginTurn("A", 2, T0 + 10_000);
    session.beginTurn("B", 2, T0 + 40_000);
    const started = run(sent, received(stateMsg(session, "A", T0 + 10_000), 500));
    expect(getTurnPhase(started, 500)).toBe("operating");

    // 締切時刻を過ぎると、サーバーの通知の前でも編集・確定を止める
    expect(getTurnPhase(started, 500 + 60_000)).toBe("timedOut");
    expect(canEdit(started, 500 + 60_000)).toBe(false);

    // サーバーが A社の時間切れを処理した通知（B社はまだ操作中なのでターンは進まない）
    expect(session.resolveDue(T0 + 10_000 + 60_000)).toBeNull();
    const closed = run(started, received(stateMsg(session, "A", T0 + 70_000), 61_000));
    expect(closed.operation).toBe("closed");
    expect(closed.deadlineAt).toBeNull();
    expect(closed.confirmed!.turnState.turn).toBe(2);
    expect(getTurnPhase(closed, 61_000)).toBe("timedOut");
    expect(canEdit(closed, 61_000)).toBe(false);
    expect(canCommit(closed, 61_000)).toBe(false);
    expect(canBegin(closed)).toBe(false);
  });

  it("操作確定後は、相手の確定・時間切れを待つ状態として表示する", () => {
    const { session, ready } = afterFirstTurn();
    session.beginTurn("A", 2, T0 + 10_000);
    const started = run(ready, { type: "beginSent" }, received(stateMsg(session, "A", T0 + 10_000), 500));
    const sent = run(started, { type: "commitSent", now: 600 }, { type: "commitAccepted", accepted: { turn: 2, revision: 99 } });
    expect(getTurnPhase(sent, 700)).toBe("submitted");
    submit(session, "A", noop(2), T0 + 11_000);
    const confirmed = run(sent, received(stateMsg(session, "A", T0 + 11_000), 1_000));
    expect(confirmed.operation).toBe("closed");
    expect(getTurnPhase(confirmed, 1_000)).toBe("submitted");
    expect(canBegin(confirmed)).toBe(false);
  });
});

describe("中断・切断・退出", () => {
  it("中断通知で終了し、以降の古い通知・要求・編集を無効にする", () => {
    const { session, state } = operating();
    const message = session.abort("participantLeft", T0 + 10)!;
    const aborted = run(state, { type: "aborted", message });
    expect(aborted.ended).toEqual({ kind: "aborted", reason: "participantLeft" });

    const stale = stateMsg(session, "A");
    expect(run(aborted, received({ ...stale, revision: stale.revision + 10 }))).toBe(aborted);
    expect(run(aborted, { type: "editTrain", trainId: TRAIN, control: STOP, now: 100 })).toBe(aborted);
    expect(run(aborted, { type: "commitSent", now: 100 })).toBe(aborted);
    expect(run(aborted, { type: "readySent" })).toBe(aborted);
    expect(canEdit(aborted, 100)).toBe(false);
    expect(canReady(aborted)).toBe(false);
    expect(prepareCommit(aborted, 100)).toBeNull();
  });

  it("中断と切断が重なっても、終了理由は最初の1つだけ", () => {
    const { session, state } = operating();
    const message = session.abort("participantLeft", T0 + 10)!;
    const a = run(state, { type: "aborted", message }, { type: "disconnected" }, { type: "left" });
    expect(a.ended).toEqual({ kind: "aborted", reason: "participantLeft" });
    const d = run(state, { type: "disconnected" }, { type: "aborted", message });
    expect(d.ended).toEqual({ kind: "disconnected" });
  });

  it("別のゲームの中断通知は無視する", () => {
    const { session, state } = operating();
    const message = { ...session.abort("participantLeft", T0 + 10)!, gameId: "other-game" };
    expect(run(state, { type: "aborted", message })).toBe(state);
  });

  it("自分の退出後に届いた解決通知・状態通知は無効", () => {
    const session = newSession();
    const left = run(createCoopClientState("A"), received(stateMsg(session, "A")), { type: "left" });
    expect(left.ended).toEqual({ kind: "left" });
    const message = resolveTurn(session, 1, T0 + 1000).A;
    expect(run(left, resolved(message))).toBe(left);
    expect(run(left, received(stateMsg(session, "A")))).toBe(left);
  });
});
