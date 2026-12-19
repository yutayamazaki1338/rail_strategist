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
 * - ストーリー（docs/20 5章・7章）：inputLocked で操作とターン進行、turnLocked でターン進行だけを止める。
 *   paused の間は解決演出のタイマーを止め、解除すると残り時間から続ける。受理した停止指示は onOrderAccepted、
 *   演出を終えて確定した結果は onResolved で通知する
 * - individualFx を指定すると、減点と乗客発生を1件ずつ見せる可変時間の演出にする（docs/22 4章）。
 *   省略時（ストーリー）は固定間隔の4段階のまま
 *   演出を終えて確定した結果と解決ログは onResolved で通知する
 */

import { useEffect, useRef, useState } from "react";
import type { SampleMessage } from "../../shared/engine/resolveSampleTurn";
import { resolveSampleTurn } from "../../shared/engine/resolveSampleTurn";
import type { TurnResolvedMessage } from "../../shared/messages/protocol";
import type { LineColor, NodeId, TrainId } from "../../shared/types/board";
import type { TrainControl } from "../../shared/types/train";
import { isExitReservable, isFacility } from "../../shared/types/board";
import type { CompanyId, GameState } from "../../shared/types/game";
import { playPenaltyIfOwn, playPhaseChange } from "../audio/gameAudio";
import { markOpponentReady, pressReady } from "../mocks/mockMatchmaking";
import { getExitCycle, getTrainCycle, getTrainOrder } from "./boardOrders";
import type { ResolutionFx, TurnLog } from "./resolutionFx";
import { planSoloFrames } from "./resolutionFx";
import type { BoardMode, ScreenPhase } from "./screenPhase";

/** 「操作終了」の暗転時間と、解決演出の1ステップの時間（ms）。 */
const CLOSING_MS = 800;
const STEP_MS = 1000;

/** 1ターンを解決する関数。下書きの状態を受け取り、解決結果を返す（ソロは RoomSession.commitTurn）。 */
export type ResolveTurn = (draft: GameState) => Promise<TurnResolvedMessage>;

/** ローカルで1ターン解決する（協力プレイのモック用。サーバーにつながっていないときに使う）。 */
const resolveLocally: ResolveTurn = (state) => Promise.resolve(resolveSampleTurn(state));

/** 外部（ストーリー進行）からの操作の制御と通知。省略した項目は何もしない。 */
export interface TurnControlOptions {
  /** 列車・出庫の操作とターン進行を止める。 */
  inputLocked?: boolean;
  /** ターン進行だけを止める（列車の指示は受け付ける）。 */
  turnLocked?: boolean;
  /** 操作と解決演出を一時停止する。 */
  paused?: boolean;
  /** 列車の指示を受理した。 */
  onOrderAccepted?: (trainId: TrainId, control: TrainControl) => void;
  /** 解決演出が終わり、ターンの結果を確定した。 */
  onResolved?: (before: GameState, after: GameState, log: TurnResolvedMessage["log"]) => void;
}

function initialPhaseFor(mode: BoardMode): ScreenPhase {
  return mode === "coop" ? "ready" : "operation";
}

export function useBoardTurn(
  mode: BoardMode,
  player: CompanyId,
  {
    initialState,
    resolveTurn,
    inputLocked = false,
    turnLocked = false,
    paused = false,
    onOrderAccepted,
    onResolved,
    individualFx = false,
  }: { initialState: GameState; resolveTurn?: ResolveTurn; individualFx?: boolean } & TurnControlOptions,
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

  /** 解決演出の予約（先頭から順に、直前の予約からの遅れ delay で実行する）。 */
  const queue = useRef<{ delay: number; run: () => void }[]>([]);
  const timer = useRef<{ id: number; startedAt: number } | null>(null);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const onResolvedRef = useRef(onResolved);
  onResolvedRef.current = onResolved;

  const runQueue = () => {
    const head = queue.current[0];
    if (!head || timer.current || pausedRef.current) return;
    const id = window.setTimeout(() => {
      timer.current = null;
      queue.current.shift();
      head.run();
      runQueue();
    }, head.delay);
    timer.current = { id, startedAt: Date.now() };
  };
  /** 実行中の予約を止め、残り時間を覚えておく。 */
  const holdTimer = () => {
    const current = timer.current;
    if (!current) return;
    window.clearTimeout(current.id);
    timer.current = null;
    const head = queue.current[0];
    if (head) head.delay = Math.max(0, head.delay - (Date.now() - current.startedAt));
  };
  useEffect(() => {
    if (paused) holdTimer();
    else runQueue();
  }, [paused]);

  /**
   * 解決依頼の世代。やり直し・アンマウントで進め、古い依頼の結果が後から届いても捨てる。
   * 予約中のタイマーもあわせて解除する。
   */
  const generation = useRef(0);
  const cancelPending = () => {
    generation.current++;
    holdTimer();
    queue.current = [];
  };
  useEffect(() => cancelPending, []);

  const display = displayOverride ?? state;
  const busy = phase !== "operation";
  /** 列車・出庫の指示を受け付けない。 */
  const locked = busy || inputLocked || paused;

  const update = (mutate: (next: GameState) => void) => {
    setState((prev) => {
      const next = structuredClone(prev);
      mutate(next);
      return next;
    });
  };

  const cycleTrain = (trainId: TrainId) => {
    const train = state.trains[trainId];
    if (locked || !train) return;
    const cycle = getTrainCycle(state.board, train);
    const index = cycle.indexOf(getTrainOrder(state.board, train));
    const order = cycle[(index + 1) % cycle.length] ?? "stop";
    const control: TrainControl =
      order === "stop" ? { motion: "stop", selectedEdgeId: null } : { motion: "go", selectedEdgeId: order };
    update((next) => {
      const target = next.trains[trainId];
      if (target) target.control = control;
    });
    onOrderAccepted?.(trainId, control);
  };

  /** 拠点の出庫予約を、指定した方向（緑線・青線）だけ切り替える。もう一方の方向の予約は変えない。 */
  const cycleExit = (facilityId: NodeId, line: LineColor) => {
    if (locked) return;
    update((next) => {
      const facility = next.board.nodes[facilityId];
      if (!facility || !isFacility(facility) || !isExitReservable(facility)) return;
      const cycle = getExitCycle(next.board, facility, line);
      const index = cycle.indexOf(facility.exitReservation[line]);
      facility.exitReservation = { ...facility.exitReservation, [line]: cycle[(index + 1) % cycle.length] ?? null };
    });
  };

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
    const after = (delay: number, run: () => void) => queue.current.push({ delay, run });
    /** 段階に入るときの盤面と音の切り替え。 */
    const enter = (step: ResolutionFx["step"]) => {
      if (step === "move") {
        setPhase("resolving");
        playPhaseChange();
        setDisplayOverride(result.stages.afterMove);
      } else if (step === "collect") {
        setDisplayOverride(result.stages.afterCollect);
      } else if (step === "spawn") {
        setDisplayOverride(result.state);
      }
    };
    const fixed = (["move", "collect", "penalty", "spawn"] as const).map((step) => ({
      fx: { ...base, step } as ResolutionFx,
      duration: step === "spawn" ? STEP_MS + 300 : STEP_MS,
      penalties: step === "penalty" ? result.log.penaltyEvents : [],
    }));
    const frames = individualFx ? planSoloFrames(base, result, before, player) : fixed;
    // 各コマは、直前のコマの表示時間が過ぎてから始める
    let wait = CLOSING_MS;
    for (const frame of frames) {
      after(wait, () => {
        enter(frame.fx.step);
        setFx(frame.fx);
        // 自社に実際に加算された減点があるコマだけ鳴らす
        playPenaltyIfOwn(frame.penalties, player);
      });
      wait = frame.duration;
    }
    after(wait, () => {
      const finished = result.state.turnState.timer.phase === "finished";
      // 協力プレイは次ターンの Ready 待ちへ（相手は準備済みとして扱う）。ソロプレイは従来どおり続けて操作できる
      setState(mode === "coop" && !finished ? markOpponentReady(result.state) : result.state);
      setDisplayOverride(null);
      setFx({ ...base, step: "done" });
      setLog({ turn: before.turnState.turn, messages: result.messages });
      setPhase(finished ? "finished" : mode === "coop" ? "ready" : "operation");
      onResolvedRef.current?.(before, result.state, result.log);
    });
    runQueue();
  };

  /** 操作を締め切ってターンを解決する。解決を始めたら true、操作中でない・止められていて無視したら false。 */
  const next = (): boolean => {
    if (locked || turnLocked) return false;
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
    locked,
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
