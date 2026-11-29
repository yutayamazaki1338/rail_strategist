/**
 * 盤面の確認画面（HTML + CSS、接続線のみ SVG）。
 *
 * sampleBoardState.ts の A社チュートリアル盤面を描画し、列車の進行/停止・移動先エッジの選択、
 * 「次のターンへ進む／前のターンへ戻る／リセット」で状態の変化を確認する。
 * 画面遷移・サーバ通信・秘匿フィルタリングは扱わない。
 *
 * - 盤面の配置は各ノードの position（仮の論理座標）を使う。移動の可否・候補は有向エッジのみで判定する。
 * - 1ターンの解決は resolveSampleTurn.ts（画面確認用の簡易版）で行う。
 */

import { useMemo, useState } from "react";
import type { Board, BoardEdge, BlockNode, FacilityNode, LineColor, NodeId, Point } from "../../shared/types/board";
import { isBlock, isFacility } from "../../shared/types/board";
import type { GameState, PenaltyKind } from "../../shared/types/game";
import { PENALTY_KINDS } from "../../shared/types/game";
import type { PassengerCounts } from "../../shared/types/passenger";
import { getTotalPassengers } from "../../shared/types/passenger";
import type { Train, TrainMotion } from "../../shared/types/train";
import { createInitialSampleBoardState } from "../mocks/sampleBoardState";
import {
  getDefaultEdge,
  getMoveOptions,
  getNodeDisplayName,
  getTrainNodeId,
  getTrainOnBlock,
  getTrainsInFacility,
  resolveSampleTurn,
} from "../mocks/resolveSampleTurn";
import "./BoardCanvas.css";

// ---------------------------------------------------------------------------
// レイアウト（論理座標 → ピクセル）
// ---------------------------------------------------------------------------

const CELL_W = 132;
const CELL_H = 70;
const NODE_W = 112;
const NODE_H = 48;
const PAD_X = 48;
/** 上部に駅カードを置くための余白。 */
const PAD_TOP = 128;

function toPixel(p: Point): { x: number; y: number } {
  return { x: PAD_X + p.x * CELL_W + CELL_W / 2, y: PAD_TOP + p.y * CELL_H + CELL_H / 2 };
}

function nodeCenter(board: Board, nodeId: NodeId): { x: number; y: number } | null {
  const pos = board.nodes[nodeId]?.position;
  return pos ? toPixel(pos) : null;
}

// ---------------------------------------------------------------------------
// 表示用ラベル
// ---------------------------------------------------------------------------

const LINE_LABEL: Record<LineColor, string> = { green: "緑線 ←", blue: "青線 →" };
const PENALTY_LABEL: Record<PenaltyKind, string> = {
  overCapacity: "定員オーバー",
  blockedAhead: "閉塞",
  royalTrainStopped: "王宮列車停止",
  freightNotArrived: "貨物未到着",
  yellowNotDelivered: "黄色乗客未輸送",
};
const PHASE_LABEL: Record<GameState["turnState"]["timer"]["phase"], string> = {
  ready: "Ready待ち",
  operation: "操作フェーズ",
  resolving: "自動解決",
  finished: "ゲーム終了",
};
const TRAIN_KIND_LABEL: Record<Train["kind"], string> = { local: "普通", freight: "貨物", royal: "王宮" };

function blockShortLabel(block: BlockNode): string {
  if (block.location === "station") return block.track === "main" ? "本線" : "待避線";
  if (block.location === "section") return `${block.line === "green" ? "G" : "B"}${block.index}`;
  return "境界";
}

function edgeLabel(board: Board, edge: BoardEdge): string {
  const to = getNodeDisplayName(board, edge.to);
  switch (edge.kind) {
    case "advance":
      return `進む → ${to}`;
    case "reversal":
      return `引き返し → ${to}`;
    case "entry":
      return `入庫 → ${to}`;
    case "exit":
      return `出庫 → ${to}`;
  }
}

function placementLabel(board: Board, train: Train): string {
  const nodeId = getTrainNodeId(train);
  return nodeId ? getNodeDisplayName(board, nodeId) : "盤面外";
}

// ---------------------------------------------------------------------------
// 小さな部品
// ---------------------------------------------------------------------------

function PassengerChips({ counts }: { counts: PassengerCounts }) {
  return (
    <span className="bc-passengers">
      <span className="bc-pax bc-pax--green" title="緑の乗客">緑 {counts.green}</span>
      <span className="bc-pax bc-pax--blue" title="青の乗客">青 {counts.blue}</span>
      <span className="bc-pax bc-pax--yellow" title="黄色の乗客">黄 {counts.yellow}</span>
    </span>
  );
}

function TrainChip({
  train,
  selected,
  onSelect,
}: {
  train: Train;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  const motion: TrainMotion = train.kind === "royal" ? "go" : train.control.motion;
  return (
    <button
      type="button"
      className={`bc-train bc-train--${train.kind}${selected ? " is-selected" : ""}`}
      onClick={(e) => {
        e.stopPropagation();
        onSelect(train.id);
      }}
      title={`${train.id}（${TRAIN_KIND_LABEL[train.kind]}）`}
    >
      <span className={`bc-train__motion bc-train__motion--${motion}`}>{motion === "go" ? "▶" : "■"}</span>
      <span className="bc-train__id">{train.id}</span>
      {train.kind === "local" && train.yellowPassengers > 0 && (
        <span className="bc-train__yellow" title="保持している黄色の乗客">黄{train.yellowPassengers}</span>
      )}
    </button>
  );
}

// ---------------------------------------------------------------------------
// 盤面
// ---------------------------------------------------------------------------

function EdgeLayer({
  board,
  width,
  height,
  highlightEdgeIds,
}: {
  board: Board;
  width: number;
  height: number;
  highlightEdgeIds: Set<string>;
}) {
  const edges = Object.values(board.edges);
  const xs = Object.values(board.nodes).map((n) => n.position?.x ?? 0);
  const midX = (Math.min(...xs) + Math.max(...xs)) / 2;

  return (
    <svg className="bc-edges" width={width} height={height} aria-hidden="true">
      <defs>
        {(["green", "blue", "gray", "hl"] as const).map((c) => (
          <marker
            key={c}
            id={`bc-arrow-${c}`}
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M0,0 L10,5 L0,10 z" className={`bc-arrowhead bc-arrowhead--${c}`} />
          </marker>
        ))}
      </defs>
      {edges.map((edge) => {
        const from = nodeCenter(board, edge.from);
        const to = nodeCenter(board, edge.to);
        if (!from || !to) return null;
        const hl = highlightEdgeIds.has(edge.id);
        const color = hl ? "hl" : edge.kind === "entry" || edge.kind === "exit" ? "gray" : edge.kind === "reversal" ? edge.toLine : edge.line;
        const cls = `bc-edge bc-edge--${edge.kind} bc-edge--${color}`;

        if (edge.kind === "reversal") {
          // 引き返し線は駅の外側に弧を描く（西端の駅は左、東端の駅は右）
          const side = (board.nodes[edge.from]?.position?.x ?? 0) <= midX ? -1 : 1;
          const x1 = from.x + side * (NODE_W / 2);
          const x2 = to.x + side * (NODE_W / 2);
          const cx = Math.max(x1, x2) * (side > 0 ? 1 : 0) + Math.min(x1, x2) * (side < 0 ? 1 : 0) + side * 44;
          const d = `M ${x1} ${from.y} Q ${cx} ${(from.y + to.y) / 2} ${x2} ${to.y}`;
          return <path key={edge.id} d={d} className={cls} markerEnd={`url(#bc-arrow-${color})`} fill="none" />;
        }

        // ノードの縁から縁へ引く
        const dx = to.x - from.x;
        const dy = to.y - from.y;
        const len = Math.hypot(dx, dy) || 1;
        const shrinkFrom = Math.min(NODE_W / 2 / Math.abs(dx / len || 1e-9), NODE_H / 2 / Math.abs(dy / len || 1e-9));
        const shrinkTo = shrinkFrom;
        const x1 = from.x + (dx / len) * shrinkFrom;
        const y1 = from.y + (dy / len) * shrinkFrom;
        const x2 = to.x - (dx / len) * (shrinkTo + 2);
        const y2 = to.y - (dy / len) * (shrinkTo + 2);
        return (
          <line key={edge.id} x1={x1} y1={y1} x2={x2} y2={y2} className={cls} markerEnd={`url(#bc-arrow-${color})`} />
        );
      })}
    </svg>
  );
}

function BlockBox({
  board,
  block,
  train,
  selectedTrainId,
  isCandidate,
  onSelectTrain,
}: {
  board: Board;
  block: BlockNode;
  train: Train | null;
  selectedTrainId: string | null;
  isCandidate: boolean;
  onSelectTrain: (id: string) => void;
}) {
  if (!block.position) return null;
  const c = toPixel(block.position);
  const title = getNodeDisplayName(board, block.id);
  return (
    <div
      className={`bc-node bc-block bc-block--${block.line} bc-block--${block.location}${isCandidate ? " is-candidate" : ""}`}
      style={{ left: c.x - NODE_W / 2, top: c.y - NODE_H / 2, width: NODE_W, height: NODE_H }}
      title={`${title}（${block.id}）`}
    >
      <span className="bc-block__label">{blockShortLabel(block)}</span>
      {train && <TrainChip train={train} selected={train.id === selectedTrainId} onSelect={onSelectTrain} />}
    </div>
  );
}

function FacilityBox({
  facility,
  trains,
  selectedTrainId,
  isCandidate,
  onSelectTrain,
}: {
  facility: FacilityNode;
  trains: Train[];
  selectedTrainId: string | null;
  isCandidate: boolean;
  onSelectTrain: (id: string) => void;
}) {
  if (!facility.position) return null;
  const c = toPixel(facility.position);
  const width = NODE_W * 1.4;
  const capacity = facility.facilityKind === "terminalGarage" ? ` / ${facility.capacity}` : "";
  return (
    <div
      className={`bc-node bc-facility${isCandidate ? " is-candidate" : ""}`}
      style={{ left: c.x - width / 2, top: c.y - NODE_H / 2, width, minHeight: NODE_H }}
      title={facility.id}
    >
      <div className="bc-facility__name">
        {facility.name}
        <span className="bc-facility__count">
          {trains.length}編成{capacity}
        </span>
      </div>
      <div className="bc-facility__trains">
        {trains.map((t) => (
          <TrainChip key={t.id} train={t} selected={t.id === selectedTrainId} onSelect={onSelectTrain} />
        ))}
      </div>
    </div>
  );
}

function StationCard({ board, stationId }: { board: Board; stationId: string }) {
  const station = board.stations[stationId];
  if (!station?.position) return null;
  const c = toPixel({ x: station.position.x, y: 0 });
  const total = getTotalPassengers(station.waiting);
  const full = total >= station.capacity;
  return (
    <div className={`bc-station${full ? " is-full" : ""}`} style={{ left: c.x - NODE_W / 2 - 8, top: 8, width: NODE_W + 16 }}>
      <div className="bc-station__name">{station.name}</div>
      <div className="bc-station__meta">
        {station.structure === "major" ? "主要駅" : "中間駅"}
        {station.reversal && ` ・引き返し ${station.reversal.fromLine === "green" ? "緑→青" : "青→緑"}`}
      </div>
      <div className="bc-station__waiting">
        待機 <strong>{total}</strong> / {station.capacity}
      </div>
      <PassengerChips counts={station.waiting} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// 操作パネル
// ---------------------------------------------------------------------------

function TrainPanel({
  state,
  train,
  onChangeMotion,
  onSelectEdge,
}: {
  state: GameState;
  train: Train;
  onChangeMotion: (motion: TrainMotion) => void;
  onSelectEdge: (edgeId: string | null) => void;
}) {
  const { board } = state;
  const options = getMoveOptions(board, train);
  const defaultEdge = getDefaultEdge(board, train);
  const controllable = train.kind !== "royal";
  const inFacility = train.placement.where === "facility";

  return (
    <section className="bc-panel__section">
      <h3>
        選択中：{train.id}（{TRAIN_KIND_LABEL[train.kind]}・{train.owner === "special" ? "特別車両" : `${train.owner}社`}）
      </h3>
      <dl className="bc-dl">
        <dt>現在位置</dt>
        <dd>{placementLabel(board, train)}</dd>
        {train.kind === "local" && (
          <>
            <dt>黄色の乗客</dt>
            <dd>{train.yellowPassengers}名</dd>
          </>
        )}
      </dl>

      {!controllable ? (
        <p className="bc-note">王宮列車はシステムが自動制御するため操作できません。</p>
      ) : (
        <>
          <div className="bc-toggle" role="group" aria-label="進行・停止">
            {(["go", "stop"] as const).map((m) => (
              <button
                key={m}
                type="button"
                className={train.control.motion === m ? "is-active" : ""}
                onClick={() => onChangeMotion(m)}
              >
                {m === "go" ? "▶ 進行" : "■ 停止"}
              </button>
            ))}
          </div>

          <fieldset className="bc-options" disabled={train.control.motion !== "go"}>
            <legend>移動先（有向エッジ）</legend>
            {!inFacility && (
              <label>
                <input
                  type="radio"
                  name="edge"
                  checked={train.control.selectedEdgeId === null}
                  onChange={() => onSelectEdge(null)}
                />
                既定（{defaultEdge ? edgeLabel(board, defaultEdge) : "進める先なし"}）
              </label>
            )}
            {options.map((edge) => {
              const target = board.nodes[edge.to];
              const occupied = target && isBlock(target) ? getTrainOnBlock(state, target.id) : null;
              return (
                <label key={edge.id}>
                  <input
                    type="radio"
                    name="edge"
                    checked={train.control.selectedEdgeId === edge.id}
                    onChange={() => onSelectEdge(edge.id)}
                  />
                  {edgeLabel(board, edge)}
                  {occupied && <span className="bc-warn">（現在 {occupied.id} がいます）</span>}
                </label>
              );
            })}
            {options.length === 0 && <p className="bc-note">この位置から進める有向エッジはありません。</p>}
            {inFacility && train.control.selectedEdgeId === null && (
              <p className="bc-note">出庫するには出庫先を選んでください。</p>
            )}
          </fieldset>
        </>
      )}
    </section>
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
  const selectedTrain = selectedTrainId ? state.trains[selectedTrainId] ?? null : null;
  const finished = state.turnState.timer.phase === "finished";

  // 選択中の列車の移動候補（盤面のハイライト用）
  const { candidateNodeIds, highlightEdgeIds } = useMemo(() => {
    const nodes = new Set<string>();
    const edges = new Set<string>();
    if (selectedTrain) {
      for (const e of getMoveOptions(board, selectedTrain)) {
        nodes.add(e.to);
        edges.add(e.id);
      }
    }
    return { candidateNodeIds: nodes, highlightEdgeIds: edges };
  }, [board, selectedTrain]);

  const positions = Object.values(board.nodes).map((n) => n.position ?? { x: 0, y: 0 });
  const width = PAD_X * 2 + (Math.max(...positions.map((p) => p.x)) + 1) * CELL_W;
  const height = PAD_TOP + (Math.max(...positions.map((p) => p.y)) + 1) * CELL_H + 24;

  const updateTrain = (trainId: string, update: (train: Train) => void) => {
    setState((prev) => {
      const next = structuredClone(prev);
      const train = next.trains[trainId];
      if (train) update(train);
      return next;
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

  const blocks = Object.values(board.nodes).filter(isBlock);
  const facilities = Object.values(board.nodes).filter(isFacility);
  const companyScore = state.score.byCompany.A;

  return (
    <div className="bc-root">
      <header className="bc-header">
        <h1>RAIL STRATEGIST：A社チュートリアル盤面（確認用）</h1>
        <div className="bc-legend">
          <span className="bc-legend__line bc-legend__line--green">{LINE_LABEL.green}</span>
          <span className="bc-legend__line bc-legend__line--blue">{LINE_LABEL.blue}</span>
          <span className="bc-legend__item">▶ 進行 / ■ 停止</span>
          <span className="bc-legend__item bc-legend__item--candidate">選択中の列車の移動先候補</span>
        </div>
      </header>

      <div className="bc-layout">
        <div className="bc-board-scroll">
          <div className="bc-board" style={{ width, height }} onClick={() => setSelectedTrainId(null)}>
            <EdgeLayer board={board} width={width} height={height} highlightEdgeIds={highlightEdgeIds} />
            {Object.keys(board.stations).map((id) => (
              <StationCard key={id} board={board} stationId={id} />
            ))}
            {blocks.map((block) => (
              <BlockBox
                key={block.id}
                board={board}
                block={block}
                train={getTrainOnBlock(state, block.id)}
                selectedTrainId={selectedTrainId}
                isCandidate={candidateNodeIds.has(block.id)}
                onSelectTrain={setSelectedTrainId}
              />
            ))}
            {facilities.map((facility) => (
              <FacilityBox
                key={facility.id}
                facility={facility}
                trains={getTrainsInFacility(state, facility.id)}
                selectedTrainId={selectedTrainId}
                isCandidate={candidateNodeIds.has(facility.id)}
                onSelectTrain={setSelectedTrainId}
              />
            ))}
          </div>
        </div>

        <aside className="bc-panel">
          <section className="bc-panel__section">
            <h3>ステータス</h3>
            <dl className="bc-dl">
              <dt>ターン</dt>
              <dd>
                {state.turnState.turn} / {state.turnState.totalTurns}
              </dd>
              <dt>フェーズ</dt>
              <dd>{PHASE_LABEL[state.turnState.timer.phase]}</dd>
              <dt>チームスコア</dt>
              <dd>
                <strong>{state.score.teamTotal}</strong> 点（減点・仮の値で1件1点）
              </dd>
            </dl>
            <ul className="bc-penalties">
              {PENALTY_KINDS.map((kind) => (
                <li key={kind}>
                  {PENALTY_LABEL[kind]}：{companyScore.counts[kind]}
                </li>
              ))}
            </ul>
          </section>

          <section className="bc-panel__section bc-buttons">
            <button type="button" className="bc-primary" onClick={handleNext} disabled={finished}>
              次のターンへ進む
            </button>
            <button type="button" onClick={handlePrev} disabled={history.length === 0}>
              前のターンへ戻る
            </button>
            <button type="button" onClick={handleReset}>
              リセット
            </button>
          </section>

          {selectedTrain ? (
            <TrainPanel
              state={state}
              train={selectedTrain}
              onChangeMotion={(motion) =>
                updateTrain(selectedTrain.id, (t) => {
                  t.control.motion = motion;
                })
              }
              onSelectEdge={(edgeId) =>
                updateTrain(selectedTrain.id, (t) => {
                  t.control.selectedEdgeId = edgeId;
                })
              }
            />
          ) : (
            <section className="bc-panel__section">
              <h3>列車</h3>
              <p className="bc-note">盤面の列車をクリックすると、進行・停止と移動先を設定できます。</p>
              <ul className="bc-train-list">
                {Object.values(state.trains).map((t) => (
                  <li key={t.id}>
                    <button type="button" className="bc-link" onClick={() => setSelectedTrainId(t.id)}>
                      {t.id}
                    </button>
                    ：{placementLabel(board, t)}・{t.kind === "royal" || t.control.motion === "go" ? "進行" : "停止"}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="bc-panel__section">
            <h3>直前のターンの出来事</h3>
            {messages.length === 0 ? (
              <p className="bc-note">まだターンを進めていません。</p>
            ) : (
              <ul className="bc-log">
                {messages.map((m, i) => (
                  <li key={i}>{m}</li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
