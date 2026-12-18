/**
 * 駅別景観の定義（boardSceneryProfiles.json）の型・検証・参照（docs/21 4.1章）。
 * 描画専用のデータで、盤面・ゲーム状態・通信には影響しない。
 * 定義に不備があっても運行画面は止めず、不備のある項目を捨てて汎用の景観へ戻す。
 */

import type { StationId } from "../../shared/types/board";
import source from "./boardSceneryProfiles.json?raw";

export const SCENERY_PART_KINDS = [
  "house",
  "brickHouse",
  "oldHouse",
  "shop",
  "commercial",
  "warehouse",
  "farmhouse",
  "tree",
  "forest",
  "hill",
  "field",
  "meadow",
  "road",
  "crossroad",
  "water",
  "coastline",
  "pier",
  "river",
  "stoneBridge",
] as const;
export type SceneryPartKind = (typeof SCENERY_PART_KINDS)[number];

export const SCENERY_THEMES = [
  "coast",
  "countryside",
  "river-town",
  "suburb",
  "farm",
  "commercial",
  "hill",
  "vale",
  "crossroads",
  "city",
] as const;
export type SceneryTheme = (typeof SCENERY_THEMES)[number];

export const SCENERY_PALETTES = ["sea", "meadow", "brick", "earth", "town", "stone"] as const;
export type SceneryPalette = (typeof SCENERY_PALETTES)[number];

/** 1駅の1種類あたりの部品数の上限。 */
export const MAX_SCENERY_COUNT = 12;

/** 固有の目印。x・y は駅に割り当てた帯の中の正規化された位置（0〜1）。 */
export interface SceneryLandmark {
  type: SceneryPartKind;
  band: "top" | "bottom";
  x: number;
  y: number;
}

export interface SceneryProfile {
  theme: SceneryTheme;
  /** 配置を決める非負の整数。 */
  seed: number;
  palette: SceneryPalette;
  /** 部品の種類ごとの上限数。 */
  counts: Partial<Record<SceneryPartKind, number>>;
  landmarks: SceneryLandmark[];
}

/** 景観を解決するための文脈。練習盤面の別名は、この指定と駅IDがすべて一致するときだけ使う。 */
export interface SceneryContext {
  stageId: string;
  boardId: string;
}

export interface SceneryAlias extends SceneryContext {
  stationId: StationId;
  profileId: StationId;
}

export interface SceneryDefinition {
  stations: Record<StationId, SceneryProfile>;
  practiceAliases: SceneryAlias[];
}

export const GENERIC_SCENERY_PROFILE: SceneryProfile = {
  theme: "countryside",
  seed: 1,
  palette: "meadow",
  counts: { tree: 3 },
  landmarks: [],
};

type Obj = Record<string, unknown>;

function isObj(value: unknown): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOneOf<T extends string>(list: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (list as readonly string[]).includes(value);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isUnit(value: unknown): value is number {
  return typeof value === "number" && value >= 0 && value <= 1;
}

/** 1駅分を検証する。不備があれば理由を返す。 */
function readProfile(raw: unknown): SceneryProfile | string {
  if (!isObj(raw)) return "オブジェクトではありません";
  const { theme, seed, palette, counts, landmarks } = raw;
  if (!isOneOf(SCENERY_THEMES, theme)) return "theme が不正です";
  if (!isCount(seed)) return "seed が非負の整数ではありません";
  if (!isOneOf(SCENERY_PALETTES, palette)) return "palette が不正です";
  if (!isObj(counts)) return "counts が不正です";
  const validCounts: SceneryProfile["counts"] = {};
  for (const [kind, n] of Object.entries(counts)) {
    if (!isOneOf(SCENERY_PART_KINDS, kind)) return `部品の種別が不正です：${kind}`;
    if (!isCount(n) || n > MAX_SCENERY_COUNT) return `部品の数量が不正です：${kind}`;
    validCounts[kind] = n;
  }
  if (!Array.isArray(landmarks) || landmarks.length > MAX_SCENERY_COUNT) return "landmarks が不正です";
  const validLandmarks: SceneryLandmark[] = [];
  for (const l of landmarks as unknown[]) {
    if (!isObj(l)) return "landmark がオブジェクトではありません";
    const { type, band, x, y } = l;
    if (!isOneOf(SCENERY_PART_KINDS, type)) return "landmark の種別が不正です";
    if (band !== "top" && band !== "bottom") return "landmark の band が不正です";
    if (!isUnit(x) || !isUnit(y)) return "landmark の位置が範囲外です";
    validLandmarks.push({ type, band, x, y });
  }
  return { theme, seed, palette, counts: validCounts, landmarks: validLandmarks };
}

/** 定義全体を検証する。使える項目だけの定義と、不備の一覧を返す。 */
export function validateSceneryDefinition(raw: unknown): { definition: SceneryDefinition; errors: string[] } {
  const definition: SceneryDefinition = { stations: {}, practiceAliases: [] };
  const errors: string[] = [];
  if (!isObj(raw) || raw.version !== 1) {
    errors.push("version が 1 の定義ではありません");
    return { definition, errors };
  }
  if (isObj(raw.stations)) {
    for (const [id, value] of Object.entries(raw.stations)) {
      const profile = readProfile(value);
      if (typeof profile === "string") errors.push(`駅 ${id}：${profile}`);
      else definition.stations[id] = profile;
    }
  } else {
    errors.push("stations がオブジェクトではありません");
  }

  if (!Array.isArray(raw.practiceAliases)) {
    errors.push("practiceAliases が配列ではありません");
    return { definition, errors };
  }
  const aliases = new Map<string, SceneryAlias[]>();
  for (const a of raw.practiceAliases as unknown[]) {
    const fields = isObj(a) ? [a.stageId, a.boardId, a.stationId, a.profileId] : [];
    if (fields.length !== 4 || !fields.every((f): f is string => typeof f === "string" && f !== "")) {
      errors.push("別名の形式が不正です");
      continue;
    }
    const [stageId, boardId, stationId, profileId] = fields as [string, string, string, string];
    if (!Object.hasOwn(definition.stations, profileId)) {
      errors.push(`別名の参照先がありません：${profileId}`);
      continue;
    }
    const key = JSON.stringify([stageId, boardId, stationId]);
    aliases.set(key, [...(aliases.get(key) ?? []), { stageId, boardId, stationId, profileId }]);
  }
  for (const [key, list] of aliases) {
    // 同じキーが複数あると対応を決められないため、どれも使わない
    if (list.length > 1) errors.push(`別名が重複しています：${key}`);
    else definition.practiceAliases.push(list[0]!);
  }
  return { definition, errors };
}

/** JSON 文字列を読み込む。構文の誤りは空の定義にする。 */
export function parseSceneryDefinition(text: string): { definition: SceneryDefinition; errors: string[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch (e) {
    return { definition: { stations: {}, practiceAliases: [] }, errors: [`JSON を読み込めません：${String(e)}`] };
  }
  return validateSceneryDefinition(raw);
}

export const SCENERY_DEFINITION = parseSceneryDefinition(source);

/**
 * 駅の景観プロフィールを返す。文脈つきの別名、正規の駅IDの順に探し、どちらもなければ汎用。
 * 駅名による推測はしない。
 */
export function resolveSceneryProfile(
  stationId: StationId,
  context?: SceneryContext,
  definition: SceneryDefinition = SCENERY_DEFINITION.definition,
): SceneryProfile {
  const alias = context
    ? definition.practiceAliases.find(
        (a) => a.stageId === context.stageId && a.boardId === context.boardId && a.stationId === stationId,
      )
    : undefined;
  const id = alias?.profileId ?? stationId;
  return Object.hasOwn(definition.stations, id) ? definition.stations[id]! : GENERIC_SCENERY_PROFILE;
}
