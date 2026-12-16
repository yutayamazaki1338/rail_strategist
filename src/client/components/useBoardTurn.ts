/**
 * 運行画面のターン進行（状態・操作・解決依頼・解決演出のタイマー）。BoardCanvas.tsx から切り出したカスタムフック。
 *
 * - 開始状態：渡された initialState の複製。ソロはルームから受け取ったもの、協力プレイはモック（docs/12）
 * - 開始フェーズ：ソロは操作中から、協力プレイは Ready 待ちから始める
 * - ready()：Ready 待ちで準備完了を押し、全員がそろえば操作フェーズへ
 * - next()：操作を締め切って1ターン解決し、結果を4ステップの演出で順に盤面へ反映する。
 *   resolveTurn（ソロはサーバーの GameRoom）があれば解決を依頼し、なければローカルの resolveSampleTurn で解決する。
 *   依頼が失敗したら commitError に理由を入れて操作フェーズへ戻す（下書きは残す）
 * - reset()：予約中のタイマーを解除して最初の状態へ戻す。確定状態がサーバー側にある（resolveTurn あり）ときは返さない。
 *   アンマウント時もタイマーを解除し、届いていない解決結果は捨てる
 */

import { useEffect, useRef, useState } from "react";
import type { SampleMessage } from "../../shared/engine/resolveSampleTurn";
import { resolveSampleTurn } from "../../shared/engine/resolveSampleTurn";
import type { TurnResolvedMessage } from "../../shared/messages/protocol";
import type { LineColor, NodeId, TrainId } from "../../shared/types/board";
import { isExitReservable, isFacility } from "../../shared/types/board";
import type { CompanyId, GameState } from "../../shared/types/game";
import { playPenalty, playPhaseChange } from "../audio/gameAudio";
import { markOpponentReady, pressReady } from "../mocks/mockMatchmaking";
import { getExitCycle, getTrainCycle, getTrainOrder } from "./boardOrders";
import type { ResolutionFx, TurnLog } from "./resolutionFx";
import type { BoardMode, ScreenPhase } from "./screenPhase";

/** 「操作終了」の暗転時間と、解決演出の1ステップの時間（ms）。 */
const CLOSING_MS = 800;
const STEP_MS = 1000;

/** 1ターンを解決する関数。下書きの状態を受け取り、解決結果を返す（ソロは RoomSession.commitTurn）。 */
export type ResolveTurn = (draft: GameState) => Promise<TurnResolvedMessage>;

/** ローカルで1ターン解決する（協力プレイのモック用。サーバーにつながっていないときに使う）。 */
const resolveLocally: ResolveTurn = (state) => Promise.resolve(resolveSampleTurn(state));

function initialPhaseFor(mode: BoardMode): ScreenPhase {
  return mode === "coop" ? "ready" : "operation";
}

export function useBoardTurn(
  mode: BoardMode,
  player: CompanyId,
  { initialState, resolveTurn }: { initialState: GameState; resolveTurn?: ResolveTurn },
) {
  const [state, setState] = useState<GameState>(() => structuredClone(initialState));
  /** 解決演出中に盤面へ表示する途中経過（なければ state を表示）。 */
  const [displayOverride, setDisplayOverride] = useState<GameState | null>(null);
  const [phase, setPhase] = useState<ScreenPhase>(() => initialPhaseFor(mode));
  const [fx, setFx] = useState<ResolutionFx | null>(null);
  const [pendingMessages, setPendingMessages] = useState<SampleMessage[]>([]);
  const [log, setLog] = useState<TurnLog | null>(null);
  /** 操作確定に失敗したときのメッセージ。 */
  const [commitError, setCommitError] = useState<string | null>(null);

  const timers = useRef<number[]>([]);
  const clearTimers = () => {
    for (const t of timers.current) window.clearTimeout(t);
    timers.current = [];
  };
  /**
   * 解決依頼の世代。やり直し・アンマウントで進め、古い依頼の結果が後から届いても捨てる。
   * 予約中のタイマーもあわせて解除する。
   */
  const generation = useRef(0);
  const cancelPending = () => {
    generation.current++;
    clearTimers();
  };
  useEffect(() => cancelPending, []);

  const display = displayOverride ?? state;
  const busy = phase !== "operation";

  const update = (mutate: (next: GameState) => void) => {
    setState((prev) => {
      const next = structuredClone(prev);
      mutate(next);
      return next;
    });
  };

  const cycleTrain = (trainId: TrainId) =>
    update((next) => {
      const train = next.trains[trainId];
      if (!train) return;
      const cycle = getTrainCycle(next.board, train);
      const index = cycle.indexOf(getTrainOrder(next.board, train));
      const order = cycle[(index + 1) % cycle.length] ?? "stop";
      train.control = order === "stop" ? { motion: "stop", selectedEdgeId: null } : { motion: "go", selectedEdgeId: order };
    });

  /** 拠点の出庫予約を、指定した方向（緑線・青線）だけ切り替える。もう一方の方向の予約は変えない。 */
  const cycleExit = (facilityId: NodeId, line: LineColor) =>
    update((next) => {
      const facility = next.board.nodes[facilityId];
      if (!facility || !isFacility(facility) || !isExitReservable(facility)) return;
      const cycle = getExitCycle(next.board, facility, line);
      const index = cycle.indexOf(facility.exitReservation[line]);
      facility.exitReservation = { ...facility.exitReservation, [line]: cycle[(index + 1) % cycle.length] ?? null };
    });

  /** 解決結果を4段階の演出で見せてから、次のターンの状態にする。before は解決前の状態。 */
  const playResolution = (result: TurnResolvedMessage, before: GameState) => {
    const blockedTrains = new Set<TrainId>();
    const blockedFacilities = new Set<NodeId>();
    for (const e of result.log.penaltyEvents) {
      if (e.kind !== "blockedAhead" && e.kind !== "royalTrainStopped") continue;
      const node = e.nodeId ? before.board.nodes[e.nodeId] : undefined;
      if (node && isFacility(node)) blockedFacilities.add(node.id);
      else if (e.trainId) blockedTrains.add(e.trainId);
    }
    const base: Omit<ResolutionFx, "step"> = {
      collected: new Set(result.log.collections.map((c) => c.stationId)),
      blockedTrains,
      blockedFacilities,
      overflow: new Set(result.log.spawns.filter((s) => s.overflowed > 0).map((s) => s.card.stationId)),
      beforeSpawn: Object.fromEntries(
        Object.values(result.stages.afterCollect.board.stations).map((s) => [s.id, { ...s.waiting }]),
      ),
    };

    setFx(null);
    setPendingMessages(result.messages);
    const at = (ms: number, fn: () => void) => timers.current.push(window.setTimeout(fn, ms));
    at(CLOSING_MS, () => {
      setPhase("resolving");
      playPhaseChange();
      setDisplayOverride(result.stages.afterMove);
      setFx({ ...base, step: "move" });
    });
    at(CLOSING_MS + STEP_MS, () => {
      setDisplayOverride(result.stages.afterCollect);
      setFx({ ...base, step: "collect" });
    });
    at(CLOSING_MS + STEP_MS * 2, () => {
      setFx({ ...base, step: "penalty" });
      // 自社に実際に加算された減点があるときだけ、減点表示の段階で1回鳴らす
      if (result.log.penaltyEvents.some((e) => e.company === player && e.points > 0)) playPenalty();
    });
    at(CLOSING_MS + STEP_MS * 3, () => {
      setDisplayOverride(result.state);
      setFx({ ...base, step: "spawn" });
    });
    at(CLOSING_MS + STEP_MS * 4 + 300, () => {
      const finished = result.state.turnState.timer.phase === "finished";
      // 協力プレイは次ターンの Ready 待ちへ（相手は準備済みとして扱う）。ソロプレイは従来どおり続けて操作できる
      setState(mode === "coop" && !finished ? markOpponentReady(result.state) : result.state);
      setDisplayOverride(null);
      setFx({ ...base, step: "done" });
      setLog({ turn: before.turnState.turn, messages: result.messages });
      setPhase(finished ? "finished" : mode === "coop" ? "ready" : "operation");
    });
  };

  /** 操作を締め切ってターンを解決する。解決を始めたら true、操作中でなく無視したら false。 */
  const next = (): boolean => {
    if (busy) return false;
    const before = state;
    // 結果が届くまでは「操作終了」の幕を出して操作を止める
    cancelPending();
    const id = generation.current;
    setCommitError(null);
    setPhase("closing");
    (resolveTurn ?? resolveLocally)(before).then(
      (result) => {
        if (id === generation.current) playResolution(result, before);
      },
      (e: unknown) => {
        if (id !== generation.current) return;
        setCommitError(e instanceof Error ? e.message : String(e));
        setPhase("operation");
      },
    );
    return true;
  };

  const ready = () => {
    if (phase !== "ready") return;
    const nextState = pressReady(state, player);
    setState(nextState);
    if (nextState.turnState.timer.phase === "operation") setPhase("operation");
  };

  const reset = () => {
    cancelPending();
    setState(structuredClone(initialState));
    setDisplayOverride(null);
    setFx(null);
    setLog(null);
    setPendingMessages([]);
    setCommitError(null);
    setPhase(initialPhaseFor(mode));
  };

  return {
    state,
    display,
    phase,
    busy,
    fx,
    pendingMessages,
    log,
    commitError,
    cycleTrain,
    cycleExit,
    next,
    ready,
    /** 確定状態がサーバー側にあるとき（resolveTurn あり）は undefined（やり直しを出さない）。 */
    reset: resolveTurn ? undefined : reset,
  };
}
