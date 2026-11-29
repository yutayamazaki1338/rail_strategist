/**
 * 盤面の確認画面（SVG の盤面 ＋ HTML の吹き出し・サイドバー）。
 *
 * sampleBoardState.ts の A社チュートリアル盤面を描画し、列車ごとの吹き出しで進行/停止・移動先を設定、
 * 「次のターンへ／前のターンへ／リセット」で状態の変化を確認する。
 * 画面遷移・サーバ通信・秘匿フィルタリングは扱わない。
 *
 * 描画の重ね順（下から）：
 *   1. 駅エリア（角丸枠・駅名・定員ドット）
 *   2. 線路（本線・待避線・駅間の閉塞区間・車両基地への分岐・引き返しの U ターン）
 *   3. 列車コマ
 * 移動の可否・候補は有向エッジのみで判定し、座標は描画にだけ使う。
 * 1ターンの解決は resolveSampleTurn.ts（画面確認用の簡易版）で行う。
 */

import { useMemo, useState } from "react";
import type { Board, BoardEdge, BlockNode, FacilityNode, NodeId } from "../../shared/types/board";
import { isBlock, isFacility } from "../../shared/types/board";
import type { GameState, PenaltyKind } from "../../shared/types/game";
import { PENALTY_KINDS } from "../../shared/types/game";
import type { PassengerColor, PassengerCounts } from "../../shared/types/passenger";
import { getTotalPassengers } from "../../shared/types/passenger";
import type { Train, TrainMotion } from "../../shared/types/train";
import { getTrainDirection } from "../../shared/types/train";
import { createInitialSampleBoardState } from "../mocks/sampleBoardState";
import {
  getDefaultEdge,
  getIntendedEdge,
  getMoveOptions,
  getNodeDisplayName,
  getTrainNodeId,
  getTrainOnBlock,
  getTrainsInFacility,
  resolveSampleTurn,
} from "../mocks/resolveSampleTurn";
import type { BoardLayout, NodeLayout } from "./boardLayout";
import { computeBoardLayout, railPath } from "./boardLayout";
import "./BoardCanvas.css";

// ---------------------------------------------------------------------------
// 表示用ラベル
// ---------------------------------------------------------------------------

const PENALTY_LABEL: Record<PenaltyKind, string> = {
  overCapacity: "定員オーバー",
  blockedAhead: "閉塞",
  royalTrainStopped: "王宮停止",
  freightNotArrived: "貨物未着",
  yellowNotDelivered: "黄色未輸送",
};
const PHASE_LABEL: Record<GameState["turnState"]["timer"]["phase"], string> = {
  ready: "READY",
  operation: "操作中",
  resolving: "解決中",
  finished: "FINISH",
};
const TRAIN_KIND_LABEL: Record<Train["kind"], string> = { local: "普通", freight: "貨物", royal: "王宮" };
const EDGE_ICON: Record<BoardEdge["kind"], string> = { advance: "➜", reversal: "↺", entry: "⤓", exit: "⤒" };
const EDGE_VERB: Record<BoardEdge["kind"], string> = { advance: "進む", reversal: "引き返す", entry: "入庫", exit: "出庫" };

/** 列車コマのテキスト幅に合わせた大きさ。 */
const TOKEN_W = 74;
const TOKEN_H = 22;

function placementLabel(board: Board, train: Train): string {
  const nodeId = getTrainNodeId(train);
  return nodeId ? getNodeDisplayName(board, nodeId) : "盤面外";
}

function motionOf(train: Train): TrainMotion {
  return train.kind === "royal" ? "go" : train.control.motion;
}

/** 拠点内の列車コマの位置。 */
function facilitySlot(layout: NodeLayout, index: number): { x: number; y: number } {
  const perRow = 2;
  const col = index % perRow;
  const row = Math.floor(index / perRow);
  return {
    x: layout.cx - layout.w / 2 + 52 + col * (TOKEN_W + 10),
    y: layout.cy + 6 + row * (TOKEN_H + 6),
  };
}

/** 列車コマの中心座標。 */
function trainAnchor(state: GameState, layout: BoardLayout, train: Train): { x: number; y: number } | null {
  const nodeId = getTrainNodeId(train);
  const node = nodeId ? layout.nodes[nodeId] : undefined;
  if (!node) return null;
  if (train.placement.where === "facility") {
    const index = getTrainsInFacility(state, node.id).findIndex((t) => t.id === train.id);
    return facilitySlot(node, Math.max(0, index));
  }
  return { x: node.cx, y: node.cy };
}

// ---------------------------------------------------------------------------
// Layer 1：駅エリア
// ---------------------------------------------------------------------------

function CapacityDots({ x, y, counts, capacity }: { x: number; y: number; counts: PassengerCounts; capacity: number }) {
  const colors: PassengerColor[] = [
    ...Array<PassengerColor>(counts.green).fill("green"),
    ...Array<PassengerColor>(counts.blue).fill("blue"),
    ...Array<PassengerColor>(counts.yellow).fill("yellow"),
  ];
  return (
    <g>
      {Array.from({ length: capacity }, (_, i) => {
        const color = colors[i];
        return (
          <circle
            key={i}
            cx={x + i * 15}
            cy={y}
            r={5.5}
            className={color ? `bc-dot bc-dot--${color}` : "bc-dot bc-dot--empty"}
          />
        );
      })}
    </g>
  );
}

function StationAreas({ board, layout }: { board: Board; layout: BoardLayout }) {
  return (
    <g className="bc-layer-stations">
      {Object.values(board.stations).map((station) => {
        const s = layout.stations[station.id];
        if (!s) return null;
        const total = getTotalPassengers(station.waiting);
        const full = total >= station.capacity;
        const dotsW = (station.capacity - 1) * 15;
        return (
          <g key={station.id}>
            <rect x={s.x} y={s.y} width={s.w} height={s.h} rx={12} className={`bc-station-area${full ? " is-full" : ""}`} />
            <text x={s.x + s.w / 2} y={s.headerY - 26} className="bc-station-name" textAnchor="middle">
              {station.name}
            </text>
            <CapacityDots x={s.x + s.w / 2 - dotsW / 2 - 14} y={s.headerY - 9} counts={station.waiting} capacity={station.capacity} />
            <text x={s.x + s.w / 2 + dotsW / 2 + 2} y={s.headerY - 5} className={`bc-station-count${full ? " is-full" : ""}`}>
              {total}/{station.capacity}
            </text>
          </g>
        );
      })}
    </g>
  );
}

// ---------------------------------------------------------------------------
// Layer 2：線路・ブロック
// ---------------------------------------------------------------------------

function Rails({
  board,
  layout,
  candidateEdgeIds,
  intendedEdgeId,
}: {
  board: Board;
  layout: BoardLayout;
  candidateEdgeIds: Set<string>;
  intendedEdgeId: string | null;
}) {
  return (
    <g className="bc-layer-rails">
      {Object.values(board.edges).map((edge) => {
        const a = layout.nodes[edge.from];
        const b = layout.nodes[edge.to];
        if (!a || !b) return null;
        const state = edge.id === intendedEdgeId ? " is-intended" : candidateEdgeIds.has(edge.id) ? " is-candidate" : "";

        if (edge.kind === "reversal") {
          // 待避線（外側）から反対路線の待避線へ回り込む U ターン
          const side = a.cx <= layout.width / 2 ? -1 : 1;
          const sx = a.cx + (side * a.w) / 2;
          const ex = b.cx + (side * b.w) / 2;
          const bulge = 58;
          const d = `M ${sx} ${a.cy} C ${sx + side * bulge} ${a.cy}, ${ex + side * bulge} ${b.cy}, ${ex} ${b.cy}`;
          return (
            <g key={edge.id}>
              <path d={d} className={`bc-rail bc-rail--reversal bc-rail--${edge.toLine}${state}`} markerEnd="url(#bc-arrow)" />
              <text
                x={Math.max(sx, ex) * (side > 0 ? 1 : 0) + Math.min(sx, ex) * (side < 0 ? 1 : 0) + side * 50}
                y={(a.cy + b.cy) / 2}
                className="bc-rail-label"
                textAnchor="middle"
              >
                ↺
              </text>
            </g>
          );
        }

        const d = railPath({ x: a.cx, y: a.cy }, { x: b.cx, y: b.cy });
        const cls = edge.kind === "advance" ? `bc-rail bc-rail--${edge.line}` : "bc-rail bc-rail--depot";
        return <path key={edge.id} d={d} className={`${cls}${state}`} />;
      })}
    </g>
  );
}

function BlockShape({
  block,
  node,
  candidate,
  onPick,
}: {
  block: BlockNode;
  node: NodeLayout;
  candidate: boolean;
  onPick: () => void;
}) {
  const x = node.cx - node.w / 2;
  const y = node.cy - node.h / 2;
  const isPlatform = block.location === "station";
  const arrow = block.line === "green" ? "◀" : "▶";
  const label = isPlatform
    ? block.track === "main"
      ? "本線"
      : "待避線"
    : block.location === "section"
      ? `${block.line === "green" ? "G" : "B"}${block.index}`
      : "境界";
  return (
    <g
      className={`bc-block bc-block--${block.line} bc-block--${block.location}${candidate ? " is-candidate" : ""}`}
      onClick={(e) => {
        if (!candidate) return;
        e.stopPropagation();
        onPick();
      }}
    >
      <rect x={x} y={y} width={node.w} height={node.h} rx={isPlatform ? 6 : node.h / 2} className="bc-block__body" />
      {isPlatform ? (
        <text x={x + 4} y={y - 4} className="bc-block__label">
          {label}
        </text>
      ) : (
        <text x={node.cx} y={node.cy + 4} className="bc-block__label bc-block__label--inside" textAnchor="middle">
          {label} {arrow}
        </text>
      )}
    </g>
  );
}

function FacilityShape({
  facility,
  node,
  count,
  candidate,
  onPick,
}: {
  facility: FacilityNode;
  node: NodeLayout;
  count: number;
  candidate: boolean;
  onPick: () => void;
}) {
  const x = node.cx - node.w / 2;
  const y = node.cy - node.h / 2;
  const capacity = facility.facilityKind === "terminalGarage" ? `/${facility.capacity}` : "";
  return (
    <g
      className={`bc-facility${candidate ? " is-candidate" : ""}`}
      onClick={(e) => {
        if (!candidate) return;
        e.stopPropagation();
        onPick();
      }}
    >
      <rect x={x} y={y} width={node.w} height={node.h} rx={8} className="bc-facility__body" />
      <text x={x + 10} y={y + 16} className="bc-facility__name">
        {facility.name}
      </text>
      <text x={x + node.w - 10} y={y + 16} className="bc-facility__count" textAnchor="end">
        {count}編成{capacity}
      </text>
    </g>
  );
}

// ---------------------------------------------------------------------------
// Layer 3：列車コマ
// ---------------------------------------------------------------------------

function TrainToken({
  board,
  train,
  x,
  y,
  selected,
  onSelect,
}: {
  board: Board;
  train: Train;
  x: number;
  y: number;
  selected: boolean;
  onSelect: () => void;
}) {
  const dir = getTrainDirection(board, train);
  const w = TOKEN_W / 2;
  const h = TOKEN_H / 2;
  const tip = 8;
  const points =
    dir === "east"
      ? `${-w},${-h} ${w - tip},${-h} ${w},0 ${w - tip},${h} ${-w},${h}`
      : dir === "west"
        ? `${-w + tip},${-h} ${w},${-h} ${w},${h} ${-w + tip},${h} ${-w},0`
        : null;
  const motion = motionOf(train);
  const yellow = train.kind === "local" ? train.yellowPassengers : 0;

  return (
    <g
      className={`bc-train bc-train--${train.kind} bc-train--${motion}${selected ? " is-selected" : ""}`}
      transform={`translate(${x}, ${y})`}
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
    >
      {points ? (
        <polygon points={points} className="bc-train__body" />
      ) : (
        <rect x={-w} y={-h} width={TOKEN_W} height={TOKEN_H} rx={5} className="bc-train__body" />
      )}
      <text x={dir === "west" ? 3 : -3} y={4} className="bc-train__id" textAnchor="middle">
        {train.id}
      </text>
      <g transform={`translate(${-w + 2}, ${-h - 2})`}>
        <circle r={7} className={`bc-train__motion bc-train__motion--${motion}`} />
        <text y={3.5} textAnchor="middle" className="bc-train__motion-icon">
          {motion === "go" ? "▶" : "■"}
        </text>
      </g>
      {yellow > 0 && (
        <g transform={`translate(${w - 2}, ${-h - 2})`}>
          <circle r={8} className="bc-train__yellow" />
          <text y={3.5} textAnchor="middle" className="bc-train__yellow-text">
            {yellow}
          </text>
        </g>
      )}
    </g>
  );
}

// ---------------------------------------------------------------------------
// 吹き出し（列車の操作）
// ---------------------------------------------------------------------------

const POPOVER_W = 288;

function TrainPopover({
  state,
  train,
  anchor,
  boardWidth,
  boardHeight,
  onClose,
  onMotion,
  onEdge,
}: {
  state: GameState;
  train: Train;
  anchor: { x: number; y: number };
  boardWidth: number;
  boardHeight: number;
  onClose: () => void;
  onMotion: (motion: TrainMotion) => void;
  onEdge: (edgeId: string | null) => void;
}) {
  const { board } = state;
  const options = getMoveOptions(board, train);
  const defaultEdge = getDefaultEdge(board, train);
  const motion = motionOf(train);
  const controllable = train.kind !== "royal";
  const inFacility = train.placement.where === "facility";

  const above = anchor.y > boardHeight * 0.55;
  const left = Math.min(Math.max(anchor.x, POPOVER_W / 2 + 8), boardWidth - POPOVER_W / 2 - 8);
  const tailX = anchor.x - left + POPOVER_W / 2;

  return (
    <div
      className={`bc-popover ${above ? "is-above" : "is-below"}`}
      style={{
        left,
        top: above ? anchor.y - 20 : anchor.y + 20,
        width: POPOVER_W,
        ["--tail-x" as string]: `${tailX}px`,
      }}
      onClick={(e) => e.stopPropagation()}
      role="dialog"
      aria-label={`${train.id} の操作`}
    >
      <header className="bc-popover__header">
        <span className={`bc-kind bc-kind--${train.kind}`}>{TRAIN_KIND_LABEL[train.kind]}</span>
        <strong>{train.id}</strong>
        <button type="button" className="bc-popover__close" onClick={onClose} aria-label="閉じる">
          ×
        </button>
      </header>
      <div className="bc-popover__meta">
        📍 {placementLabel(board, train)}
        {train.kind === "local" && train.yellowPassengers > 0 && (
          <span className="bc-popover__yellow">黄色の乗客 {train.yellowPassengers}名</span>
        )}
      </div>

      {!controllable ? (
        <p className="bc-popover__note">王宮列車はシステムが自動で走らせます。</p>
      ) : (
        <>
          <div className="bc-switch" role="group" aria-label="進行・停止">
            <button type="button" className={`bc-switch__go${motion === "go" ? " is-active" : ""}`} onClick={() => onMotion("go")}>
              ▶ 進行
            </button>
            <button type="button" className={`bc-switch__stop${motion === "stop" ? " is-active" : ""}`} onClick={() => onMotion("stop")}>
              ■ 停止
            </button>
          </div>

          <div className={`bc-routes${motion !== "go" ? " is-disabled" : ""}`}>
            <div className="bc-routes__title">{motion === "go" ? "どこへ進む？" : "停止中（進行にすると移動先を選べます）"}</div>
            {!inFacility && (
              <button
                type="button"
                className={`bc-route${train.control.selectedEdgeId === null ? " is-active" : ""}`}
                disabled={motion !== "go"}
                onClick={() => onEdge(null)}
              >
                <span className="bc-route__icon">★</span>
                <span>おまかせ{defaultEdge ? `（${getNodeDisplayName(board, defaultEdge.to)}）` : "（進める先なし）"}</span>
              </button>
            )}
            {options.map((edge) => {
              const target = board.nodes[edge.to];
              const occupied = target && isBlock(target) ? getTrainOnBlock(state, target.id) : null;
              return (
                <button
                  type="button"
                  key={edge.id}
                  className={`bc-route bc-route--${edge.kind}${train.control.selectedEdgeId === edge.id ? " is-active" : ""}`}
                  disabled={motion !== "go"}
                  onClick={() => onEdge(edge.id)}
                >
                  <span className="bc-route__icon">{EDGE_ICON[edge.kind]}</span>
                  <span>
                    {EDGE_VERB[edge.kind]}：{getNodeDisplayName(board, edge.to)}
                    {occupied && <em className="bc-route__warn">（{occupied.id} がいます）</em>}
                  </span>
                </button>
              );
            })}
            {options.length === 0 && <p className="bc-popover__note">この位置から進める線路はありません。</p>}
            {inFacility && motion === "go" && train.control.selectedEdgeId === null && (
              <p className="bc-popover__note">出庫先を選んでください。</p>
            )}
          </div>
          {motion === "go" && options.length > 0 && (
            <p className="bc-popover__hint">盤面で光っているマスをクリックしても選べます。</p>
          )}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 本体
// ---------------------------------------------------------------------------

export function BoardCanvas() {
  const [state, setState] = useState<GameState>(() => createInitialSampleBoardState());
  const [history, setHistory] = useState<GameState[]>([]);
  const [selectedTrainId, setSelectedTrainId] = useState<string | null>(null);
  const [messages, setMessages] = useState<string[]>([]);

  const { board } = state;
  const layout = useMemo(() => computeBoardLayout(board), [board]);
  const selectedTrain = selectedTrainId ? state.trains[selectedTrainId] ?? null : null;
  const finished = state.turnState.timer.phase === "finished";

  // 選択中の列車の移動候補（ノード → エッジ）と、次のターンに通る予定のエッジ
  const { candidateByNode, candidateEdgeIds, intendedEdgeId } = useMemo(() => {
    const byNode = new Map<NodeId, string>();
    const edges = new Set<string>();
    let intended: string | null = null;
    if (selectedTrain && selectedTrain.kind !== "royal") {
      for (const e of getMoveOptions(board, selectedTrain)) {
        if (!byNode.has(e.to)) byNode.set(e.to, e.id);
        edges.add(e.id);
      }
      intended = getIntendedEdge(board, selectedTrain)?.id ?? null;
    }
    return { candidateByNode: byNode, candidateEdgeIds: edges, intendedEdgeId: intended };
  }, [board, selectedTrain]);

  const updateTrain = (trainId: string, update: (train: Train) => void) => {
    setState((prev) => {
      const next = structuredClone(prev);
      const train = next.trains[trainId];
      if (train) update(train);
      return next;
    });
  };

  const pickEdge = (edgeId: string | null) => {
    if (!selectedTrain) return;
    updateTrain(selectedTrain.id, (t) => {
      if (edgeId !== null) t.control.motion = "go";
      t.control.selectedEdgeId = edgeId;
    });
  };

  const handleNext = () => {
    if (finished) return;
    const result = resolveSampleTurn(state);
    setHistory((h) => [...h, state]);
    setState(result.state);
    setMessages(result.messages.length > 0 ? result.messages : ["変化はありませんでした。"]);
  };

  const handlePrev = () => {
    const prev = history[history.length - 1];
    if (!prev) return;
    setHistory((h) => h.slice(0, -1));
    setState(prev);
    setMessages([`ターン${prev.turnState.turn}の開始時点に戻しました。`]);
  };

  const handleReset = () => {
    setState(createInitialSampleBoardState());
    setHistory([]);
    setSelectedTrainId(null);
    setMessages(["初期状態に戻しました。"]);
  };

  const trains = Object.values(state.trains);
  const anchor = selectedTrain ? trainAnchor(state, layout, selectedTrain) : null;
  const score = state.score.byCompany.A;

  return (
    <div className="bc-root">
      <main className="bc-stage">
        <div className="bc-board" style={{ width: layout.width, height: layout.height }}>
          <svg
            className="bc-svg"
            width={layout.width}
            height={layout.height}
            onClick={() => setSelectedTrainId(null)}
            role="img"
            aria-label="A社チュートリアル盤面"
          >
            <defs>
              <marker id="bc-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
                <path d="M0,0 L10,5 L0,10 z" className="bc-arrowhead" />
              </marker>
              <filter id="bc-glow" x="-50%" y="-50%" width="200%" height="200%">
                <feGaussianBlur stdDeviation="3" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {/* Layer 1：駅エリア */}
            <StationAreas board={board} layout={layout} />

            {/* Layer 2：線路とブロック */}
            <Rails board={board} layout={layout} candidateEdgeIds={candidateEdgeIds} intendedEdgeId={intendedEdgeId} />
            <g className="bc-layer-blocks">
              {Object.values(board.nodes).map((node) => {
                const nl = layout.nodes[node.id];
                if (!nl) return null;
                const candidateEdge = candidateByNode.get(node.id);
                if (isFacility(node)) {
                  return (
                    <FacilityShape
                      key={node.id}
                      facility={node}
                      node={nl}
                      count={getTrainsInFacility(state, node.id).length}
                      candidate={!!candidateEdge}
                      onPick={() => candidateEdge && pickEdge(candidateEdge)}
                    />
                  );
                }
                return (
                  <BlockShape
                    key={node.id}
                    block={node}
                    node={nl}
                    candidate={!!candidateEdge}
                    onPick={() => candidateEdge && pickEdge(candidateEdge)}
                  />
                );
              })}
            </g>

            {/* Layer 3：列車コマ */}
            <g className="bc-layer-trains">
              {trains.map((train) => {
                const p = trainAnchor(state, layout, train);
                if (!p) return null;
                return (
                  <TrainToken
                    key={train.id}
                    board={board}
                    train={train}
                    x={p.x}
                    y={p.y}
                    selected={train.id === selectedTrainId}
                    onSelect={() => setSelectedTrainId(train.id)}
                  />
                );
              })}
            </g>
          </svg>

          {selectedTrain && anchor && (
            <TrainPopover
              state={state}
              train={selectedTrain}
              anchor={anchor}
              boardWidth={layout.width}
              boardHeight={layout.height}
              onClose={() => setSelectedTrainId(null)}
              onMotion={(motion) =>
                updateTrain(selectedTrain.id, (t) => {
                  t.control.motion = motion;
                })
              }
              onEdge={pickEdge}
            />
          )}
        </div>

        <div className="bc-legend">
          <span className="bc-legend__item bc-legend__item--green">緑線 ◀</span>
          <span className="bc-legend__item bc-legend__item--blue">青線 ▶</span>
          <span className="bc-legend__item">↺ 引き返し（待避線から）</span>
          <span className="bc-legend__item bc-legend__item--depot">┄ 車両基地への線</span>
          <span className="bc-legend__item">● 待機乗客</span>
        </div>
      </main>

      <aside className="bc-hud">
        <div className="bc-hud__turn">
          <span className="bc-hud__caption">TURN</span>
          <span className="bc-hud__turn-value">
            {state.turnState.turn}
            <small> / {state.turnState.totalTurns}</small>
          </span>
          <span className="bc-hud__phase">{PHASE_LABEL[state.turnState.timer.phase]}</span>
        </div>

        <div className="bc-hud__score">
          <span className="bc-hud__caption">TEAM 減点</span>
          <span className="bc-hud__score-value">{state.score.teamTotal}</span>
          <div className="bc-hud__penalties">
            {PENALTY_KINDS.map((kind) => (
              <span key={kind} className={`bc-chip${score.counts[kind] > 0 ? " is-hot" : ""}`}>
                {PENALTY_LABEL[kind]} {score.counts[kind]}
              </span>
            ))}
          </div>
        </div>

        <button type="button" className="bc-next" onClick={handleNext} disabled={finished}>
          次のターンへ ▶
        </button>
        <div className="bc-hud__row">
          <button type="button" className="bc-sub" onClick={handlePrev} disabled={history.length === 0}>
            ◀ 戻る
          </button>
          <button type="button" className="bc-sub" onClick={handleReset}>
            ⟲ リセット
          </button>
        </div>

        <div className="bc-hud__trains">
          <span className="bc-hud__caption">列車</span>
          {trains.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`bc-train-row${t.id === selectedTrainId ? " is-selected" : ""}`}
              onClick={() => setSelectedTrainId(t.id)}
            >
              <span className={`bc-train-row__motion bc-train-row__motion--${motionOf(t)}`}>
                {motionOf(t) === "go" ? "▶" : "■"}
              </span>
              <span className="bc-train-row__id">{t.id}</span>
              <span className="bc-train-row__where">{placementLabel(board, t)}</span>
            </button>
          ))}
        </div>

        <details className="bc-log">
          <summary>
            ログ<span className="bc-log__latest">{messages[0] ?? "まだターンを進めていません"}</span>
          </summary>
          <ul>
            {messages.map((m, i) => (
              <li key={i}>{m}</li>
            ))}
          </ul>
        </details>
      </aside>
    </div>
  );
}
