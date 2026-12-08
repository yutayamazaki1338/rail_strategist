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
 * 1ターンの解決は resolveSampleTurn.ts（画面確認用の簡易版）で行う。
 */

import { useEffect, useMemo, useRef, useState } from "react";
import type { NodeId, TrainId } from "../../shared/types/board";
import { isExitReservable, isFacility } from "../../shared/types/board";
import type { CompanyId, GameState, PenaltyKind } from "../../shared/types/game";
import { PENALTY_KINDS, REQUEST_KINDS } from "../../shared/types/game";
import type { DeckKind } from "../../shared/types/passenger";
import { DECK_KINDS } from "../../shared/types/passenger";
import { isPlayerControllable } from "../../shared/types/train";
import { createInitialSampleBoardState } from "../mocks/sampleBoardState";
import { createCoopSampleState, markOpponentReady, pressReady } from "../mocks/mockMatchmaking";
import type { ResolutionStep, SampleMessage } from "../mocks/resolveSampleTurn";
import {
  RESOLUTION_STEPS,
  getIntendedEdge,
  getMoveOptions,
  getTrainOnBlock,
  resolveSampleTurn,
} from "../mocks/resolveSampleTurn";
import { computeWarnings, getExitCycle, getTrainCycle, getTrainOrder } from "./boardOrders";
import { computeBoardLayout } from "./boardLayout";
import { BlockShape, FacilityShape } from "./BoardNodes";
import { BoardRails } from "./BoardRails";
import { RouteArrows } from "./BoardRouteArrows";
import { BoardStations } from "./BoardStations";
import { TrainToken } from "./BoardTrains";
import type { ResolutionFx } from "./resolutionFx";
import { AFTER_PENALTY } from "./resolutionFx";
import "./BoardCanvas.css";

// ---------------------------------------------------------------------------
// 表示用ラベル・演出時間
// ---------------------------------------------------------------------------

const PENALTY_LABEL: Record<PenaltyKind, string> = {
  overCapacity: "定員超過",
  blockedAhead: "閉塞",
  royalTrainStopped: "王宮列車停止",
  freightNotArrived: "貨物未到着",
  yellowNotDelivered: "黄色未輸送",
};
const STEP_LABEL: Record<ResolutionStep, string> = {
  move: "列車移動",
  collect: "乗客回収",
  penalty: "運行の減点",
  spawn: "乗客・特殊列車の発生",
};
const DECK_LABEL: Record<DeckKind, string> = { normal: "通常", green: "緑", blue: "青", yellow: "黄" };

/** 「操作終了」の暗転時間と、解決演出の1ステップの時間（ms）。 */
const CLOSING_MS = 800;
const STEP_MS = 1000;

/**
 * 画面の操作フェーズ（モック内の表示用）。
 * ready は協力プレイの Ready 待ち（列車の操作はできない）。ソロプレイは従来どおり ready を使わない。
 */
type ScreenPhase = "ready" | "operation" | "closing" | "resolving" | "finished";

/** 盤面を開くモード。solo は従来の運行モック、coop は Ready 待ちから始める協力プレイ（模擬）。 */
export type BoardMode = "solo" | "coop";

// Layer 1：駅 → BoardStations.tsx

// Layer 2：線路 → BoardRails.tsx

// Layer 3：ブロック・拠点 → BoardNodes.tsx

// Layer 4：進行先の矢印 → BoardRouteArrows.tsx

// Layer 5：列車 → BoardTrains.tsx

// ---------------------------------------------------------------------------
// 上部バー（山札・ターン・特殊列車の残りターン）と解決ステップ
// ---------------------------------------------------------------------------

const PHASE_LABEL: Record<ScreenPhase, string> = {
  ready: "Ready待ち",
  operation: "操作中",
  closing: "解決中",
  resolving: "解決中",
  finished: "終了",
};

function TopBar({
  state,
  company,
  phase,
  modeLabel,
}: {
  state: GameState;
  company: CompanyId;
  phase: ScreenPhase;
  modeLabel: string;
}) {
  const decks = state.decks[company];
  const turn = state.turnState.turn;
  const countdown = (kind: "royal" | "freight") => {
    const next = state.countdowns.find((c) => c.kind === kind)?.nextTurn ?? null;
    return next === null ? "予定なし" : next <= turn ? "発車" : `あと ${next - turn} ターン`;
  };
  return (
    <header className="bc-top">
      <div className="bc-top__title">
        <span className="bc-top__logo">RAIL STRATEGIST</span>
        <span className="bc-top__sub">
          {modeLabel}・{company}社 運行指令
        </span>
      </div>
      <div className="bc-decks" aria-label="山札">
        {DECK_KINDS.map((kind) => (
          <div key={kind} className={`bc-deck bc-deck--${kind}`} title={`${DECK_LABEL[kind]}の山札（捨て札 ${decks[kind].discardPile.length}枚）`}>
            <span className="bc-deck__card" />
            <span className="bc-deck__label">{DECK_LABEL[kind]}</span>
            <span className="bc-deck__count">{decks[kind].drawPile.length}</span>
          </div>
        ))}
      </div>
      <div className="bc-top__status">
        <div className="bc-top__turn">
          <span className="bc-caption">TURN</span>
          <strong>{turn}</strong>
          <small>/ {state.turnState.totalTurns}</small>
        </div>
        <div className="bc-top__countdowns">
          <span>♛ 王宮列車：{countdown("royal")}</span>
          <span>▤ 貨物列車：{countdown("freight")}</span>
        </div>
        <span className={`bc-phase bc-phase--${phase}`}>{PHASE_LABEL[phase]}</span>
      </div>
    </header>
  );
}

/** 解決ステップの帯。盤面の位置がずれないよう常に表示し、解決中だけ進行中の項目を強調する。 */
function StepBar({ fx, messages }: { fx: ResolutionFx | null; messages: SampleMessage[] }) {
  const resolving = !!fx && fx.step !== "done";
  const activeIndex = resolving ? RESOLUTION_STEPS.indexOf(fx.step as ResolutionStep) : -1;
  return (
    <ol className={`bc-steps${resolving ? " is-resolving" : ""}`} aria-label="ターン解決">
      {RESOLUTION_STEPS.map((step, i) => {
        const n = resolving ? messages.filter((m) => m.step === step).length : 0;
        return (
          <li key={step} className={`bc-steps__item${i === activeIndex ? " is-active" : ""}${i < activeIndex ? " is-done" : ""}`}>
            <span className="bc-steps__no">{i + 1}</span>
            {STEP_LABEL[step]}
            {n > 0 && <span className="bc-steps__n">{n}</span>}
          </li>
        );
      })}
    </ol>
  );
}

// ---------------------------------------------------------------------------
// 本体
// ---------------------------------------------------------------------------

const PLAYER: CompanyId = "A";

function createStateFor(mode: BoardMode): GameState {
  return mode === "coop" ? createCoopSampleState() : createInitialSampleBoardState();
}

function initialPhaseFor(mode: BoardMode): ScreenPhase {
  return mode === "coop" ? "ready" : "operation";
}

export function BoardCanvas({ mode = "solo", onExit }: { mode?: BoardMode; onExit?: () => void }) {
  const [state, setState] = useState<GameState>(() => createStateFor(mode));
  /** 解決演出中に盤面へ表示する途中経過（なければ state を表示）。 */
  const [displayOverride, setDisplayOverride] = useState<GameState | null>(null);
  const [phase, setPhase] = useState<ScreenPhase>(() => initialPhaseFor(mode));
  const [fx, setFx] = useState<ResolutionFx | null>(null);
  const [pendingMessages, setPendingMessages] = useState<SampleMessage[]>([]);
  const [log, setLog] = useState<{ turn: number; messages: SampleMessage[] } | null>(null);
  const [hoveredTrainId, setHoveredTrainId] = useState<TrainId | null>(null);

  const timers = useRef<number[]>([]);
  const clearTimers = () => {
    for (const t of timers.current) window.clearTimeout(t);
    timers.current = [];
  };
  useEffect(() => clearTimers, []);

  const display = displayOverride ?? state;
  const { board } = display;
  const layout = useMemo(() => computeBoardLayout(board), [board]);
  const busy = phase !== "operation";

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

  const handleNext = () => {
    if (busy) return;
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
    setHoveredTrainId(null);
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
  };

  const handleReady = () => {
    if (phase !== "ready") return;
    const next = pressReady(state, PLAYER);
    setState(next);
    if (next.turnState.timer.phase === "operation") setPhase("operation");
  };

  const handleReset = () => {
    clearTimers();
    setState(createStateFor(mode));
    setDisplayOverride(null);
    setFx(null);
    setLog(null);
    setPendingMessages([]);
    setPhase(initialPhaseFor(mode));
  };

  const team = display.score;
  const received = REQUEST_KINDS.map((kind) => state.requests[PLAYER].received[kind]).filter(
    (r): r is NonNullable<typeof r> => !!r && r.sentTurn === state.turnState.turn,
  );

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
                  <button type="button" className="bc-next bc-ready__btn" onClick={handleReady}>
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
          <button type="button" className="bc-sub" onClick={handleReset}>
            ⟲ 最初からやり直す
          </button>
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
      </div>
    </div>
  );
}
