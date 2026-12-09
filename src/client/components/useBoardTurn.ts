/**
 * 運行画面のターン進行（状態・操作・解決演出のタイマー）。BoardCanvas.tsx から切り出したカスタムフック。
 *
 * - 開始フェーズ：ソロは操作中から、協力プレイは Ready 待ちから始める
 * - ready()：Ready 待ちで準備完了を押し、全員がそろえば操作フェーズへ
 * - next()：操作を締め切り、resolveSampleTurn の結果を4ステップの演出で順に盤面へ反映する
 * - reset()：予約中のタイマーを解除して最初の状態へ戻す。アンマウント時もタイマーを解除する
 */

import { useEffect, useRef, useState } from "react";
import type { NodeId, TrainId } from "../../shared/types/board";
import { isExitReservable, isFacility } from "../../shared/types/board";
import type { CompanyId, GameState } from "../../shared/types/game";
import { createInitialSampleBoardState } from "../mocks/sampleBoardState";
import { createCoopSampleState, markOpponentReady, pressReady } from "../mocks/mockMatchmaking";
import type { SampleMessage } from "../mocks/resolveSampleTurn";
import { resolveSampleTurn } from "../mocks/resolveSampleTurn";
import { getExitCycle, getTrainCycle, getTrainOrder } from "./boardOrders";
import type { ResolutionFx, TurnLog } from "./resolutionFx";
import type { BoardMode, ScreenPhase } from "./screenPhase";

/** 「操作終了」の暗転時間と、解決演出の1ステップの時間（ms）。 */
const CLOSING_MS = 800;
const STEP_MS = 1000;

function createStateFor(mode: BoardMode): GameState {
  return mode === "coop" ? createCoopSampleState() : createInitialSampleBoardState();
}

function initialPhaseFor(mode: BoardMode): ScreenPhase {
  return mode === "coop" ? "ready" : "operation";
}

export function useBoardTurn(mode: BoardMode, player: CompanyId) {
  const [state, setState] = useState<GameState>(() => createStateFor(mode));
  /** 解決演出中に盤面へ表示する途中経過（なければ state を表示）。 */
  const [displayOverride, setDisplayOverride] = useState<GameState | null>(null);
  const [phase, setPhase] = useState<ScreenPhase>(() => initialPhaseFor(mode));
  const [fx, setFx] = useState<ResolutionFx | null>(null);
  const [pendingMessages, setPendingMessages] = useState<SampleMessage[]>([]);
  const [log, setLog] = useState<TurnLog | null>(null);

  const timers = useRef<number[]>([]);
  const clearTimers = () => {
    for (const t of timers.current) window.clearTimeout(t);
    timers.current = [];
  };
  useEffect(() => clearTimers, []);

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

  const cycleExit = (facilityId: NodeId) =>
    update((next) => {
      const facility = next.board.nodes[facilityId];
      if (!facility || !isFacility(facility) || !isExitReservable(facility)) return;
      const cycle = getExitCycle(next.board, facility);
      const index = cycle.indexOf(facility.exitReservation);
      facility.exitReservation = cycle[(index + 1) % cycle.length] ?? null;
    });

  /** 操作を締め切ってターンを解決する。解決を始めたら true、操作中でなく無視したら false。 */
  const next = (): boolean => {
    if (busy) return false;
    const result = resolveSampleTurn(state);
    const blockedTrains = new Set<TrainId>();
    const blockedFacilities = new Set<NodeId>();
    for (const e of result.log.penaltyEvents) {
      if (e.kind !== "blockedAhead" && e.kind !== "royalTrainStopped") continue;
      const node = e.nodeId ? state.board.nodes[e.nodeId] : undefined;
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

    clearTimers();
    setFx(null);
    setPendingMessages(result.messages);
    setPhase("closing");
    const at = (ms: number, fn: () => void) => timers.current.push(window.setTimeout(fn, ms));
    at(CLOSING_MS, () => {
      setPhase("resolving");
      setDisplayOverride(result.stages.afterMove);
      setFx({ ...base, step: "move" });
    });
    at(CLOSING_MS + STEP_MS, () => {
      setDisplayOverride(result.stages.afterCollect);
      setFx({ ...base, step: "collect" });
    });
    at(CLOSING_MS + STEP_MS * 2, () => setFx({ ...base, step: "penalty" }));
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
      setLog({ turn: state.turnState.turn, messages: result.messages });
      setPhase(finished ? "finished" : mode === "coop" ? "ready" : "operation");
    });
    return true;
  };

  const ready = () => {
    if (phase !== "ready") return;
    const nextState = pressReady(state, player);
    setState(nextState);
    if (nextState.turnState.timer.phase === "operation") setPhase("operation");
  };

  const reset = () => {
    clearTimers();
    setState(createStateFor(mode));
    setDisplayOverride(null);
    setFx(null);
    setLog(null);
    setPendingMessages([]);
    setPhase(initialPhaseFor(mode));
  };

  return { state, display, phase, busy, fx, pendingMessages, log, cycleTrain, cycleExit, next, ready, reset };
}
