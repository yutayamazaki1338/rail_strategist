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
const EDGE_VERB = { advance: "進む", reversal: "引き返す", entry: "入庫", exit: "出庫" } as const;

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

/** 解決演出で強調する対象。 */
interface ResolutionFx {
  step: ResolutionStep | "done";
  collected: Set<StationId>;
  blockedTrains: Set<TrainId>;
  blockedFacilities: Set<NodeId>;
  overflow: Set<StationId>;
  /** 発生ステップ前（回収後）の待機乗客。新しく入った客を見分けるために使う。 */
  beforeSpawn: Record<StationId, PassengerCounts>;
}

const AFTER_PENALTY: ReadonlySet<ResolutionFx["step"]> = new Set(["penalty", "spawn", "done"]);
const AFTER_SPAWN: ReadonlySet<ResolutionFx["step"]> = new Set(["spawn", "done"]);

// ---------------------------------------------------------------------------
// 指示の切り替え（08 2章・3章）
// ---------------------------------------------------------------------------

type TrainOrder = EdgeId | "stop";

/** 列車クリックで巡回する指示の並び：進行先1 → 停止 → 進行先2 → …（進行先1は既定の移動先）。 */
function getTrainCycle(board: Board, train: Train): TrainOrder[] {
  const options = getMoveOptions(board, train);
  const def = getDefaultEdge(board, train);
  const ordered = def ? [def, ...options.filter((e) => e.id !== def.id)] : options;
  const [first, ...rest] = ordered;
  if (!first) return ["stop"];
  return [first.id, "stop", ...rest.map((e) => e.id)];
}

function getTrainOrder(board: Board, train: Train): TrainOrder {
  if (train.control.motion === "stop") return "stop";
  return getIntendedEdge(board, train)?.id ?? "stop";
}

function describeOrder(board: Board, order: TrainOrder): string {
  if (order === "stop") return "停止";
  const edge = board.edges[order];
  return edge ? `${EDGE_VERB[edge.kind]}（${getNodeDisplayName(board, edge.to)}）` : "—";
}

/** 出庫ボタンで巡回する予約の並び：予約なし → 出庫先1 → 出庫先2 → 予約なし。 */
function getExitCycle(board: Board, facility: FacilityNode): (EdgeId | null)[] {
  return [null, ...getExitOptions(board, facility).map((e) => e.id)];
}

// ---------------------------------------------------------------------------
// 警告：停止中の列車が進路をふさいでいる（08 2章）
// ---------------------------------------------------------------------------

interface RouteWarning {
  edgeId: EdgeId;
  text: string;
}

function willStay(board: Board, train: Train): boolean {
  if (train.placement.where !== "block") return false;
  return getIntendedEdge(board, train) === null;
}

function computeWarnings(state: GameState): RouteWarning[] {
  const { board } = state;
  const warnings: RouteWarning[] = [];
  const blocker = (to: NodeId, self: TrainId | null): Train | null => {
    const target = board.nodes[to];
    if (!target || !isBlock(target)) return null;
    const other = getTrainOnBlock(state, target.id);
    return other && other.id !== self && willStay(board, other) ? other : null;
  };
  for (const train of Object.values(state.trains)) {
    const edge = getIntendedEdge(board, train);
    if (!edge) continue;
    const other = blocker(edge.to, train.id);
    if (other) warnings.push({ edgeId: edge.id, text: `${train.id} の進路を、停止中の ${other.id} がふさいでいます。` });
  }
  for (const node of Object.values(board.nodes)) {
    if (!isFacility(node) || !isExitReservable(node)) continue;
    const edge = getReservedExitEdge(board, node);
    if (!edge || !getNextExitTrainId(node)) continue;
    const other = blocker(edge.to, null);
    if (other) warnings.push({ edgeId: edge.id, text: `${node.name}の出庫先を、停止中の ${other.id} がふさいでいます。` });
  }
  return warnings;
}

// ---------------------------------------------------------------------------
// Layer 1：駅（ホーム・駅名看板・待機スロット）
// ---------------------------------------------------------------------------

const SLOT_W = 20;
const SLOT_GAP = 5;

function Passenger({ x, y, color, isNew }: { x: number; y: number; color: PassengerColor | null; isNew: boolean }) {
  if (!color) {
    return <rect x={x - SLOT_W / 2} y={y - 13} width={SLOT_W} height={26} rx={5} className="bc-slot bc-slot--empty" />;
  }
  return (
    <g transform={`translate(${x}, ${y})`}>
      {/* 位置は外側の g、出現アニメーション（scale）は内側の g に分ける */}
      <g className={`bc-slot bc-slot--${color}${isNew ? " is-new" : ""}`}>
        <rect x={-SLOT_W / 2} y={-13} width={SLOT_W} height={26} rx={5} className="bc-slot__bg" />
        <circle cy={-5} r={4} className="bc-slot__person" />
        <path d="M -6.5 10 C -6.5 2, 6.5 2, 6.5 10 Z" className="bc-slot__person" />
      </g>
    </g>
  );
}

function WaitingSlots({
  cx,
  y,
  waiting,
  before,
  capacity,
}: {
  cx: number;
  y: number;
  waiting: PassengerCounts;
  before: PassengerCounts | null;
  capacity: number;
}) {
  const slots: { color: PassengerColor; isNew: boolean }[] = [];
  for (const color of PASSENGER_COLORS) {
    for (let i = 0; i < waiting[color]; i++) slots.push({ color, isNew: !!before && i >= before[color] });
  }
  const total = capacity * SLOT_W + (capacity - 1) * SLOT_GAP;
  const left = cx - total / 2 + SLOT_W / 2;
  return (
    <g>
      {Array.from({ length: capacity }, (_, i) => {
        const slot = slots[i];
        return (
          <Passenger
            key={i}
            x={left + i * (SLOT_W + SLOT_GAP)}
            y={y}
            color={slot?.color ?? null}
            isNew={slot?.isNew ?? false}
          />
        );
      })}
    </g>
  );
}

function Stations({ state, layout, fx }: { state: GameState; layout: BoardLayout; fx: ResolutionFx | null }) {
  const { board } = state;
  return (
    <g className="bc-layer-stations">
      {Object.values(board.stations).map((station) => {
        const s = layout.stations[station.id];
        if (!s) return null;
        const total = getTotalPassengers(station.waiting);
        const overflow = !!fx && AFTER_SPAWN.has(fx.step) && fx.overflow.has(station.id);
        const collected = !!fx && fx.step === "collect" && fx.collected.has(station.id);
        const before = fx && AFTER_SPAWN.has(fx.step) ? fx.beforeSpawn[station.id] ?? null : null;
        const signW = Math.max(118, station.name.length * 14 + 28);
        const cls = `${overflow ? " is-overflow" : ""}${collected ? " is-collected" : ""}`;
        return (
          <g key={station.id} className={`bc-station bc-station--${station.company}${cls}`}>
            {/* 看板からホームへの支柱 */}
            <line x1={s.cx} y1={LAYOUT.slotsY + 16} x2={s.cx} y2={s.y} className="bc-station__post" />
            {/* ホーム */}
            <rect x={s.x} y={s.y} width={s.w} height={s.h} rx={10} className="bc-station__platform" />
            {/* 駅名看板 */}
            <g className="bc-sign">
              <rect x={s.cx - signW / 2} y={LAYOUT.signTop} width={signW} height={LAYOUT.signH} rx={6} className="bc-sign__board" />
              <rect x={s.cx - signW / 2} y={LAYOUT.signTop + LAYOUT.signH - 6} width={signW} height={6} className="bc-sign__band" />
              <text x={s.cx} y={LAYOUT.signTop + 20} textAnchor="middle" className="bc-sign__name">
                {station.name}
              </text>
            </g>
            {/* 待機スロット（定員分） */}
            <WaitingSlots cx={s.cx} y={LAYOUT.slotsY} waiting={station.waiting} before={before} capacity={station.capacity} />
            <text
              x={s.cx + (station.capacity * (SLOT_W + SLOT_GAP)) / 2 + 6}
              y={LAYOUT.slotsY + 4}
              className={`bc-station__count${total >= station.capacity ? " is-full" : ""}`}
            >
              {total}/{station.capacity}
            </text>
          </g>
        );
      })}
    </g>
  );
}

// ---------------------------------------------------------------------------
// Layer 2：線路
// ---------------------------------------------------------------------------

function Rails({ board, layout }: { board: Board; layout: BoardLayout }) {
  return (
    <g className="bc-layer-rails">
      {Object.values(board.edges).map((edge) => {
        const p = edgePath(edge, layout);
        if (!p) return null;
        const kind =
          edge.kind === "advance"
            ? `bc-rail--${edge.line}`
            : edge.kind === "reversal"
              ? `bc-rail--reversal bc-rail--${edge.toLine}`
              : "bc-rail--depot";
        return (
          <g key={edge.id} className={`bc-rail ${kind}`}>
            <path d={p.d} className="bc-rail__bed" />
            <path d={p.d} className="bc-rail__line" />
            {p.label && (
              <text x={p.label.x} y={p.label.y + 4} textAnchor="middle" className="bc-rail__label">
                ↺
              </text>
            )}
          </g>
        );
      })}
    </g>
  );
}

// ---------------------------------------------------------------------------
// Layer 3：ブロック・拠点
// ---------------------------------------------------------------------------

function BlockShape({ block, node, occupied }: { block: BlockNode; node: NodeLayout; occupied: boolean }) {
  const x = node.cx - node.w / 2;
  const y = node.cy - node.h / 2;
  if (block.location === "station") {
    return (
      <g className={`bc-block bc-block--station bc-block--${block.line}`}>
        <rect x={x} y={y} width={node.w} height={node.h} rx={5} className="bc-block__body" />
        {/* 列車がいるときは、列車のアイコンと重ならないよう番線名を隠す（ツールチップで確認できる） */}
        {!occupied && (
          <text x={x + 3} y={y - 4} className="bc-block__label">
            {block.line === "green" ? "緑" : "青"}・{block.track === "main" ? "本線" : "待避線"}
          </text>
        )}
        <title>
          {block.line === "green" ? "緑線" : "青線"}
          {block.track === "main" ? "本線" : "待避線"}
        </title>
      </g>
    );
  }
  const label = block.location === "section" ? `${block.line === "green" ? "G" : "B"}${block.index}` : "境界";
  return (
    <g className={`bc-block bc-block--${block.location} bc-block--${block.line}`}>
      <rect x={x} y={y} width={node.w} height={node.h} rx={node.h / 2} className="bc-block__body" />
      <text x={x + 10} y={node.cy + 4} className="bc-block__label bc-block__label--inside">
        {label}
      </text>
    </g>
  );
}

function FacilityShape({
  state,
  facility,
  node,
  blocked,
  disabled,
  onCycleExit,
}: {
  state: GameState;
  facility: FacilityNode;
  node: NodeLayout;
  blocked: boolean;
  disabled: boolean;
  onCycleExit: () => void;
}) {
  const { board } = state;
  const x = node.cx - node.w / 2;
  const y = node.cy - node.h / 2;
  const count = getFacilityTrainCount(facility);
  const countLabel =
    facility.facilityKind === "terminalGarage"
      ? `${count} / ${facility.capacity} 編成`
      : facility.facilityKind === "cargoBase"
        ? `貨物待機 ${count}`
        : `格納 ${count} 編成`;
  const nextId = getNextExitTrainId(facility);
  const reservable = isExitReservable(facility);
  const reserved = getReservedExitEdge(board, facility);
  const canPress = reservable && !disabled && (count > 0 || reserved !== null);
  const btnY = y + node.h - 30;

  return (
    <g className={`bc-facility bc-facility--${facility.facilityKind}${blocked ? " is-blocked" : ""}`}>
      <rect x={x} y={y} width={node.w} height={node.h} rx={10} className="bc-facility__body" />
      <path d={`M ${x + 12} ${y + 20} l 8 -8 l 8 8 v 8 h -16 z`} className="bc-facility__icon" />
      <text x={x + 34} y={y + 23} className="bc-facility__name">
        {facility.name}
      </text>
      <text x={x + node.w - 12} y={y + 23} textAnchor="end" className="bc-facility__count">
        {countLabel}
      </text>
      {reservable ? (
        <g
          className={`bc-exit-btn${reserved ? " is-reserved" : ""}${canPress ? "" : " is-disabled"}`}
          onClick={(e) => {
            e.stopPropagation();
            if (canPress) onCycleExit();
          }}
          role="button"
          aria-label={`${facility.name}の出庫予約を切り替える`}
        >
          <title>クリックで切り替え：予約なし → 出庫先1 → 出庫先2 → 予約なし（先に入庫した編成から出庫）</title>
          <rect x={x + 10} y={btnY} width={node.w - 20} height={22} rx={11} className="bc-exit-btn__body" />
          <text x={node.cx} y={btnY + 15} textAnchor="middle" className="bc-exit-btn__text">
            {reserved
              ? `出庫 ▸ ${getNodeDisplayName(board, reserved.to)}${nextId ? `（${nextId}）` : ""}`
              : count > 0
                ? `出庫：予約なし（次は ${nextId}）`
                : "出庫：格納編成なし"}
          </text>
        </g>
      ) : (
        <text x={node.cx} y={btnY + 15} textAnchor="middle" className="bc-facility__note">
          出庫はシステムが自動で行います
        </text>
      )}
    </g>
  );
}

// ---------------------------------------------------------------------------
// Layer 4：進行先の矢印
// ---------------------------------------------------------------------------

function RouteArrows({
  state,
  layout,
  warnEdges,
  ghostEdges,
}: {
  state: GameState;
  layout: BoardLayout;
  warnEdges: Set<EdgeId>;
  ghostEdges: EdgeId[];
}) {
  const { board } = state;
  const arrows: { id: EdgeId; cls: string; marker: string }[] = [];
  for (const train of Object.values(state.trains)) {
    const edge = getIntendedEdge(board, train);
    if (!edge) continue;
    const warn = warnEdges.has(edge.id);
    const royal = train.kind === "royal";
    arrows.push({
      id: edge.id,
      cls: warn ? "is-warn" : royal ? "is-royal" : "",
      marker: warn ? "bc-head-warn" : royal ? "bc-head-royal" : "bc-head",
    });
  }
  for (const node of Object.values(board.nodes)) {
    if (!isFacility(node)) continue;
    const edge = getReservedExitEdge(board, node);
    if (!edge) continue;
    const warn = warnEdges.has(edge.id);
    arrows.push({ id: edge.id, cls: `is-exit${warn ? " is-warn" : ""}`, marker: warn ? "bc-head-warn" : "bc-head" });
  }
  return (
    <g className="bc-layer-arrows">
      {ghostEdges.map((id) => {
        const edge = board.edges[id];
        const p = edge ? edgePath(edge, layout, 5) : null;
        return p ? <path key={`ghost-${id}`} d={p.d} className="bc-arrow is-ghost" markerEnd="url(#bc-head-ghost)" /> : null;
      })}
      {arrows.map((a) => {
        const edge = board.edges[a.id];
        const p = edge ? edgePath(edge, layout, 5) : null;
        return p ? <path key={a.id} d={p.d} className={`bc-arrow ${a.cls}`} markerEnd={`url(#${a.marker})`} /> : null;
      })}
    </g>
  );
}

// ---------------------------------------------------------------------------
// Layer 5：列車（機関車＋客車のシルエット）
// ---------------------------------------------------------------------------

function TrainSilhouette({ kind }: { kind: Train["kind"] }) {
  return (
    <g className="bc-train__art">
      {/* 後ろの車両 */}
      {kind === "freight" ? (
        <>
          <rect x={-44} y={-3} width={40} height={11} rx={2} className="bc-train__car" />
          <rect x={-41} y={-9} width={15} height={7} rx={1} className="bc-train__cargo" />
          <rect x={-23} y={-9} width={15} height={7} rx={1} className="bc-train__cargo" />
        </>
      ) : (
        <>
          <rect x={-44} y={-9} width={40} height={17} rx={4} className="bc-train__car" />
          <rect x={-40} y={-5} width={8} height={5} rx={1} className="bc-train__window" />
          <rect x={-28} y={-5} width={8} height={5} rx={1} className="bc-train__window" />
          <rect x={-16} y={-5} width={8} height={5} rx={1} className="bc-train__window" />
          <rect x={-44} y={3} width={40} height={2.5} className="bc-train__stripe" />
        </>
      )}
      <rect x={-5} y={1} width={6} height={2.5} className="bc-train__coupler" />
      {/* 機関車（進行方向が右） */}
      <path d="M 0 -9 H 28 Q 32 -9 34 -6 L 43 3 Q 45 8 40 8 H 0 Z" className="bc-train__loco" />
      <rect x={4} y={-5} width={13} height={5} rx={1} className="bc-train__window" />
      <path d="M 27 -6 H 31 L 36 -1 H 27 Z" className="bc-train__window" />
      <rect x={0} y={3} width={42} height={2.5} className="bc-train__stripe" />
      {[-36, -12, 8, 32].map((wx) => (
        <circle key={wx} cx={wx} cy={9.5} r={3} className="bc-train__wheel" />
      ))}
    </g>
  );
}

function TrainToken({
  state,
  train,
  x,
  y,
  blocked,
  disabled,
  onCycle,
  onHover,
}: {
  state: GameState;
  train: Train;
  x: number;
  y: number;
  blocked: boolean;
  disabled: boolean;
  onCycle: () => void;
  onHover: (hovered: boolean) => void;
}) {
  const { board } = state;
  const dir = getTrainDirection(board, train);
  const controllable = isPlayerControllable(train);
  const order = getTrainOrder(board, train);
  const going = train.kind === "royal" || order !== "stop";
  const yellow = train.kind === "local" ? train.yellowPassengers : 0;
  const owner = train.owner === "special" ? "special" : train.owner;
  const cycle = controllable ? getTrainCycle(board, train) : [];
  const title = controllable
    ? `${train.id}：${describeOrder(board, order)}\nクリックで切り替え：${cycle.map((o) => describeOrder(board, o)).join(" → ")}`
    : `${train.id}：王宮列車（システムが自動で運行）`;

  return (
    <g
      className={`bc-train bc-train--${train.kind} bc-train--owner-${owner}${controllable && !disabled ? " is-clickable" : ""}${blocked ? " is-blocked" : ""}`}
      style={{ transform: `translate(${x}px, ${y}px)` }}
      onClick={(e) => {
        e.stopPropagation();
        if (controllable && !disabled) onCycle();
      }}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
    >
      <title>{title}</title>
      <rect x={-48} y={-34} width={96} height={58} className="bc-train__hit" />
      <g transform={dir === "west" ? "scale(-1, 1)" : undefined}>
        <TrainSilhouette kind={train.kind} />
      </g>
      {/* 進行・停止アイコン（常時表示） */}
      <g transform="translate(0, -24)" className={`bc-order ${going ? "bc-order--go" : "bc-order--stop"}`}>
        {going ? (
          <>
            <circle r={9} className="bc-order__bg" />
            <path d={dir === "west" ? "M 3.5 -5 L -4.5 0 L 3.5 5 Z" : "M -3.5 -5 L 4.5 0 L -3.5 5 Z"} className="bc-order__icon" />
          </>
        ) : (
          <>
            <path d="M -3.7 -9 H 3.7 L 9 -3.7 V 3.7 L 3.7 9 H -3.7 L -9 3.7 V -3.7 Z" className="bc-order__bg" />
            <rect x={-4.5} y={-1.6} width={9} height={3.2} className="bc-order__icon" />
          </>
        )}
      </g>
      {yellow > 0 && (
        <g transform={`translate(${dir === "west" ? 24 : -24}, -16)`} className="bc-train__yellow">
          <circle r={8} />
          <text y={3.5} textAnchor="middle">
            {yellow}
          </text>
        </g>
      )}
      <text y={23} textAnchor="middle" className="bc-train__id">
        {train.kind === "royal" ? "♛ " : ""}
        {train.id}
      </text>
    </g>
  );
}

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
  const [hoveredTrainId, setHoveredTrainId] = useState<TrainId | null>(null);
  /** 操作確定に失敗したときのメッセージ。 */
  const [commitError, setCommitError] = useState<string | null>(null);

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

              <Stations state={display} layout={layout} fx={fx} />
              <Rails board={board} layout={layout} />
              <g className="bc-layer-blocks">
                {Object.values(board.nodes).map((node) => {
                  const nl = layout.nodes[node.id];
                  if (!nl) return null;
                  if (isFacility(node)) {
                    return (
                      <FacilityShape
                        key={node.id}
                        state={display}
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
                      state={display}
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
      </div>
    </div>
  );
}
