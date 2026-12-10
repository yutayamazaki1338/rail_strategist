/**
 * 運行画面のブロック・拠点レイヤー（区画・駅の番線・境界と、車両基地などの拠点）。
 * BoardCanvas.tsx から切り出した。スタイルは BoardCanvas.css のクラスを使う。
 */

import type { BlockNode, Board, FacilityNode } from "../../shared/types/board";
import { getFacilityTrainCount, getNextExitTrainId, isExitReservable } from "../../shared/types/board";
import { getNodeDisplayName, getReservedExitEdge } from "../../shared/engine/resolveSampleTurn";
import type { NodeLayout } from "./boardLayout";

export function BlockShape({ block, node, occupied }: { block: BlockNode; node: NodeLayout; occupied: boolean }) {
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

export function FacilityShape({
  board,
  facility,
  node,
  blocked,
  disabled,
  onCycleExit,
}: {
  board: Board;
  facility: FacilityNode;
  node: NodeLayout;
  blocked: boolean;
  disabled: boolean;
  onCycleExit: () => void;
}) {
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
