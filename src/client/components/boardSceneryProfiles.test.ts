import { describe, expect, it } from "vitest";
import { createFullBoard } from "../../shared/board/fullBoard";
import type { SceneryPartKind } from "./boardSceneryProfiles";
import {
  GENERIC_SCENERY_PROFILE,
  MAX_SCENERY_COUNT,
  SCENERY_DEFINITION,
  parseSceneryDefinition,
  resolveSceneryProfile,
  validateSceneryDefinition,
} from "./boardSceneryProfiles";

const { definition, errors } = SCENERY_DEFINITION;
const PRACTICE = { stageId: "stage-01", boardId: "practice-mxsih5gk" };

/** 駅ごとのテーマと、要件書の表にある代表要素。 */
const EXPECTED: Record<string, [string, SceneryPartKind[]]> = {
  "A-ST-FLINT": ["coast", ["water", "coastline", "house", "pier"]],
  "A-ST-ASH": ["countryside", ["meadow", "house", "road", "tree"]],
  "A-ST-FENTON": ["river-town", ["river", "stoneBridge", "oldHouse"]],
  "A-ST-WISTER": ["suburb", ["brickHouse", "road"]],
  "A-ST-BEXLEY": ["farm", ["field", "farmhouse", "forest", "river"]],
  "B-ST-LARK": ["commercial", ["shop", "warehouse", "road"]],
  "B-ST-GREY": ["hill", ["hill", "forest", "road"]],
  "B-ST-ELMS": ["vale", ["field", "meadow", "farmhouse"]],
  "B-ST-THOMAS": ["crossroads", ["crossroad", "house"]],
  "B-ST-RAVEN": ["city", ["commercial", "shop", "road"]],
};

const PROFILE = { theme: "farm", seed: 1, palette: "earth", counts: { tree: 1 }, landmarks: [] };
const ALIAS = { ...PRACTICE, stationId: "s", profileId: "P" };

describe("景観定義", () => {
  it("全盤面の10駅を過不足なく定義し、不備がない", () => {
    expect(errors).toEqual([]);
    const ids = Object.keys(createFullBoard().stations).sort();
    expect(ids).toHaveLength(10);
    expect(Object.keys(definition.stations).sort()).toEqual(ids);
  });

  it.each(Object.entries(EXPECTED))("%s はテーマと代表要素を持つ", (id, [theme, parts]) => {
    const profile = definition.stations[id]!;
    expect(profile.theme).toBe(theme);
    const kinds = new Set([...Object.keys(profile.counts), ...profile.landmarks.map((l) => l.type)]);
    for (const part of parts) expect(kinds, part).toContain(part);
    for (const n of Object.values(profile.counts)) expect(n).toBeLessThanOrEqual(MAX_SCENERY_COUNT);
  });
});

describe("景観の解決", () => {
  const ash = definition.stations["A-ST-ASH"];

  it("正規の駅IDは文脈がなくても解決する", () => {
    expect(resolveSceneryProfile("A-ST-ASH")).toBe(ash);
    expect(resolveSceneryProfile("A-ST-ASH", PRACTICE)).toBe(ash);
  });

  it("練習盤面の別名は、ステージ・盤面・駅がすべて一致するときだけ使う", () => {
    expect(resolveSceneryProfile("central-station", PRACTICE)).toBe(ash);
    for (const context of [
      undefined,
      { ...PRACTICE, stageId: "stage-02" },
      { ...PRACTICE, boardId: "practice-other" },
    ]) {
      expect(resolveSceneryProfile("central-station", context)).toBe(GENERIC_SCENERY_PROFILE);
    }
  });

  it("ステージ2の練習盤面の別名を解決し、ステージと盤面の組が違えば汎用にする", () => {
    const stage2 = { stageId: "stage-02", boardId: "practice-mxt56rv8" };
    expect(resolveSceneryProfile("central-station", stage2)).toBe(ash);
    for (const context of [
      { ...stage2, stageId: "stage-01" },
      { ...stage2, boardId: PRACTICE.boardId },
    ]) {
      expect(resolveSceneryProfile("central-station", context)).toBe(GENERIC_SCENERY_PROFILE);
    }
  });

  it("未知のIDは汎用の景観にする", () => {
    for (const id of ["X-ST-NONE", "toString", "アッシュベリー・コモン"]) {
      expect(resolveSceneryProfile(id), id).toBe(GENERIC_SCENERY_PROFILE);
    }
  });
});

describe("不正な定義の扱い", () => {
  const check = (profile: unknown) =>
    validateSceneryDefinition({ version: 1, stations: { P: profile }, practiceAliases: [] });

  it.each([
    ["オブジェクトでない", 3],
    ["未知のテーマ", { ...PROFILE, theme: "space" }],
    ["未知のパレット", { ...PROFILE, palette: "neon" }],
    ["負のシード", { ...PROFILE, seed: -1 }],
    ["未知の部品", { ...PROFILE, counts: { castle: 1 } }],
    ["負の数量", { ...PROFILE, counts: { tree: -1 } }],
    ["上限を超える数量", { ...PROFILE, counts: { tree: MAX_SCENERY_COUNT + 1 } }],
    ["有限でない数量", { ...PROFILE, counts: { tree: Infinity } }],
    ["範囲外の目印", { ...PROFILE, landmarks: [{ type: "tree", band: "top", x: 1.5, y: 0 }] }],
    ["未知の帯", { ...PROFILE, landmarks: [{ type: "tree", band: "middle", x: 0, y: 0 }] }],
  ])("%s の駅は捨てて汎用に戻す", (_name, profile) => {
    const result = check(profile);
    expect(result.errors).toHaveLength(1);
    expect(resolveSceneryProfile("P", undefined, result.definition)).toBe(GENERIC_SCENERY_PROFILE);
  });

  it("JSONの構文誤りと不正なversionは空の定義にする", () => {
    for (const text of ["{", "null", '{"version":2,"stations":{},"practiceAliases":[]}']) {
      const result = parseSceneryDefinition(text);
      expect(result.errors.length, text).toBeGreaterThan(0);
      expect(result.definition.stations, text).toEqual({});
    }
  });

  it("参照先のない別名と重複した別名は使わない", () => {
    for (const aliases of [[{ ...ALIAS, profileId: "Q" }], [ALIAS, ALIAS], [{ stageId: "stage-01" }]]) {
      const result = validateSceneryDefinition({ version: 1, stations: { P: PROFILE }, practiceAliases: aliases });
      expect(result.errors).toHaveLength(1);
      expect(result.definition.practiceAliases).toEqual([]);
      expect(resolveSceneryProfile("s", PRACTICE, result.definition)).toBe(GENERIC_SCENERY_PROFILE);
    }
  });
});
