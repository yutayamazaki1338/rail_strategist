/**
 * 駅別景観の配置計算（docs/21 3章・4.1章）。
 *
 * 表示中の駅と装飾帯、景観の文脈だけを入力とする純粋な計算で、乗客・列車・ターン数・グローバル乱数は参照しない。
 * X方向は隣り合う駅の中心の中点で区切り、各部品は自分の駅の区間の装飾帯に収まる矩形として返す。
 */

import type { Board, StationId } from "../../shared/types/board";
import type { BoardLayout, Rect } from "./boardLayout";
import type { SceneryContext, SceneryPalette, SceneryPartKind, SceneryProfile } from "./boardSceneryProfiles";
import { resolveSceneryProfile } from "./boardSceneryProfiles";

export interface SceneryPart extends Rect {
  id: string;
  stationId: StationId;
  kind: SceneryPartKind;
  palette: SceneryPalette;
}

/** 帯・区間の端と部品との間の余白。 */
const INSET = 4;
/** これより狭い区間には何も置かない。 */
const MIN_AREA_W = 24;
/** 1部品あたりに試す位置の数（これを超えたら置かない）。 */
const ATTEMPTS = 8;
/** 部品どうしの間隔。 */
const GAP = 3;
/** 帯1つで部品1つに必要な横幅の目安（区間の幅に応じた数量の上限）。 */
const WIDTH_PER_PART = 40;

/** 部品の大きさ。w が Infinity の部品は区間の幅いっぱい、h が Infinity の部品は帯の高さいっぱい。 */
export const SCENERY_PART_SIZE: Record<SceneryPartKind, { w: number; h: number }> = {
  house: { w: 28, h: 24 },
  brickHouse: { w: 22, h: 25 },
  oldHouse: { w: 30, h: 25 },
  shop: { w: 28, h: 25 },
  commercial: { w: 22, h: 30 },
  warehouse: { w: 42, h: 25 },
  farmhouse: { w: 40, h: 26 },
  tree: { w: 17, h: 24 },
  forest: { w: 40, h: 28 },
  hill: { w: 150, h: 46 },
  field: { w: 150, h: 46 },
  meadow: { w: 170, h: 48 },
  road: { w: Infinity, h: 14 },
  crossroad: { w: 140, h: Infinity },
  water: { w: Infinity, h: 46 },
  coastline: { w: Infinity, h: 14 },
  pier: { w: 72, h: 38 },
  river: { w: 56, h: Infinity },
  stoneBridge: { w: 96, h: 34 },
};

/** 描く順（小さいほど下）：地面の面 → 地形 → 道路 → 建物・橋 → 樹木。 */
const DRAW_ORDER: Record<SceneryPartKind, number> = {
  water: 0,
  river: 0,
  meadow: 0,
  field: 0,
  coastline: 1,
  hill: 1,
  road: 2,
  crossroad: 2,
  pier: 3,
  stoneBridge: 3,
  house: 4,
  brickHouse: 4,
  oldHouse: 4,
  shop: 4,
  commercial: 4,
  warehouse: 4,
  farmhouse: 4,
  tree: 5,
  forest: 5,
};

/** この上には建物・樹木を置かない目印。 */
const BLOCKING: ReadonlySet<SceneryPartKind> = new Set([
  "water",
  "coastline",
  "pier",
  "river",
  "stoneBridge",
  "road",
  "crossroad",
]);

/** シード・名前・番号から決まる 0 以上 1 未満の値。 */
function random(seed: number, key: string): number {
  let h = 2166136261 ^ seed;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function intersects(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w + GAP && b.x < a.x + a.w + GAP && a.y < b.y + b.h + GAP && b.y < a.y + a.h + GAP;
}

function placeStation(
  stationId: StationId,
  profile: SceneryProfile,
  areas: Record<"top" | "bottom", Rect>,
): SceneryPart[] {
  const parts: SceneryPart[] = [];
  const blockers: Rect[] = [];
  const add = (kind: SceneryPartKind, key: string | number, rect: Rect) =>
    parts.push({ id: `${stationId}:${kind}:${key}`, stationId, kind, palette: profile.palette, ...rect });

  // 固有の目印：指定の位置を中心に、区間の帯に収まる大きさで置く
  profile.landmarks.forEach((landmark, i) => {
    const area = areas[landmark.band];
    const size = SCENERY_PART_SIZE[landmark.type];
    const w = Math.floor(Math.min(size.w, area.w));
    const h = Math.floor(Math.min(size.h, area.h));
    const x = Math.round(clamp(area.x + landmark.x * area.w - w / 2, area.x, area.x + area.w - w));
    // 低い帯では横向きの道路が中ほどにあると建物が入らないため、線路側の端に寄せる
    const bandY = landmark.type !== "road" ? landmark.y : landmark.band === "top" ? 1 : 0;
    const y = Math.round(clamp(area.y + bandY * area.h - h / 2, area.y, area.y + area.h - h));
    add(landmark.type, `mark${i}`, { x, y, w, h });
    if (BLOCKING.has(landmark.type)) blockers.push({ x, y, w, h });
  });

  // 数を指定した部品：狭い区間でも各種類が1つは現れるよう、種類を順に1つずつ置く
  const limit = Math.floor(areas.top.w / WIDTH_PER_PART) + Math.floor(areas.bottom.w / WIDTH_PER_PART);
  const queue = Object.entries(profile.counts) as [SceneryPartKind, number][];
  const rounds = Math.max(0, ...queue.map(([, n]) => n));
  let placed = 0;
  for (let n = 0; n < rounds; n++) {
    for (const [kind, count] of queue) {
      if (n >= count || placed >= limit) continue;
      const size = SCENERY_PART_SIZE[kind];
      for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
        const key = `${kind}:${n}:${attempt}`;
        const area = areas[random(profile.seed, `${key}:band`) < 0.5 ? "top" : "bottom"];
        if (size.w > area.w || size.h > area.h) continue;
        const rect = {
          x: Math.floor(area.x + random(profile.seed, `${key}:x`) * (area.w - size.w)),
          y: Math.floor(area.y + random(profile.seed, `${key}:y`) * (area.h - size.h)),
          w: size.w,
          h: size.h,
        };
        if (blockers.some((b) => intersects(rect, b))) continue;
        add(kind, n, rect);
        blockers.push(rect);
        placed++;
        break;
      }
    }
  }
  return parts;
}

/** 表示中の駅の景観を配置する。駅がない盤面は空（地面だけを描く）。 */
export function computeSceneryLayout(board: Board, layout: BoardLayout, context?: SceneryContext): SceneryPart[] {
  const stations = Object.values(board.stations)
    .flatMap((station) => {
      const s = layout.stations[station.id];
      return s ? [{ id: station.id, cx: s.cx }] : [];
    })
    .sort((a, b) => a.cx - b.cx || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const parts = stations.flatMap((station, i) => {
    const prev = stations[i - 1];
    const next = stations[i + 1];
    const left = prev ? clamp((prev.cx + station.cx) / 2, 0, layout.width) : 0;
    const right = next ? clamp((station.cx + next.cx) / 2, 0, layout.width) : layout.width;
    const x = Math.ceil(left + INSET);
    const w = Math.floor(right - INSET) - x;
    if (!(w >= MIN_AREA_W)) return [];
    const area = (band: Rect): Rect => ({ x, y: band.y + INSET, w, h: band.h - INSET * 2 });
    return placeStation(station.id, resolveSceneryProfile(station.id, context), {
      top: area(layout.scenery.top),
      bottom: area(layout.scenery.bottom),
    });
  });

  // 同じ順位の部品は配置した順を保つ
  return parts.sort((a, b) => DRAW_ORDER[a.kind] - DRAW_ORDER[b.kind]);
}
