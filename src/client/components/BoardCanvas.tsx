/**
 * 運行画面のモック（docs/08_operation_screen.md）。
 *
 * sampleBoardState.ts の A社チュートリアル盤面を描画し、次を確認する。
 * - 列車本体のクリックで「進行先1 → 停止 → 進行先2 → 進行先1」と指示を切り替える（08 2章）
 * - 車両基地の「出庫」ボタンで「予約なし → 出庫先1 → 出庫先2 → 予約なし」と予約を切り替える（08 3章）
 * - 「次のターンへ進む」で操作を終え、4ステップの解決演出を見て次ターンへ進む（08 4章）
 * 時間制限・ターン巻き戻し・要請の送信・サーバ通信・秘匿フィルタリングは扱わない（08 5章）。
 *
 * 描画の重ね順（下から）：駅（ホーム・看板・待機スロット）→ 線路 → ブロック・拠点 → 進行先の矢印 → 列車
 * 移動の可否・候補は有向エッジのみで判定し、座標は描画にだけ使う。
 * ターン進行は useBoardTurn.ts が持ち、1ターンの解決は resolveSampleTurn.ts（画面確認用の簡易版）で行う。
 */

<<<<<<< HEAD
import { useEffect, useMemo, useRef, useState } from "react";
import type { Board, BlockNode, EdgeId, FacilityNode, NodeId, StationId, TrainId } from "../../shared/types/board";
import { getFacilityTrainCount, getNextExitTrainId, isBlock, isExitReservable, isFacility } from "../../shared/types/board";
import type { CompanyId, GameState, PenaltyKind } from "../../shared/types/game";
import { PENALTY_KINDS, REQUEST_KINDS } from "../../shared/types/game";
import type { DeckKind, PassengerColor, PassengerCounts } from "../../shared/types/passenger";
import { DECK_KINDS, PASSENGER_COLORS, getTotalPassengers } from "../../shared/types/passenger";
import type { Train } from "../../shared/types/train";
import { getTrainDirection, isPlayerControllable } from "../../shared/types/train";
import { markOpponentReady, pressReady } from "../mocks/mockMatchmaking";
import type { ResolutionStep, SampleMessage, SampleTurnResolution } from "../../shared/engine/resolveSampleTurn";
import {
  RESOLUTION_STEPS,
  getDefaultEdge,
  getExitOptions,
  getIntendedEdge,
  getMoveOptions,
  getNodeDisplayName,
  getReservedExitEdge,
  getTrainOnBlock,
  resolveSampleTurn,
} from "../../shared/engine/resolveSampleTurn";
import type { BoardLayout, NodeLayout } from "./boardLayout";
import { LAYOUT, computeBoardLayout, edgePath } from "./boardLayout";
=======
import { useMemo, useState } from "react";
import type { TrainId } from "../../shared/types/board";
import { isFacility } from "../../shared/types/board";
import type { CompanyId } from "../../shared/types/game";
import { isPlayerControllable } from "../../shared/types/train";
import { getIntendedEdge, getMoveOptions, getTrainOnBlock } from "../mocks/resolveSampleTurn";
import { computeWarnings } from "./boardOrders";
import { computeBoardLayout } from "./boardLayout";
import { BlockShape, FacilityShape } from "./BoardNodes";
import { BoardRails } from "./BoardRails";
import { RouteArrows } from "./BoardRouteArrows";
import { BoardSidePanel } from "./BoardSidePanel";
import { BoardStations } from "./BoardStations";
import { StepBar, TopBar } from "./BoardTopBar";
import { TrainToken } from "./BoardTrains";
import { AFTER_PENALTY } from "./resolutionFx";
import type { BoardMode } from "./screenPhase";
import { useBoardTurn } from "./useBoardTurn";
>>>>>>> 919a194b74121af0baa0db2de96aeef26f3d9820
import "./BoardCanvas.css";

export type { BoardMode } from "./screenPhase";

// ターン進行（状態・操作・解決演出のタイマー） → useBoardTurn.ts

// Layer 1：駅 → BoardStations.tsx

// Layer 2：線路 → BoardRails.tsx

// Layer 3：ブロック・拠点 → BoardNodes.tsx

// Layer 4：進行先の矢印 → BoardRouteArrows.tsx

// Layer 5：列車 → BoardTrains.tsx

// 上部バー・解決ステップ → BoardTopBar.tsx

// 右側パネル → BoardSidePanel.tsx

// ---------------------------------------------------------------------------
// 本体
// ---------------------------------------------------------------------------

const PLAYER: CompanyId = "A";

<<<<<<< HEAD
function initialPhaseFor(mode: BoardMode): ScreenPhase {
  return mode === "coop" ? "ready" : "operation";
}

/** ローカルで1ターン解決する（協力プレイのモック用。サーバーにつながっていないときに使う）。 */
const resolveLocally = (state: GameState): Promise<SampleTurnResolution> => Promise.resolve(resolveSampleTurn(state));

export function BoardCanvas({
  mode = "solo",
  initialState,
  resolveTurn,
  onExit,
}: {
  mode?: BoardMode;
  /** 初期状態（ソロはサーバーから受け取ったもの、協力プレイはモック）。「最初からやり直す」もこの状態に戻す。 */
  initialState: GameState;
  /**
   * 操作を確定して1ターン解決する（ソロはサーバーの GameRoom）。省略するとローカルのモックで解決する。
   * 渡されたときは、確定状態がサーバー側にあるため「最初からやり直す」は出さない。
   */
  resolveTurn?: (draft: GameState) => Promise<SampleTurnResolution>;
  onExit?: () => void;
}) {
  const [state, setState] = useState<GameState>(() => structuredClone(initialState));
  /** 解決演出中に盤面へ表示する途中経過（なければ state を表示）。 */
  const [displayOverride, setDisplayOverride] = useState<GameState | null>(null);
  const [phase, setPhase] = useState<ScreenPhase>(() => initialPhaseFor(mode));
  const [fx, setFx] = useState<ResolutionFx | null>(null);
  const [pendingMessages, setPendingMessages] = useState<SampleMessage[]>([]);
  const [log, setLog] = useState<{ turn: number; messages: SampleMessage[] } | null>(null);
=======
export function BoardCanvas({ mode = "solo", onExit }: { mode?: BoardMode; onExit?: () => void }) {
  const { state, display, phase, busy, fx, pendingMessages, log, cycleTrain, cycleExit, next, ready, reset } = useBoardTurn(
    mode,
    PLAYER,
  );
>>>>>>> 919a194b74121af0baa0db2de96aeef26f3d9820
  const [hoveredTrainId, setHoveredTrainId] = useState<TrainId | null>(null);
  /** 操作確定に失敗したときのメッセージ。 */
  const [commitError, setCommitError] = useState<string | null>(null);

<<<<<<< HEAD
  const timers = useRef<number[]>([]);
  const clearTimers = () => {
    for (const t of timers.current) window.clearTimeout(t);
    timers.current = [];
  };
  /** 画面を離れたあとに解決結果が届いても、演出を始めないためのフラグ。 */
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimers();
    };
  }, []);

  const display = displayOverride ?? state;
=======
>>>>>>> 919a194b74121af0baa0db2de96aeef26f3d9820
  const { board } = display;
  const layout = useMemo(() => computeBoardLayout(board), [board]);

  const warnings = useMemo(() => (busy ? [] : computeWarnings(state)), [state, busy]);
  const warnEdges = useMemo(() => new Set(warnings.map((w) => w.edgeId)), [warnings]);

  // マウスを乗せた列車の、選んでいない進行先（切り替え候補）を薄く表示する
  const ghostEdges = useMemo(() => {
    if (busy || !hoveredTrainId) return [];
    const train = state.trains[hoveredTrainId];
    if (!train || !isPlayerControllable(train)) return [];
    const current = getIntendedEdge(state.board, train)?.id;
    return getMoveOptions(state.board, train)
      .map((e) => e.id)
      .filter((id) => id !== current);
  }, [busy, hoveredTrainId, state]);

<<<<<<< HEAD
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

  const handleNext = async () => {
    if (busy) return;
    // 結果が届くまでは「操作終了」の幕を出して操作を止める
    clearTimers();
    setHoveredTrainId(null);
    setCommitError(null);
    setPhase("closing");
    let result: SampleTurnResolution;
    try {
      result = await (resolveTurn ?? resolveLocally)(state);
    } catch (e) {
      if (!mounted.current) return;
      setCommitError(e instanceof Error ? e.message : String(e));
      setPhase("operation");
      return;
    }
    if (!mounted.current) return;
    playResolution(result);
  };

  /** 解決結果を4段階の演出で見せてから、次のターンの状態にする。 */
  const playResolution = (result: SampleTurnResolution) => {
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

    setFx(null);
    setPendingMessages(result.messages);
    const at =(ms: number, fn: () => void) => timers.current.push(window.setTimeout(fn, ms));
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
  };

  const handleReady = () => {
    if (phase !== "ready") return;
    const next = pressReady(state, PLAYER);
    setState(next);
    if (next.turnState.timer.phase === "operation") setPhase("operation");
  };

  const handleReset = () => {
    clearTimers();
    setState(structuredClone(initialState));
    setDisplayOverride(null);
    setFx(null);
    setLog(null);
    setPendingMessages([]);
    setCommitError(null);
    setPhase(initialPhaseFor(mode));
  };

  const team = display.score;
  const received = REQUEST_KINDS.map((kind) => state.requests[PLAYER].received[kind]).filter(
    (r): r is NonNullable<typeof r> => !!r && r.sentTurn === state.turnState.turn,
  );

=======
  // ターンの解決を始めたら、ホバー中の候補表示を消す
  const handleNext = () => {
    if (next()) setHoveredTrainId(null);
  };

>>>>>>> 919a194b74121af0baa0db2de96aeef26f3d9820
  return (
    <div className="bc-app">
      <TopBar state={display} company={PLAYER} phase={phase} modeLabel={mode === "coop" ? "協力プレイ" : "ソロプレイ"} />
      <StepBar fx={fx} messages={pendingMessages} />

      <div className="bc-body">
        <main className="bc-stage">
          <div className="bc-board" style={{ width: layout.width, height: layout.height }}>
            <svg className="bc-svg" width={layout.width} height={layout.height} role="img" aria-label={`${PLAYER}社の路線図`}>
              <defs>
                {[
                  ["bc-head", "bc-head__fill"],
                  ["bc-head-warn", "bc-head__fill is-warn"],
                  ["bc-head-royal", "bc-head__fill is-royal"],
                  ["bc-head-ghost", "bc-head__fill is-ghost"],
                ].map(([id, cls]) => (
                  <marker key={id} id={id} viewBox="0 0 10 10" refX="6" refY="5" markerWidth="5" markerHeight="5" orient="auto">
                    <path d="M0,0 L10,5 L0,10 z" className={cls} />
                  </marker>
                ))}
              </defs>

              <BoardStations board={board} layout={layout} fx={fx} />
              <BoardRails board={board} layout={layout} />
              <g className="bc-layer-blocks">
                {Object.values(board.nodes).map((node) => {
                  const nl = layout.nodes[node.id];
                  if (!nl) return null;
                  if (isFacility(node)) {
                    return (
                      <FacilityShape
                        key={node.id}
                        board={board}
                        facility={node}
                        node={nl}
                        blocked={!!fx && AFTER_PENALTY.has(fx.step) && fx.blockedFacilities.has(node.id)}
                        disabled={busy}
                        onCycleExit={() => cycleExit(node.id)}
                      />
                    );
                  }
                  return <BlockShape key={node.id} block={node} node={nl} occupied={!!getTrainOnBlock(display, node.id)} />;
                })}
              </g>
              {!busy && <RouteArrows state={display} layout={layout} warnEdges={warnEdges} ghostEdges={ghostEdges} />}
              <g className="bc-layer-trains">
                {Object.values(display.trains).map((train) => {
                  if (train.placement.where !== "block") return null;
                  const nl = layout.nodes[train.placement.blockId];
                  if (!nl) return null;
                  return (
                    <TrainToken
                      key={train.id}
                      board={board}
                      train={train}
                      x={nl.cx}
                      y={nl.cy}
                      blocked={!!fx && AFTER_PENALTY.has(fx.step) && fx.blockedTrains.has(train.id)}
                      disabled={busy}
                      onCycle={() => cycleTrain(train.id)}
                      onHover={(h) => setHoveredTrainId(h ? train.id : null)}
                    />
                  );
                })}
              </g>
            </svg>

            {phase === "closing" && (
              <div className="bc-curtain">
                <span>操作終了</span>
              </div>
            )}

            {phase === "ready" && (
              <div className="bc-ready" role="dialog" aria-label="Ready待ち">
                <div className="bc-ready__card">
                  <span className="bc-caption">第{state.turnState.turn}ターン</span>
                  <strong className="bc-ready__title">Ready 待ち</strong>
                  <ul className="bc-ready__list">
                    {(["A", "B"] as const).map((c) => (
                      <li key={c} className={state.turnState.readyByCompany[c] ? "is-ready" : ""}>
                        <span>
                          {c}社（{state.participants[c].displayName ?? c}）
                        </span>
                        <b>{state.turnState.readyByCompany[c] ? "準備完了 ✓" : "未完了"}</b>
                      </li>
                    ))}
                  </ul>
                  <button type="button" className="bc-next bc-ready__btn" onClick={ready}>
                    準備完了（Ready）
                  </button>
                  <p className="bc-muted">全員が準備完了になると操作フェーズが始まります。</p>
                </div>
              </div>
            )}
          </div>

          <div className="bc-legend">
            <span className="bc-legend__item bc-legend__item--green">緑線 ◀ 西行き</span>
            <span className="bc-legend__item bc-legend__item--blue">青線 ▶ 東行き</span>
            <span className="bc-legend__item">↺ 引き返し線（待避線どうし）</span>
            <span className="bc-legend__item bc-legend__item--depot">┄ 車両基地への線</span>
            <span className="bc-legend__item bc-legend__item--arrow">➜ 次のターンの進行先</span>
          </div>
        </main>

<<<<<<< HEAD
        <aside className="bc-side">
          <section className="bc-card bc-score">
            <span className="bc-caption">チーム減点</span>
            <strong className="bc-score__value">{team.teamTotal}</strong>
            <div className="bc-score__chips">
              {PENALTY_KINDS.map((kind) => {
                const n = team.byCompany.A.counts[kind] + team.byCompany.B.counts[kind];
                return (
                  <span key={kind} className={`bc-chip${n > 0 ? " is-hot" : ""}`}>
                    {PENALTY_LABEL[kind]} {n}
                  </span>
                );
              })}
            </div>
          </section>

          {phase === "ready" ? (
            <button type="button" className="bc-next" onClick={handleReady}>
              準備完了（Ready）
            </button>
          ) : (
            <button type="button" className="bc-next" onClick={handleNext} disabled={busy}>
              {phase === "finished" ? "ゲーム終了" : busy ? "解決中…" : "次のターンへ進む ▶"}
            </button>
          )}
          {!resolveTurn && (
            <button type="button" className="bc-sub" onClick={handleReset}>
              ⟲ 最初からやり直す
            </button>
          )}
          {onExit && (
            <button type="button" className="bc-sub" onClick={onExit}>
              ⌂ タイトルへ戻る
            </button>
          )}

          <section className="bc-card">
            <span className="bc-caption">受け取った要請</span>
            {received.length === 0 ? (
              <p className="bc-muted">このターンに受け取った要請はありません。</p>
            ) : (
              received.map((r) => (
                <div key={r.kind} className={`bc-request bc-request--${r.kind}`}>
                  <strong>{r.kind === "go" ? "GO" : "STOP"}</strong>
                  <span>{r.comment ?? "（コメントなし）"}</span>
                </div>
              ))
            )}
          </section>

          {commitError && (
            <section className="bc-card bc-warnings" role="alert">
              <span className="bc-caption">操作確定に失敗しました</span>
              <p>⚠ {commitError}</p>
            </section>
          )}

          {warnings.length > 0 && (
            <section className="bc-card bc-warnings">
              <span className="bc-caption">注意</span>
              {warnings.map((w) => (
                <p key={w.edgeId}>⚠ {w.text}</p>
              ))}
            </section>
          )}

          <section className="bc-card bc-help">
            <span className="bc-caption">操作</span>
            <p>
              <b>列車をクリック</b>：進行先1 → 停止 → 進行先2 と切り替え
            </p>
            <p>
              <b>出庫ボタン</b>：予約なし → 出庫先1 → 出庫先2
            </p>
            <p className="bc-muted">列車にマウスを乗せると、ほかの進行先が薄く表示されます。</p>
          </section>

          <details className="bc-card bc-log">
            <summary>
              <span className="bc-caption">ログ</span>
              <span className="bc-log__latest">{log ? `ターン${log.turn}の結果（${log.messages.length}件）` : "まだターンを進めていません"}</span>
            </summary>
            {log &&
              RESOLUTION_STEPS.map((step) => {
                const items = log.messages.filter((m) => m.step === step);
                if (items.length === 0) return null;
                return (
                  <div key={step} className="bc-log__group">
                    <h4>{STEP_LABEL[step]}</h4>
                    <ul>
                      {items.map((m, i) => (
                        <li key={i}>{m.text}</li>
                      ))}
                    </ul>
                  </div>
                );
              })}
          </details>
        </aside>
=======
        <BoardSidePanel
          score={display.score}
          phase={phase}
          busy={busy}
          requests={state.requests[PLAYER]}
          turn={state.turnState.turn}
          warnings={warnings}
          log={log}
          onReady={ready}
          onNext={handleNext}
          onReset={reset}
          onExit={onExit}
        />
>>>>>>> 919a194b74121af0baa0db2de96aeef26f3d9820
      </div>
    </div>
  );
}
