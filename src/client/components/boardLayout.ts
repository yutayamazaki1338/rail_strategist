/**
 * 盤面の描画レイアウト（論理座標 → ピクセル座標と形状）。
 *
 * ゲームロジックとは独立した描画専用の情報。移動の可否は有向エッジで判定し、ここでは参照しない。
 * ノードの position（仮の論理座標）を拡大して配置し、駅エリアは構内ブロックの範囲から求める。
 * 左端は表示対象のノードの最小 x に合わせる。担当会社別の公開盤面（B社など）で、非公開側の幅の空白を作らない（docs/15 4.2章）。
 * 駅名看板と待機スロットは、読みやすさのため盤面上部の帯にそろえて置く（08_operation_screen.md 1章）。
 * 盤面の最上部と最下部には景観専用の帯を取り、文字・線路・操作要素を置かない（docs/21 4.2章）。
 */

import type {
  BlockNode,
  Board,
  BoardEdge,
  CompanyId,
  FacilityKind,
  NodeId,
  StationId,
  TravelDirection,
} from "../../shared/types/board";
import { LINE_DIRECTIONS, isBlock } from "../../shared/types/board";

/** 景観専用の帯の高さ（px）。上下で同じ。 */
const SCENERY_H = 96;

/** レイアウトの基本寸法（px）。 */
export const LAYOUT = {
  colW: 150,
  rowH: 88,
  padX: 120,
  sceneryH: SCENERY_H,
  /** 1行目のブロックの中心 y。上部は景観の帯・駅名看板・待機スロット・駅舎。 */
  padTop: SCENERY_H + 168,
  /** 駅名看板の上端 y。 */
  signTop: SCENERY_H + 14,
  signH: 34,
  /** 待機スロット列の中心 y。 */
  slotsY: SCENERY_H + 72,
  /** ブロックの中心から区間・番線ラベルのベースラインまで。列車の絵と列車IDより下に置く。 */
  labelDy: 38,
  /** ブロックの中心から、そのブロックの表示が占める下端まで。 */
  blockBelow: 44,
  /** 最下端の表示と下の景観帯との間隔。 */
  bandGap: 8,
} as const;

/**
 * ノードの描画形状。
 * - platform: 駅構内ブロック（ホーム／待避線の停車位置）
 * - section:  駅間ブロック（閉塞区間のカプセル）
 * - border:   直通境界ブロック
 * - depot:    車両基地
 * - cargo:    積み込み基地
 * - garage:   終点車庫（路線の終端。駅構内の本線・待避線と横方向の線で結ぶ）
 */
export type NodeShape = "platform" | "section" | "border" | "depot" | "cargo" | "garage";

/** ノード1つの描画情報（中心座標と大きさ）。 */
export interface NodeLayout {
  id: NodeId;
  shape: NodeShape;
  cx: number;
  cy: number;
  w: number;
  h: number;
}

/** 駅エリア（ホームの背景）の描画情報。 */
export interface StationLayout {
  id: StationId;
  /** 駅の中心 x（看板・スロットもこの x にそろえる）。 */
  cx: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 矩形（左上の座標と大きさ）。 */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 横の範囲（左端 x と幅）。 */
export interface Span {
  x: number;
  w: number;
}

export interface BoardLayout {
  width: number;
  height: number;
  nodes: Record<NodeId, NodeLayout>;
  stations: Record<StationId, StationLayout>;
  /** 会社の領域（その会社のブロック・拠点が占める範囲。直通境界ブロックは含まない）。チュートリアル盤面は A社のみ。 */
  companies: Partial<Record<CompanyId, Span>>;
  /** 会社間の直通境界ブロックが占める範囲。境界がない盤面は null。 */
  border: Span | null;
  /** 装飾だけに使える上下の帯。 */
  scenery: { top: Rect; bottom: Rect };
}

export interface Pt {
  x: number;
  y: number;
}

const SIZE: Record<NodeShape, { w: number; h: number }> = {
  platform: { w: 104, h: 30 },
  section: { w: 86, h: 26 },
  border: { w: 86, h: 26 },
  depot: { w: 236, h: 76 },
  cargo: { w: 236, h: 76 },
  garage: { w: 100, h: 88 },
};

const BLOCK_SHAPE: Record<BlockNode["location"], NodeShape> = {
  station: "platform",
  section: "section",
  border: "border",
};

const FACILITY_SHAPE: Record<FacilityKind, NodeShape> = {
  depot: "depot",
  cargoBase: "cargo",
  terminalGarage: "garage",
};

/** 横の範囲 [left, right] を広げる。 */
function extend(range: { left: number; right: number } | undefined, left: number, right: number) {
  return range ? { left: Math.min(range.left, left), right: Math.max(range.right, right) } : { left, right };
}

function toSpan(range: { left: number; right: number }): Span {
  return { x: range.left, w: range.right - range.left };
}

/** 論理座標をピクセル座標へ変換する。originX は表示対象の最小 x（左端）。 */
function toPx(x: number, y: number, originX: number): { cx: number; cy: number } {
  return { cx: LAYOUT.padX + (x - originX) * LAYOUT.colW, cy: LAYOUT.padTop + y * LAYOUT.rowH };
}

/**
 * 盤面のレイアウトを計算する。論理座標は変えず、表示対象のノードの最小 x を左端として配置する。
 * 全盤面・チュートリアル盤面は最小 x が 0 なので、従来と同じ座標になる。
 */
export function computeBoardLayout(board: Board): BoardLayout {
  const nodes: Record<NodeId, NodeLayout> = {};
  const xs = Object.values(board.nodes).map((node) => node.position?.x ?? 0);
  const originX = xs.length > 0 ? Math.min(...xs) : 0;
  const maxX = xs.length > 0 ? Math.max(...xs) : 0;
  let bottom = 0;

  for (const node of Object.values(board.nodes)) {
    const p = node.position ?? { x: 0, y: 0 };
    const shape = isBlock(node) ? BLOCK_SHAPE[node.location] : FACILITY_SHAPE[node.facilityKind];
    const nl: NodeLayout = { id: node.id, shape, ...toPx(p.x, p.y, originX), ...SIZE[shape] };
    nodes[node.id] = nl;
    const below = isBlock(node) ? Math.max(nl.h / 2, LAYOUT.blockBelow) : nl.h / 2;
    bottom = Math.max(bottom, nl.cy + below);
  }

  const stations: Record<StationId, StationLayout> = {};
  for (const station of Object.values(board.stations)) {
    const blocks = station.blockIds.map((id) => nodes[id]).filter((n): n is NodeLayout => !!n);
    if (blocks.length === 0) continue;
    const cx = blocks[0]!.cx;
    const minY = Math.min(...blocks.map((b) => b.cy));
    const maxYb = Math.max(...blocks.map((b) => b.cy));
    const w = SIZE.platform.w + 24;
    const y = minY - 36;
    stations[station.id] = { id: station.id, cx, x: cx - w / 2, y, w, h: maxYb - minY + 84 };
  }

  // 会社の領域と直通境界の横の範囲（ノードの枠の左右端から求める）
  const companyRanges: Partial<Record<CompanyId, { left: number; right: number }>> = {};
  let borderRange: { left: number; right: number } | undefined;
  for (const node of Object.values(board.nodes)) {
    const nl = nodes[node.id]!;
    const left = nl.cx - nl.w / 2;
    const right = nl.cx + nl.w / 2;
    if (nl.shape === "border") borderRange = extend(borderRange, left, right);
    else companyRanges[node.company] = extend(companyRanges[node.company], left, right);
  }
  const companies: Partial<Record<CompanyId, Span>> = {};
  for (const [company, range] of Object.entries(companyRanges) as [CompanyId, { left: number; right: number }][]) {
    companies[company] = toSpan(range);
  }

  const width = LAYOUT.padX * 2 + (maxX - originX) * LAYOUT.colW;
  const bandTop = bottom + LAYOUT.bandGap;

  return {
    width,
    height: bandTop + LAYOUT.sceneryH,
    nodes,
    stations,
    companies,
    border: borderRange ? toSpan(borderRange) : null,
    scenery: {
      top: { x: 0, y: 0, w: width, h: LAYOUT.sceneryH },
      bottom: { x: 0, y: bandTop, w: width, h: LAYOUT.sceneryH },
    },
  };
}

// ---------------------------------------------------------------------------
// 線路の経路
// ---------------------------------------------------------------------------

/**
 * 2点を結ぶ線路の折れ線。配線図のように 45 度で折れる。
 * - 横に長い場合：水平 → 45 度 → 水平
 * - 縦に長い場合：45 度 → 垂直
 */
export function railPoints(a: Pt, b: Pt): Pt[] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.abs(dy) < 1 || Math.abs(dx) < 1) return [a, b];
  if (Math.abs(dx) > Math.abs(dy)) {
    const s = Math.sign(dx);
    const flat = (Math.abs(dx) - Math.abs(dy)) / 2;
    return [a, { x: a.x + s * flat, y: a.y }, { x: b.x - s * flat, y: b.y }, b];
  }
  return [a, { x: b.x, y: a.y + Math.sign(dy) * Math.abs(dx) }, b];
}

/**
 * ブロックと特殊拠点を結ぶ折れ線（ブロック → 拠点の向き）。
 * 拠点から遠い行のブロックは、間の行のブロックを横切らないよう 45 度で拠点の内側へずらしてから垂直に下ろす（仮の配置規則）。
 */
function facilityLinkPoints(block: NodeLayout, facility: NodeLayout): Pt[] {
  const dy = facility.cy - block.cy;
  const s = Math.sign(facility.cx - block.cx);
  const minX = facility.cx - facility.w / 2 + 18;
  const maxX = facility.cx + facility.w / 2 - 18;
  const far = Math.abs(dy) > LAYOUT.rowH * 2 + 1;
  const off = far && s !== 0 ? 64 * s : 0;
  const x = Math.min(Math.max(block.cx + off, minX), maxX);
  if (x === block.cx) return [{ x: block.cx, y: block.cy }, { x, y: facility.cy }];
  const run = Math.abs(x - block.cx);
  return [
    { x: block.cx, y: block.cy },
    { x, y: block.cy + Math.sign(dy) * run },
    { x, y: facility.cy },
  ];
}

/**
 * 引き返し線（待避線の外側から反対路線の待避線へ回り込む U ターン）の端点と制御点。
 * direction は張り出す向きで、接続元路線の進行方向（`LINE_DIRECTIONS`）の外側へ回り込む。
 */
function reversalCurve(
  a: NodeLayout,
  b: NodeLayout,
  direction: TravelDirection,
): { d: string; labelX: number; labelY: number } {
  const side = direction === "west" ? -1 : 1;
  const sx = a.cx + (side * a.w) / 2;
  const ex = b.cx + (side * b.w) / 2;
  const bulge = 58;
  return {
    d: `M ${sx} ${a.cy} C ${sx + side * bulge} ${a.cy}, ${ex + side * bulge} ${b.cy}, ${ex} ${b.cy}`,
    labelX: (side > 0 ? Math.max(sx, ex) : Math.min(sx, ex)) + side * 50,
    labelY: (a.cy + b.cy) / 2,
  };
}

function toD(points: Pt[]): string {
  return points.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");
}

/** 長方形の中心から方向 (ux, uy) に進んで枠を出るまでの距離。 */
function exitDistance(node: NodeLayout, ux: number, uy: number): number {
  const hx = Math.abs(ux) < 1e-6 ? Infinity : node.w / 2 / Math.abs(ux);
  const hy = Math.abs(uy) < 1e-6 ? Infinity : node.h / 2 / Math.abs(uy);
  return Math.min(hx, hy);
}

/** 折れ線の両端をノードの枠の外側まで縮める（矢印がブロックや列車に重ならないようにする）。 */
function trimPoints(points: Pt[], from: NodeLayout, to: NodeLayout, gap: number): Pt[] {
  const out = points.map((p) => ({ ...p }));
  const n = out.length;
  if (n < 2) return out;
  const trim = (i: number, j: number, node: NodeLayout) => {
    const p = out[i]!;
    const q = out[j]!;
    const len = Math.hypot(q.x - p.x, q.y - p.y);
    if (len < 1e-6) return;
    const ux = (q.x - p.x) / len;
    const uy = (q.y - p.y) / len;
    const t = Math.min(exitDistance(node, ux, uy) + gap, len * 0.9);
    out[i] = { x: p.x + ux * t, y: p.y + uy * t };
  };
  trim(0, 1, from);
  trim(n - 1, n - 2, to);
  return out;
}

/** エッジの描画パス。trim を指定すると両端をノードの枠の外まで縮める（進行先の矢印用）。 */
export function edgePath(
  edge: BoardEdge,
  layout: BoardLayout,
  trim?: number,
): { d: string; label?: { x: number; y: number } } | null {
  const a = layout.nodes[edge.from];
  const b = layout.nodes[edge.to];
  if (!a || !b) return null;

  if (edge.kind === "reversal") {
    const c = reversalCurve(a, b, LINE_DIRECTIONS[edge.fromLine]);
    return { d: c.d, label: { x: c.labelX, y: c.labelY } };
  }

  // 終点車庫は路線の終端にあり、駅構内の本線・待避線と同じ横向きの線（railPoints）で結ぶ。
  // 車両基地・積み込み基地は、駅間の下に置かれるため垂直寄りの線（facilityLinkPoints）で結ぶ。
  const garageLink = (edge.kind === "entry" ? b : edge.kind === "exit" ? a : null)?.shape === "garage";
  let points: Pt[];
  if (edge.kind === "entry" && !garageLink) points = facilityLinkPoints(a, b);
  else if (edge.kind === "exit" && !garageLink) points = facilityLinkPoints(b, a).reverse();
  else points = railPoints({ x: a.cx, y: a.cy }, { x: b.cx, y: b.cy });

  return { d: toD(trim === undefined ? points : trimPoints(points, a, b, trim)) };
}
