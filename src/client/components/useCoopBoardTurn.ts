/**
 * 人同士の協力プレイの運行画面用フック（docs/15 5章・6章、docs/14 4章・5章）。BoardCanvas への組み込みは工程7。
 *
 * 通信（roomClient の CoopRoomSession）と、純粋な状態更新（coopClientState.ts）・解決演出（resolutionFx.ts）をつなぐ。
 * - クライアントでターン解決は実行しない。確定状態はサーバーから受信したものだけ。クリックの変更は下書きにだけ入る
 * - 確定状態（state.confirmed）と画面の表示状態（view）は別。演出中は確定状態が最新に進んでいても、演出の途中経過を表示する
 * - 演出が終わるまで次ターンの開始・操作は受け付けない（coopClientState の resolutions で判定）。演出中は持ち時間が進まない
 * - 第1ターンだけ Ready ボタンで始める。第2ターン以降は、解決演出の終了後に自社の操作開始を自動で送る（ボタン操作なし）。
 *   開始の要求は同じターンに1回だけ送り、結果不明（通信失敗）のときだけ、状態を取得して未受付なら同じターンを再送する。
 *   最終演出後・終了・退出・アンマウント後は送らない
 * - アンマウント・終了（ゲーム終了・中断・切断・退出）でタイマーと購読を解除し、以降の通知・応答は捨てる
 * - session と company は、この画面の間は変えない前提
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { playPenaltyIfOwn, playPhaseChange } from "../audio/gameAudio";
import { CoopRequestError } from "../network/roomClient";
import type { CoopRoomSession } from "../network/roomClient";
import type { CoopRejection, CoopTurnResolvedMessage } from "../../shared/messages/protocol";
import type { LineColor, NodeId, TrainId } from "../../shared/types/board";
import { isExitReservable, isFacility, listExitReservation } from "../../shared/types/board";
import type { ClientGameView, CompanyId } from "../../shared/types/game";
import type { TrainControl } from "../../shared/types/train";
import { getExitCycle, getTrainCycle, getTrainOrder } from "./boardOrders";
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
import type { ResolutionFx, TurnLog } from "./resolutionFx";
import { RESOLUTION_CLOSING_MS, buildClientResolutionFx, getClientStageView, planClientFrames } from "./resolutionFx";
import type { ScreenPhase } from "./screenPhase";
import type { SampleMessage } from "../../shared/engine/resolveSampleTurn";

/** 残り時間の表示を更新する間隔（ms）。締切ちょうどの更新は別に予約する。 */
const TICK_MS = 250;

/** 開始要求の結果が不明で、状態の取得も失敗したときの、再試行までの待ち時間（ms）。 */
const BEGIN_RETRY_MS = 2000;

/** 画面の進行。ScreenPhase に、確定状態の受信前（loading）と相手の入室待ち（matching）を加えたもの。 */
export type CoopScreenPhase = ScreenPhase | "loading" | "matching";

/** 要求の失敗から公開された拒否理由を取り出す。通信エラー・タイムアウトなど結果不明は null。 */
function rejectionOf(error: unknown): CoopRejection | null {
  return error instanceof CoopRequestError ? error.rejection : null;
}

function derivePhase(state: CoopClientState, playing: boolean, step: ResolutionFx["step"] | null): CoopScreenPhase {
  if (playing) return step === null ? "closing" : "resolving";
  const { confirmed } = state;
  if (state.ended || !confirmed) return state.ended ? "finished" : "loading";
  if (confirmed.status === "matching") return "matching";
  if (confirmed.status !== "playing") return "finished";
  // 自社の進行段階で決める（共有のフェーズは相手の開始でも変わるため使わない）。第2ターン以降の開始受付前も operation
  return getTurnPhase(state, performance.now()) === "ready" ? "ready" : "operation";
}

export function useCoopBoardTurn(session: CoopRoomSession, company: CompanyId) {
  const [state, setState] = useState(() => createCoopClientState(company));
  /** 通知・タイマーのコールバックから最新の状態を読むための複製。dispatch でしか更新しない。 */
  const stateRef = useRef(state);
  const dispatch = useCallback((action: CoopClientAction) => {
    const next = reduceCoopClient(stateRef.current, action);
    stateRef.current = next;
    setState(next);
  }, []);

  /** 画面（フック）が有効な間だけ true。アンマウント後に届いた応答は捨てる。 */
  const alive = useRef(false);
  /** 開始要求の再試行の待ち時間のタイマー（アンマウントで解除する）。 */
  const beginRetryTimer = useRef<number | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** 解決通知の受信時点の確定状態（ターン番号別）。送る側のログ・移動の比較に使う。 */
  const beforeByTurn = useRef(new Map<number, ClientGameView>());
  /** 解決通知の受信時点の画面の状態（下書きを重ねたもの。ターン番号別）。移動中の発生予定に使う。 */
  const shownByTurn = useRef(new Map<number, ClientGameView>());

  // ---- 購読と初期状態 ----
  useEffect(() => {
    alive.current = true;
    const unsubscribe = session.subscribe({
      onStateUpdated: (message) => dispatch({ type: "stateReceived", message, now: performance.now() }),
      onTurnResolved: (message: CoopTurnResolvedMessage) => {
        const { confirmed } = stateRef.current;
        if (confirmed && !beforeByTurn.current.has(message.resolution.turn)) {
          beforeByTurn.current.set(message.resolution.turn, confirmed);
          const shown = getDisplayView(stateRef.current);
          if (shown) shownByTurn.current.set(message.resolution.turn, shown);
        }
        dispatch({ type: "resolved", message, now: performance.now() });
      },
      onAborted: (message) => dispatch({ type: "aborted", message }),
    });
    session.requestInitialState().then(
      (message) => {
        if (alive.current) dispatch({ type: "stateReceived", message, now: performance.now() });
      },
      (e: unknown) => {
        if (alive.current) setLoadError(e instanceof Error ? e.message : String(e));
      },
    );
    return () => {
      alive.current = false;
      if (beginRetryTimer.current !== null) window.clearTimeout(beginRetryTimer.current);
      beginRetryTimer.current = null;
      unsubscribe();
    };
  }, [session, dispatch]);

  // ---- 操作残り時間の表示用タイマー ----
  const [now, setNow] = useState(() => performance.now());
  const { deadlineAt } = state;
  const counting = deadlineAt !== null && state.ended === null;
  useEffect(() => {
    if (!counting || deadlineAt === null) return;
    setNow(performance.now());
    const tick = window.setInterval(() => {
      const t = performance.now();
      setNow(t);
      if (t >= deadlineAt) window.clearInterval(tick);
    }, TICK_MS);
    // 締切ちょうどにロックするため、間隔とは別に締切時刻の更新を予約する
    const atDeadline = window.setTimeout(() => setNow(performance.now()), Math.max(0, deadlineAt - performance.now()) + 1);
    return () => {
      window.clearInterval(tick);
      window.clearTimeout(atDeadline);
    };
  }, [counting, deadlineAt]);

  // ---- 解決演出 ----
  const current = state.resolutions[0];
  /** 中断・切断・退出では演出を中止する。ゲーム終了（finished）は最後の演出まで再生する。 */
  const cancelled = state.ended !== null && state.ended.kind !== "finished";
  const playing = !!current && !cancelled;
  /** 演出の手順。null は「操作終了」の暗転中（結果を受け取ってから最初の手順まで）。 */
  const [step, setStep] = useState<ResolutionFx["step"] | null>(null);
  const [fx, setFx] = useState<ResolutionFx | null>(null);
  const [pendingMessages, setPendingMessages] = useState<SampleMessage[]>([]);
  const [log, setLog] = useState<TurnLog | null>(null);
  /** 鳴らし済みの解決音（ターン番号と対象）。演出の再実行や同じ通知の再受信で重複して鳴らさない。 */
  const playedSounds = useRef(new Set<string>());
  const playOnce = (turn: number, kind: string, play: () => void) => {
    const key = `${turn}:${kind}`;
    if (playedSounds.current.has(key)) return;
    playedSounds.current.add(key);
    play();
  };

  useEffect(() => {
    setStep(null);
    if (!current || cancelled) return;
    const { base, messages } = buildClientResolutionFx(current, beforeByTurn.current.get(current.turn) ?? null);
    setFx(null);
    setPendingMessages(messages);
    const timers: number[] = [];
    const at = (ms: number, fn: () => void) => timers.push(window.setTimeout(fn, ms));
    const frames = planClientFrames(base, current, shownByTurn.current.get(current.turn) ?? null);
    // 自社の解決内容の件数だけコマが増える。相手社の演出の終了は待たない
    let elapsed = RESOLUTION_CLOSING_MS;
    frames.forEach((frame, i) => {
      at(elapsed, () => {
        setStep(frame.fx.step);
        setFx(frame.fx);
        // 解決フェーズへ入った時点（締切による自動解決を含む）で、両者に切り替え音を鳴らす
        if (frame.fx.step === "move") playOnce(current.turn, "phase", playPhaseChange);
        // 自社に実際に加算された減点があるコマだけ鳴らす
        playOnce(current.turn, `penalty:${i}`, () => playPenaltyIfOwn(frame.penalties, company));
      });
      elapsed += frame.duration;
    });
    at(elapsed, () => {
      beforeByTurn.current.delete(current.turn);
      shownByTurn.current.delete(current.turn);
      setFx({ ...base, step: "done" });
      setLog({ turn: current.turn, messages });
      // 演出の終了。次の結果が溜まっていればこの effect が続けて再生し、なければ最新の確定状態を表示する
      dispatch({ type: "resolutionFinished" });
    });
    return () => {
      for (const t of timers) window.clearTimeout(t);
    };
  }, [current, cancelled, dispatch]);

  // ---- 表示 ----
  const display = useMemo(() => getDisplayView(state), [state.confirmed, state.draft]);
  const view: ClientGameView | null =
    current && playing
      ? step
        ? getClientStageView(current, step)
        : (beforeByTurn.current.get(current.turn) ?? current.stages.afterMove)
      : display;

  // ---- 操作 ----
  const ready = useCallback(() => {
    const request = prepareReady(stateRef.current);
    if (!request) return;
    dispatch({ type: "readySent" });
    session.ready(request.turn).then(
      (accepted) => alive.current && dispatch({ type: "readyAccepted", accepted }),
      (e: unknown) => alive.current && dispatch({ type: "readyRejected", rejection: rejectionOf(e) }),
    );
  }, [session, dispatch]);

  /**
   * 第2ターン以降の操作開始を、サーバーへ自動で通知する。対象は確定状態の現在のターンだけ。
   * 結果不明のときは、状態を取得して自社の開始が受理されたかを確かめ、未受付なら同じターンだけ再送する
   * （受理済みなら状態の operation が変わるので送らない。取得も失敗したときは間隔を置いて再試行する）。
   */
  const begin = useCallback(() => {
    const request = prepareBegin(stateRef.current);
    if (!request) return;
    dispatch({ type: "beginSent" });
    // 応答が届いたときに、同じターンの待機中のままか（別ターンの要求の結果を誤って反映しない）
    const sameTurn = () => stateRef.current.confirmed?.turnState.turn === request.turn;
    session.beginTurn(request.turn).then(
      (accepted) => alive.current && dispatch({ type: "beginAccepted", accepted }),
      (e: unknown) => {
        if (!alive.current || !sameTurn()) return;
        const rejection = rejectionOf(e);
        if (rejection !== null) {
          dispatch({ type: "beginRejected", rejection });
          return;
        }
        const settle = () => {
          if (alive.current && sameTurn()) dispatch({ type: "beginRejected", rejection: null });
        };
        session.requestInitialState().then(
          (message) => {
            if (!alive.current) return;
            dispatch({ type: "stateReceived", message, now: performance.now() });
            settle();
          },
          () => {
            beginRetryTimer.current = window.setTimeout(settle, BEGIN_RETRY_MS);
          },
        );
      },
    );
  }, [session, dispatch]);

  // 演出が終わり、自社の操作が始まっていない第2ターン以降は、操作開始を自動で通知する
  useEffect(() => {
    if (canBegin(state)) begin();
  }, [state, begin]);

  const commit = useCallback(() => {
    const actions = prepareCommit(stateRef.current, performance.now());
    if (!actions) return;
    dispatch({ type: "commitSent", now: performance.now() });
    session.commitTurn(actions).then(
      (accepted) => alive.current && dispatch({ type: "commitAccepted", accepted }),
      (e: unknown) => {
        if (!alive.current) return;
        const rejection = rejectionOf(e);
        dispatch({ type: "commitRejected", rejection, now: performance.now() });
        // 結果不明のときは自動再送せず、確定状態を取得し直して受理されたかを確かめる
        if (rejection === null) {
          session.requestInitialState().then(
            (message) => alive.current && dispatch({ type: "stateReceived", message, now: performance.now() }),
            () => undefined,
          );
        }
      },
    );
  }, [session, dispatch]);

  /** 列車クリックで指示を巡回させる（下書きだけを変える。操作できない列車・フェーズは reducer が無視する）。 */
  const cycleTrain = useCallback(
    (trainId: TrainId) => {
      const view = getDisplayView(stateRef.current);
      const train = view?.trains[trainId];
      if (!view || !train) return;
      const cycle = getTrainCycle(view.board, train);
      const order = cycle[(cycle.indexOf(getTrainOrder(view.board, train)) + 1) % cycle.length] ?? "stop";
      const control: TrainControl =
        order === "stop" ? { motion: "stop", selectedEdgeId: null } : { motion: "go", selectedEdgeId: order };
      dispatch({ type: "editTrain", trainId, control, now: performance.now() });
    },
    [dispatch],
  );

  const cycleExit = useCallback(
    (nodeId: NodeId, line: LineColor) => {
      const view = getDisplayView(stateRef.current);
      const facility = view?.board.nodes[nodeId];
      if (!view || !facility || !isFacility(facility) || !isExitReservable(facility)) return;
      // 指定した方向だけを切り替え、もう一方の方向の予約は保つ
      const cycle = getExitCycle(view.board, facility, line);
      const edgeId = cycle[(cycle.indexOf(facility.exitReservation[line]) + 1) % cycle.length] ?? null;
      const reservation = { ...facility.exitReservation, [line]: edgeId };
      dispatch({ type: "editExit", nodeId, edgeIds: listExitReservation(reservation), now: performance.now() });
    },
    [dispatch],
  );

  /** 予期しない切断の通知（takeOver の onDisconnected から呼ぶ）。 */
  const notifyDisconnected = useCallback(() => dispatch({ type: "disconnected" }), [dispatch]);

  /** 自分の退出（タイトルへ戻る等）。以降の通知・応答・演出は無効になる。 */
  const leave = useCallback(() => {
    dispatch({ type: "left" });
    return session.leave();
  }, [session, dispatch]);

  return {
    /** 画面に表示する盤面（演出中は途中経過、それ以外は確定状態に下書きを重ねたもの）。受信前は null。 */
    view,
    /** サーバーの最新の確定状態（演出中も最新）。 */
    confirmed: state.confirmed,
    phase: derivePhase(state, playing, step),
    fx,
    pendingMessages,
    log,
    /** 自社の操作の残り時間（ms）。自社が操作中でないときは null。 */
    remainingMs: getRemainingMs(state, now),
    /** 自社の進行段階（演出中・開始受付前・操作中・確定済み・時間切れ・終了など）。 */
    turnPhase: getTurnPhase(state, now),
    canEdit: canEdit(state, now),
    canCommit: canCommit(state, now),
    canReady: canReady(state),
    ready: state.ready,
    begin: state.begin,
    commit: state.commit,
    rejection: state.rejection,
    ended: state.ended,
    loadError,
    sendReady: ready,
    sendCommit: commit,
    cycleTrain,
    cycleExit,
    notifyDisconnected,
    leave,
  };
}
