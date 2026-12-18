/**
 * 運行画面の列車レイヤー（蒸気機関車＋客車・貨車、進行・停止アイコン、黄色客の数）。
 * BoardCanvas.tsx から切り出した。スタイルは BoardCanvas.css のクラスを使う。
 */

import type { Board } from "../../shared/types/board";
import type { Train } from "../../shared/types/train";
import { getTrainDirection, isPlayerControllable } from "../../shared/types/train";
import { describeOrder, getTrainCycle, getTrainOrder } from "./boardOrders";

/** 客車・貨車・王宮の客車（後ろの車両）。x は -42〜-4。 */
function TrailingCar({ kind }: { kind: Train["kind"] }) {
  if (kind === "freight") {
    return (
      <>
        <rect x={-42} y={-2} width={38} height={9} rx={1} className="bc-train__car" />
        <path d="M -39 -2 V -9 H -26 V -2 Z M -23 -2 V -7 L -16 -11 L -9 -7 V -2 Z" className="bc-train__cargo" />
      </>
    );
  }
  return (
    <>
      {/* 王宮の客車は丸屋根と金の飾り */}
      {kind === "royal" ? (
        <path d="M -42 -7 Q -23 -17 -4 -7 Z" className="bc-train__trim" />
      ) : (
        <rect x={-43} y={-11} width={40} height={3} rx={1.5} className="bc-train__roof" />
      )}
      <rect x={-42} y={-8} width={38} height={15} rx={2} className="bc-train__car" />
      {[-38, -27, -16].map((wx) => (
        <rect key={wx} x={wx} y={-5} width={8} height={6} rx={kind === "royal" ? 3 : 1} className="bc-train__window" />
      ))}
      <rect x={-42} y={3} width={38} height={2} className="bc-train__stripe" />
    </>
  );
}

/** 蒸気機関車と後ろの車両（進行方向が右）。区間の幅（86）からはみ出さない長さにする。 */
function TrainSilhouette({ kind }: { kind: Train["kind"] }) {
  return (
    <g className="bc-train__art">
      <TrailingCar kind={kind} />
      <rect x={-5} y={2} width={7} height={2.5} className="bc-train__coupler" />
      {/* 煙突と蒸気ドーム */}
      <path d="M 30 -5 V -12 L 28 -15 H 37 L 35 -12 V -5 Z" className="bc-train__chimney" />
      <path d="M 19 -5 Q 19 -11 23 -11 Q 27 -11 27 -5 Z" className="bc-train__dome" />
      {/* ボイラーと煙室 */}
      <rect x={14} y={-6} width={25} height={11} rx={4} className="bc-train__loco" />
      <rect x={34} y={-6} width={5} height={11} className="bc-train__smokebox" />
      {/* 運転台と屋根 */}
      <rect x={1} y={-11} width={14} height={16} className="bc-train__loco" />
      <rect x={-1} y={-13} width={18} height={3} rx={1} className="bc-train__roof" />
      <rect x={4} y={-8} width={8} height={6} rx={1} className="bc-train__window" />
      {/* 台枠と排障器 */}
      <rect x={1} y={4} width={38} height={3} className="bc-train__stripe" />
      <path d="M 39 2 L 43 9 H 37 Z" className="bc-train__coupler" />
      {[-36, -12].map((wx) => (
        <circle key={wx} cx={wx} cy={9} r={3.5} className="bc-train__wheel" />
      ))}
      {[8, 19].map((wx) => (
        <circle key={wx} cx={wx} cy={8} r={5} className="bc-train__wheel" />
      ))}
      <circle cx={32} cy={9} r={3.5} className="bc-train__wheel" />
    </g>
  );
}

export function TrainToken({
  board,
  train,
  x,
  y,
  blocked,
  disabled,
  onCycle,
  onHover,
}: {
  board: Board;
  train: Train;
  x: number;
  y: number;
  blocked: boolean;
  disabled: boolean;
  onCycle: () => void;
  onHover: (hovered: boolean) => void;
}) {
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
