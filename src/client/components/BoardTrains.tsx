/**
 * 運行画面の列車レイヤー（機関車＋客車のシルエット、進行・停止アイコン、黄色客の数）。
 * BoardCanvas.tsx から切り出した。スタイルは BoardCanvas.css のクラスを使う。
 */

import type { Board } from "../../shared/types/board";
import type { Train } from "../../shared/types/train";
import { getTrainDirection, isPlayerControllable } from "../../shared/types/train";
import { describeOrder, getTrainCycle, getTrainOrder } from "./boardOrders";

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
