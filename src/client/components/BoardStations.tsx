/**
 * 運行画面の駅レイヤー（描画の重ね順の最下層：ホーム・駅名看板・待機スロット）。
 * BoardCanvas.tsx から切り出した。スタイルは BoardCanvas.css のクラスを使う。
 */

import type { GameState } from "../../shared/types/game";
import type { PassengerColor, PassengerCounts } from "../../shared/types/passenger";
import { PASSENGER_COLORS, getTotalPassengers } from "../../shared/types/passenger";
import type { BoardLayout } from "./boardLayout";
import { LAYOUT } from "./boardLayout";
import type { ResolutionFx } from "./resolutionFx";
import { AFTER_SPAWN } from "./resolutionFx";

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

export function BoardStations({ state, layout, fx }: { state: GameState; layout: BoardLayout; fx: ResolutionFx | null }) {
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
