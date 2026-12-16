import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_PRESET_PATH, loadPreset } from "./loadPreset";

let dir = "";

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "preset-"));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

function writeTemp(name: string, content: string): string {
  const path = join(dir, name);
  writeFileSync(path, content);
  return path;
}

describe("loadPreset", () => {
  it("既定では config/presets/normal.json を読み込んで検証済みの設定を返す", () => {
    const preset = loadPreset();
    expect(DEFAULT_PRESET_PATH.replaceAll("\\", "/")).toMatch(/config\/presets\/normal\.json$/);
    expect(preset.id).toBe("normal");
    expect(preset.initialSetup.trains).toHaveLength(36);
    expect(preset.initialSetup.vehicleStock).toEqual({ royal: 2, freight: 4 });
  });

  it("特殊列車の発車日程（貨物：第5・第15ターン、王宮：第10ターン）を読み込む", () => {
    const preset = loadPreset();
    const turns = (schedule: { timing: { type: string; turn?: number } }[]) => schedule.map((s) => s.timing.turn);
    expect(turns(preset.freightSchedule)).toEqual([5, 15]);
    expect(turns(preset.royalSchedule)).toEqual([10, 10]);
  });

  it("不正な発車日程は、理由を示して読み込みを拒否する", () => {
    const json = JSON.parse(readFileSync(DEFAULT_PRESET_PATH, "utf8"));
    json.freightSchedule[0].timing.turn = 1;
    json.royalSchedule[0].destinationId = "A-CARGO";
    const path = writeTemp("bad-schedule.json", JSON.stringify(json));
    expect(() => loadPreset(path)).toThrow("freightSchedule[0].timing.turn");
    expect(() => loadPreset(path)).toThrow("royalSchedule[0].destinationId");
  });

  it("呼び出しごとに独立した設定を返す", () => {
    const first = loadPreset();
    first.penaltyValues.blockedAhead = 9;
    expect(loadPreset().penaltyValues.blockedAhead).toBe(1);
  });

  it("読み込んだあとにファイルを書き換えても、保持した設定は変わらない", () => {
    const json = JSON.parse(readFileSync(DEFAULT_PRESET_PATH, "utf8"));
    const path = writeTemp("edited.json", JSON.stringify(json));
    const loaded = loadPreset(path);
    json.penaltyValues.blockedAhead = 5;
    writeFileSync(path, JSON.stringify(json));
    expect(loaded.penaltyValues.blockedAhead).toBe(1);
    expect(loadPreset(path).penaltyValues.blockedAhead).toBe(5);
  });

  it("ファイルが存在しなければ、パスを示して例外を投げる", () => {
    const path = join(dir, "missing.json");
    expect(() => loadPreset(path)).toThrow("プリセットファイルを読み込めません");
    expect(() => loadPreset(path)).toThrow(path);
  });

  it("JSON が不正なら例外を投げる", () => {
    expect(() => loadPreset(writeTemp("broken.json", "{ not json"))).toThrow("JSON が不正です");
  });

  it("検証に失敗する設定は、理由を示して例外を投げる（フォールバックしない）", () => {
    const json = JSON.parse(readFileSync(DEFAULT_PRESET_PATH, "utf8"));
    json.penaltyValues.blockedAhead = -1;
    json.initialSetup.trains[1].id = json.initialSetup.trains[0].id;
    const path = writeTemp("invalid.json", JSON.stringify(json));
    expect(() => loadPreset(path)).toThrow("検証に失敗しました");
    expect(() => loadPreset(path)).toThrow("penaltyValues.blockedAhead");
    expect(() => loadPreset(path)).toThrow("重複しています");
  });
});
