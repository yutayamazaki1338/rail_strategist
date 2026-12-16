/**
 * 運行画面のブロック・拠点レイヤー（区画・駅の番線・境界と、車両基地などの拠点）。
 * BoardCanvas.tsx から切り出した。スタイルは BoardCanvas.css のクラスを使う。
 */

import type { BlockNode, Board, FacilityNode, LineColor, NodeId } from "../../shared/types/board";
import { getFacilityTrainCount, isBlock, isExitReservable } from "../../shared/types/board";
import { getNodeDisplayName, getReservedExitEdges } from "../../shared/engine/resolveSampleTurn";
import type { NodeLayout } from "./boardLayout";
import { getExitLines } from "./boardOrders";

/**
 * ブロック。hidden は協力プレイ（サーバー同期）で、直通境界の管轄を区別するときだけ渡す。
 * true は相手管轄（列車・占有は非公開で、空きの保証ではない）、false は自社管轄。省略すると従来の表示。
 */
export function BlockShape({
  block,
  node,
  occupied,
  hidden,
}: {
  block: BlockNode;
  node: NodeLayout;
  occupied: boolean;
  hidden?: boolean;
}) {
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
  const label =
    block.location === "section" ? `${block.line === "green" ? "G" : "B"}${block.index}` : hidden ? "相手管轄" : "境界";
  const jurisdiction = hidden === undefined ? "" : hidden ? "（相手管轄・列車と占有状況は非公開）" : "（自社管轄）";
  return (
    <g className={`bc-block bc-block--${block.location} bc-block--${block.line}${hidden ? " is-hidden" : ""}`}>
      <rect x={x} y={y} width={node.w} height={node.h} rx={node.h / 2} className="bc-block__body" />
      <text x={x + 10} y={node.cy + 4} className="bc-block__label bc-block__label--inside">
        {label}
      </text>
      {/* 直通境界は、列車を送り出す側と受け取る側の会社を示す（04 6.3章） */}
      {block.location === "border" && (
        <title>{`会社間境界 ${block.line === "green" ? "緑線" : "青線"} ${block.fromCompany}社 → ${block.toCompany}社${jurisdiction}`}</title>
      )}
    </g>
  );
}

const CYCLE_HINT = "クリックで切り替え：予約なし → 出庫先 → 予約なし（この方向へ、先に入庫した編成から出庫）";

const LINE_LABEL: Readonly<Record<LineColor, string>> = { green: "緑", blue: "青" };

/** 出庫先の短い名前（幅の狭い終点車庫のボタン用）。駅構内ブロックは「緑／青＋本線／待避」。 */
function shortTargetName(board: Board, nodeId: NodeId): string {
  const node = board.nodes[nodeId];
  if (node && isBlock(node) && node.location === "station") {
    return `${node.line === "green" ? "緑" : "青"}${node.track === "main" ? "本線" : "待避"}`;
  }
  return getNodeDisplayName(board, nodeId);
}

/**
 * 特殊拠点。形状（`node.shape`）で配置を分ける。
 * - depot：名前（左）と件数（右）を1行に並べる。
 * - cargo：名前の行と件数の行に分ける。名前に会社名がなければ前に付ける。
 * - garage：幅が狭いため、名前・件数・出庫ボタンを中央そろえで縦に積む。
 */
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
  /** 方向（緑線・青線）ごとの出庫予約を切り替える。 */
  onCycleExit: (line: LineColor) => void;
}) {
  const x = node.cx - node.w / 2;
  const y = node.cy - node.h / 2;
  const compact = node.shape === "garage";
  // 名前と件数の位置（x と文字そろえ）。形状ごとにここで決める
  const left = x + 34;
  const text: {
    nameX: number;
    nameAnchor: "middle" | undefined;
    countX: number;
    countY: number;
    countAnchor: "middle" | "end" | undefined;
  } =
    node.shape === "garage"
      ? { nameX: node.cx, nameAnchor: "middle", countX: node.cx, countY: y + 43, countAnchor: "middle" }
      : node.shape === "cargo"
        ? { nameX: left, nameAnchor: undefined, countX: left, countY: y + 43, countAnchor: undefined }
        : { nameX: left, nameAnchor: undefined, countX: x + node.w - 12, countY: y + 23, countAnchor: "end" };
  const count = getFacilityTrainCount(facility);
  const countLabel =
    facility.facilityKind === "terminalGarage"
      ? `${count} / ${facility.capacity} 編成`
      : facility.facilityKind === "cargoBase"
        ? `貨物待機 ${count}`
        : `格納 ${count} 編成`;
  // 積み込み基地の名前には会社名がないため、前に付ける（車両基地・終点車庫は名前に会社名が入っている）
  const companyLabel = `${facility.company}社`;
  const name =
    facility.facilityKind === "cargoBase" && !facility.name.startsWith(companyLabel)
      ? `${companyLabel} ${facility.name}`
      : facility.name;
  const reservable = isExitReservable(facility);
  const exitLines = reservable ? getExitLines(board, facility) : [];
  const reservedEdges = getReservedExitEdges(board, facility);
  const btnY = y + node.h - 30;
  // 出庫ボタンは出庫できる方向ごとに1つ（車両基地は緑線・青線の2つ、終点車庫は1つ）を横に並べる
  const gap = 6;
  const btnW = (node.w - 20 - gap * (exitLines.length - 1)) / Math.max(exitLines.length, 1);
  const exitButtons = exitLines.map((line, i) => {
    const reserved = reservedEdges.find((e) => e.line === line) ?? null;
    const lineName = `${LINE_LABEL[line]}線`;
    const fullLabel = reserved
      ? `${lineName}の出庫 ▸ ${getNodeDisplayName(board, reserved.to)}`
      : count > 0
        ? `${lineName}の出庫：予約なし`
        : `${lineName}の出庫：格納編成なし`;
    const text = compact
      ? reserved
        ? `出庫▸${shortTargetName(board, reserved.to)}`
        : count > 0
          ? "予約なし"
          : "編成なし"
      : reserved
        ? `${LINE_LABEL[line]}▸${shortTargetName(board, reserved.to)}`
        : count > 0
          ? `${LINE_LABEL[line]}：予約なし`
          : `${LINE_LABEL[line]}：—`;
    return { line, reserved, lineName, fullLabel, text, bx: x + 10 + i * (btnW + gap), canPress: !disabled && (count > 0 || reserved !== null) };
  });
  const variant = facility.facilityKind === "cargoBase" ? ` bc-facility--${facility.variant}` : "";

  return (
    <g
      className={`bc-facility bc-facility--${facility.facilityKind} bc-facility--company-${facility.company}${variant}${blocked ? " is-blocked" : ""}`}
    >
      <rect x={x} y={y} width={node.w} height={node.h} rx={10} className="bc-facility__body" />
      {!compact && <path d={`M ${x + 12} ${y + 20} l 8 -8 l 8 8 v 8 h -16 z`} className="bc-facility__icon" />}
      <text x={text.nameX} y={y + 23} textAnchor={text.nameAnchor} className="bc-facility__name">
        {name}
      </text>
      <text x={text.countX} y={text.countY} textAnchor={text.countAnchor} className="bc-facility__count">
        {countLabel}
      </text>
      {reservable ? (
        exitButtons.map((b) => (
          <g
            key={b.line}
            className={`bc-exit-btn bc-exit-btn--${b.line}${b.reserved ? " is-reserved" : ""}${b.canPress ? "" : " is-disabled"}`}
            onClick={(e) => {
              e.stopPropagation();
              if (b.canPress) onCycleExit(b.line);
            }}
            role="button"
            aria-label={`${name}の${b.lineName}の出庫予約を切り替える`}
          >
            <title>{`${CYCLE_HINT}（${b.fullLabel}）`}</title>
            <rect x={b.bx} y={btnY} width={btnW} height={22} rx={11} className="bc-exit-btn__body" />
            <text x={b.bx + btnW / 2} y={btnY + 15} textAnchor="middle" className="bc-exit-btn__text">
              {b.text}
            </text>
          </g>
        ))
      ) : (
        <text x={node.cx} y={btnY + 15} textAnchor="middle" className="bc-facility__note">
          出庫はシステムが自動で行います
        </text>
      )}
    </g>
  );
}
