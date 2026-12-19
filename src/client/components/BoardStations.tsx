/**
 * 運行画面の駅レイヤー（景観の上・線路の下：構内・ホーム・駅舎・駅名看板・待機スロット）。
 * BoardCanvas.tsx から切り出した。スタイルは BoardCanvas.css のクラスを使う。
 */

import { memo } from "react";
import type { Board } from "../../shared/types/board";
import type { PassengerColor, PassengerCounts } from "../../shared/types/passenger";
import { PASSENGER_COLORS, getTotalPassengers } from "../../shared/types/passenger";
import type { BoardLayout } from "./boardLayout";
import { LAYOUT } from "./boardLayout";
import { StationHouse } from "./BoardSceneryArt";
import type { ResolutionFx } from "./resolutionFx";
import { AFTER_SPAWN } from "./resolutionFx";

const SLOT_W = 20;
const SLOT_GAP = 5;

/** 駅舎の大きさ。構内の上端の直上に置く（待機スロットの下に収まる高さ）。 */
const HOUSE = { major: { w: 76, h: 42 }, intermediate: { w: 46, h: 34 } } as const;
/** ホーム：線路の下側に、ブロックより少し長く敷く（レールの中心はふさがない）。 */
const PLATFORM = { dy: 10, h: 10, over: 6 } as const;

/** 駅構造の表示名（看板のツールチップ用）。 */
const STRUCTURE_LABEL = { major: "主要駅", intermediate: "中間駅" } as const;

/**
 * 駅名看板の幅。駅名は全角で描くため、1文字を駅名のフォントサイズ（`.bc-sign__name` の 14px）の幅として見積もり、
 * 左右に余白を足す。字間（同クラスの `letter-spacing: 0.04em`＝1文字約0.6px）は余白でまかなう（13文字で約7px）。
 * 短い駅名でも最低幅を保つ。フォントサイズや字間を変えるときは、この見積もりも合わせて見直す。
 */
const SIGN_CHAR_W = 14;
function signWidth(name: string): number {
  return Math.max(118, name.length * SIGN_CHAR_W + 28);
}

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

export const BoardStations = memo(function BoardStations({ board, layout, fx }: { board: Board; layout: BoardLayout; fx: ResolutionFx | null }) {
  return (
    <g className="bc-layer-stations">
      {Object.values(board.stations).map((station) => {
        const s = layout.stations[station.id];
        if (!s) return null;
        // 個別の発生演出では、確定状態ではなく、ここまでに発生した分だけを表示する
        const waiting = fx?.waiting?.[station.id] ?? station.waiting;
        const total = getTotalPassengers(waiting);
        const focus = fx?.focus?.stationId === station.id ? fx.focus : null;
        // 個別演出の対象の駅（waiting にある駅）は、定員超過の1件を見せている間だけ強調する
        const overflow = fx?.waiting?.[station.id]
          ? focus?.kind === "penalty"
          : !!fx && AFTER_SPAWN.has(fx.step) && fx.overflow.has(station.id);
        const collected = !!fx && fx.step === "collect" && fx.collected.has(station.id);
        // 新しく入った客。個別演出では今発生した1人だけ、それ以外は回収後から増えた全員
        let before: PassengerCounts | null = null;
        if (focus?.color) before = { ...waiting, [focus.color]: waiting[focus.color] - 1 };
        else if (!fx?.waiting && fx && AFTER_SPAWN.has(fx.step)) before = fx.beforeSpawn[station.id] ?? null;
        const signW = signWidth(station.name);
        const house = HOUSE[station.structure];
        const cls = `${overflow ? " is-overflow" : ""}${collected ? " is-collected" : ""}`;
        return (
          <g key={station.id} className={`bc-station bc-station--${station.company} bc-station--${station.structure}${cls}`}>
            {/* 構内の地面 */}
            <rect x={s.x} y={s.y} width={s.w} height={s.h} rx={10} className="bc-station__yard" />
            {/* 看板から駅舎への支柱 */}
            <line x1={s.cx} y1={LAYOUT.slotsY + 16} x2={s.cx} y2={s.y - house.h} className="bc-station__post" />
            {/* 番線ごとのホーム（駅にある番線だけ） */}
            {station.blockIds.map((id) => {
              const n = layout.nodes[id];
              return (
                n && (
                  <rect
                    key={id}
                    x={n.cx - n.w / 2 - PLATFORM.over}
                    y={n.cy + PLATFORM.dy}
                    width={n.w + PLATFORM.over * 2}
                    height={PLATFORM.h}
                    rx={2}
                    className="bc-station__platform"
                  />
                )
              );
            })}
            <StationHouse
              major={station.structure === "major"}
              x={s.cx - house.w / 2}
              y={s.y - house.h}
              w={house.w}
              h={house.h}
            />
            {/* 駅名看板 */}
            <g className="bc-sign">
              <title>{`${station.name}（${station.company}社・${STRUCTURE_LABEL[station.structure]}・最大待機${station.capacity}人）`}</title>
              <rect x={s.cx - signW / 2} y={LAYOUT.signTop} width={signW} height={LAYOUT.signH} rx={6} className="bc-sign__board" />
              <rect x={s.cx - signW / 2} y={LAYOUT.signTop + LAYOUT.signH - 6} width={signW} height={6} className="bc-sign__band" />
              <text x={s.cx} y={LAYOUT.signTop + 20} textAnchor="middle" className="bc-sign__name">
                {station.name}
              </text>
            </g>
            {/* 待機スロット（定員分） */}
            <WaitingSlots cx={s.cx} y={LAYOUT.slotsY} waiting={waiting} before={before} capacity={station.capacity} />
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
});
