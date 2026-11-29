/**
 * 盤面の描画レイアウト（論理座標 → ピクセル座標と形状）。
 *
 * ゲームロジックとは独立した描画専用の情報。移動の可否は有向エッジで判定し、ここでは参照しない。
 * ノードの position（仮の論理座標）を拡大して配置し、駅エリアは構内ブロックの範囲から求める。
 */

import type { Board, NodeId, StationId } from "../../shared/types/board";
import { isBlock } from "../../shared/types/board";

/** レイアウトの基本寸法（px）。 */
export const LAYOUT = {
  colW: 150,
  rowH: 66,
  padX: 96,
  padTop: 108,
  padBottom: 36,
} as const;

/**
 * ノードの描画形状。
 * - platform: 駅構内ブロック（ホーム／待避線の停車位置）
 * - section:  駅間ブロック（閉塞区間のカプセル）
 * - border:   直通境界ブロック
 * - facility: 特殊拠点（車両基地など）
 */
export type NodeShape = "platform" | "section" | "border" | "facility";

/** ノード1つの描画情報（中心座標と大きさ）。 */
export interface NodeLayout {
  id: NodeId;
  shape: NodeShape;
  cx: number;
  cy: number;
  w: number;
  h: number;
}

/** 駅エリア（背景の角丸枠）の描画情報。 */
export interface StationLayout {
  id: StationId;
  x: number;
  y: number;
  w: number;
  h: number;
  /** 駅名・定員ドットを描く見出しの基準 y。 */
  headerY: number;
}

export interface BoardLayout {
  width: number;
  height: number;
  nodes: Record<NodeId, NodeLayout>;
  stations: Record<StationId, StationLayout>;
}

const SIZE: Record<NodeShape, { w: number; h: number }> = {
  platform: { w: 100, h: 30 },
  section: { w: 86, h: 26 },
  border: { w: 86, h: 26 },
  facility: { w: 190, h: 58 },
};

function toPx(x: number, y: number): { cx: number; cy: number } {
  return { cx: LAYOUT.padX + x * LAYOUT.colW, cy: LAYOUT.padTop + y * LAYOUT.rowH };
}

/** 盤面のレイアウトを計算する。 */
export function computeBoardLayout(board: Board): BoardLayout {
  const nodes: Record<NodeId, NodeLayout> = {};
  let maxX = 0;
  let maxY = 0;

  for (const node of Object.values(board.nodes)) {
    const p = node.position ?? { x: 0, y: 0 };
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
    const shape: NodeShape = isBlock(node)
      ? node.location === "station"
        ? "platform"
        : node.location === "section"
          ? "section"
          : "border"
      : "facility";
    nodes[node.id] = { id: node.id, shape, ...toPx(p.x, p.y), ...SIZE[shape] };
  }

  const stations: Record<StationId, StationLayout> = {};
  for (const station of Object.values(board.stations)) {
    const blocks = station.blockIds.map((id) => nodes[id]).filter((n): n is NodeLayout => !!n);
    if (blocks.length === 0) continue;
    const cx = blocks[0]!.cx;
    const minY = Math.min(...blocks.map((b) => b.cy));
    const maxYb = Math.max(...blocks.map((b) => b.cy));
    const w = SIZE.platform.w + 28;
    const y = minY - 26;
    stations[station.id] = { id: station.id, x: cx - w / 2, y, w, h: maxYb - minY + 52, headerY: y - 8 };
  }

  return {
    width: LAYOUT.padX * 2 + maxX * LAYOUT.colW,
    height: LAYOUT.padTop + maxY * LAYOUT.rowH + SIZE.facility.h / 2 + LAYOUT.padBottom,
    nodes,
    stations,
  };
}

/**
 * 2点を結ぶ線路のパス。配線図のように 45 度で折れる。
 * - 横に長い場合：水平 → 45 度 → 水平
 * - 縦に長い場合（車両基地への分岐など）：45 度 → 垂直
 */
export function railPath(a: { x: number; y: number }, b: { x: number; y: number }): string {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.abs(dy) < 1 || Math.abs(dx) < 1) return `M ${a.x} ${a.y} L ${b.x} ${b.y}`;
  if (Math.abs(dx) > Math.abs(dy)) {
    const s = Math.sign(dx);
    const flat = (Math.abs(dx) - Math.abs(dy)) / 2;
    return `M ${a.x} ${a.y} L ${a.x + s * flat} ${a.y} L ${b.x - s * flat} ${b.y} L ${b.x} ${b.y}`;
  }
  return `M ${a.x} ${a.y} L ${b.x} ${a.y + Math.sign(dy) * Math.abs(dx)} L ${b.x} ${b.y}`;
}
