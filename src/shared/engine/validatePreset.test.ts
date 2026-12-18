import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createFullBoard } from "../board/fullBoard";
import { VEHICLE_TOTALS, getTotalVehicles } from "../types/game";
import { validatePreset } from "./validatePreset";

type Json = Record<string, any>;

const loadNormal = (): Json =>
  JSON.parse(readFileSync(new URL("../../../config/presets/normal.json", import.meta.url), "utf8"));
const board = createFullBoard();

/** 正常なプリセットを書き換えて検証し、エラーの一覧を返す（正常なら空）。 */
function errorsOf(mutate: (preset: Json) => void): string[] {
  const preset = loadNormal();
  mutate(preset);
  const result = validatePreset(preset, board);
  return result.ok ? [] : result.errors;
}

/** 先頭の編成（A-L01）を駅構内の本線に進行状態で置く（初期配置は全編成が基地なので、ブロック配置の検証用に使う）。 */
const placeOnBlock = (p: Json, index = 0, blockId = "A-FLI-G-MAIN"): void => {
  p.initialSetup.trains[index].placement = { where: "block", blockId };
  p.initialSetup.trains[index].control.motion = "go";
};

const hasError = (errors: string[], fragment: string): boolean => errors.some((e) => e.includes(fragment));

describe("validatePreset: 正常系", () => {
  it("config/presets/normal.json を受理する", () => {
    const result = validatePreset(loadNormal(), board);
    expect(result.ok).toBe(true);
  });

  it("車両総数42・初期配置36・未登場6になっている", () => {
    const result = validatePreset(loadNormal(), board);
    if (!result.ok) throw new Error(result.errors.join("\n"));
    const { trains, vehicleStock } = result.preset.initialSetup;
    const stock = vehicleStock!.royal + vehicleStock!.freight;
    expect(trains).toHaveLength(36);
    expect(stock).toBe(6);
    expect(trains.length + stock).toBe(getTotalVehicles());
    for (const company of ["A", "B"] as const) {
      const own = trains.filter((t) => t.owner === company);
      expect(own.filter((t) => t.placement.where === "block")).toHaveLength(0);
      expect(own.filter((t) => t.placement.where === "facility" && t.placement.facilityId === `${company}-DEPOT`)).toHaveLength(15);
      expect(own.filter((t) => t.placement.where === "facility" && t.placement.facilityId === `${company}-GARAGE`)).toHaveLength(3);
      expect(own).toHaveLength(VEHICLE_TOTALS.local[company]);
    }
  });

  it("入力を変更せず、結果は入力と独立している", () => {
    const raw = loadNormal();
    const before = JSON.stringify(raw);
    const result = validatePreset(raw, board);
    expect(JSON.stringify(raw)).toBe(before);
    if (!result.ok) throw new Error("正常なはずのプリセットが拒否されました");
    result.preset.initialSetup.trains[0]!.control.motion = "go";
    expect(raw.initialSetup.trains[0].control.motion).toBe("stop");
  });

  it("減点値・ドロー枚数・待機乗客を設定で変えられる", () => {
    const raw = loadNormal();
    raw.penaltyValues.blockedAhead = 3;
    raw.deck.normalDrawsPerTurn = 1;
    raw.initialSetup.stationPassengers = { "A-ST-FLINT": { green: 1, blue: 0, yellow: 1 } };
    const result = validatePreset(raw, board);
    if (!result.ok) throw new Error(result.errors.join("\n"));
    expect(result.preset.penaltyValues.blockedAhead).toBe(3);
    expect(result.preset.deck.normalDrawsPerTurn).toBe(1);
    expect(result.preset.initialSetup.stationPassengers?.["A-ST-FLINT"]).toEqual({ green: 1, blue: 0, yellow: 1 });
  });
});

describe("validatePreset: 構造の異常", () => {
  it("オブジェクト以外を拒否する", () => {
    for (const raw of [null, undefined, 1, "x", []]) {
      expect(validatePreset(raw, board).ok).toBe(false);
    }
  });

  it("難易度IDと表示名の不正を拒否する", () => {
    expect(hasError(errorsOf((p) => (p.id = "extreme")), "id")).toBe(true);
    expect(hasError(errorsOf((p) => (p.name = "")), "name")).toBe(true);
  });

  it("減点値の欠落・負数・小数を拒否する", () => {
    expect(hasError(errorsOf((p) => delete p.penaltyValues.overCapacity), "penaltyValues.overCapacity")).toBe(true);
    expect(hasError(errorsOf((p) => (p.penaltyValues.blockedAhead = -1)), "penaltyValues.blockedAhead")).toBe(true);
    expect(hasError(errorsOf((p) => (p.penaltyValues.blockedAhead = 0.5)), "penaltyValues.blockedAhead")).toBe(true);
  });

  it("通常ドロー枚数の不正を拒否する", () => {
    expect(hasError(errorsOf((p) => (p.deck.normalDrawsPerTurn = -2)), "normalDrawsPerTurn")).toBe(true);
  });

  it("未対応の設定（操作時間の変更・周期的な特殊列車の出現）を明示的に拒否する", () => {
    expect(hasError(errorsOf((p) => (p.operationTimeLimitSec = 30)), "operationTimeLimitSec")).toBe(true);
    expect(hasError(errorsOf((p) => (p.freightSchedule[0].timing = { type: "every", interval: 5 })), "atTurn")).toBe(true);
    expect(hasError(errorsOf((p) => (p.royalSchedule[0].timing = { type: "every", interval: 5 })), "atTurn")).toBe(true);
  });
});

describe("validatePreset: 特殊列車の出現スケジュール", () => {
  it("通常プリセットは貨物列車を第5・第15ターン、王宮列車を第10ターンに発車する日程を持つ", () => {
    const result = validatePreset(loadNormal(), board);
    if (!result.ok) throw new Error(result.errors.join("\n"));
    const { freightSchedule, royalSchedule } = result.preset;
    expect(freightSchedule.map((s) => s.timing)).toEqual([
      { type: "atTurn", turn: 5 },
      { type: "atTurn", turn: 15 },
    ]);
    expect(royalSchedule.map((s) => s.timing)).toEqual([
      { type: "atTurn", turn: 10 },
      { type: "atTurn", turn: 10 },
    ]);
    // 編成数の合計は未登場ストック（貨物4・王宮2）と一致する
    expect(freightSchedule.reduce((sum, s) => sum + s.count, 0)).toBe(4);
    expect(royalSchedule).toHaveLength(2);
  });

  it("スケジュールなし（空）も受理する", () => {
    expect(errorsOf((p) => ((p.freightSchedule = []), (p.royalSchedule = [])))).toEqual([]);
  });

  it("範囲外・整数でないターンを拒否する（第1ターンは前のターンがないため指定できない）", () => {
    for (const turn of [1, 0, -3, 51, 5.5, "5", null]) {
      expect(hasError(errorsOf((p) => (p.freightSchedule[0].timing.turn = turn)), "freightSchedule[0].timing.turn"), `freight ${turn}`).toBe(true);
      expect(hasError(errorsOf((p) => (p.royalSchedule[0].timing.turn = turn)), "royalSchedule[0].timing.turn"), `royal ${turn}`).toBe(true);
    }
    // 第2〜第50ターン（最終ターン）の範囲内なら受理する
    expect(errorsOf((p) => (p.freightSchedule[0].timing.turn = 2))).toEqual([]);
    expect(errorsOf((p) => (p.freightSchedule[0].timing.turn = 26))).toEqual([]);
    expect(errorsOf((p) => (p.freightSchedule[0].timing.turn = 50))).toEqual([]);
    expect(errorsOf((p) => (p.royalSchedule[0].timing.turn = 50))).toEqual([]);
  });

  it("存在しない参照先・種別の違う参照先を拒否する", () => {
    // 貨物列車：積み込み基地のみ
    expect(hasError(errorsOf((p) => (p.freightSchedule[0].originId = "A-DEPOT")), "freightSchedule[0].originId")).toBe(true);
    expect(hasError(errorsOf((p) => (p.freightSchedule[0].destinationId = "NO-NODE")), "freightSchedule[0].destinationId")).toBe(true);
    expect(hasError(errorsOf((p) => (p.freightSchedule[0].destinationId = p.freightSchedule[0].originId)), "別の積み込み基地")).toBe(true);
    // 王宮列車：出現はブロック、目的地は車両基地
    expect(hasError(errorsOf((p) => (p.royalSchedule[0].spawnBlockId = "A-DEPOT")), "royalSchedule[0].spawnBlockId")).toBe(true);
    expect(hasError(errorsOf((p) => (p.royalSchedule[0].spawnBlockId = "NO-BLOCK")), "royalSchedule[0].spawnBlockId")).toBe(true);
    expect(hasError(errorsOf((p) => (p.royalSchedule[0].destinationId = "A-CARGO")), "royalSchedule[0].destinationId")).toBe(true);
    expect(hasError(errorsOf((p) => (p.royalSchedule[0].destinationId = "A-GARAGE")), "royalSchedule[0].destinationId")).toBe(true);
  });

  it("不正な編成数と、未登場ストックを超える編成数を拒否する", () => {
    for (const count of [0, -1, 1.5, "2", undefined]) {
      expect(hasError(errorsOf((p) => (p.freightSchedule[0].count = count)), "freightSchedule[0].count"), `count ${count}`).toBe(true);
    }
    expect(hasError(errorsOf((p) => (p.freightSchedule[0].count = 3)), "未登場ストック")).toBe(true);
    expect(hasError(errorsOf((p) => p.royalSchedule.push({ ...p.royalSchedule[0] })), "未登場ストック")).toBe(true);
  });

  it("配列でない・オブジェクトでない予定を拒否する", () => {
    expect(hasError(errorsOf((p) => (p.freightSchedule = {})), "freightSchedule")).toBe(true);
    expect(hasError(errorsOf((p) => delete p.royalSchedule), "royalSchedule")).toBe(true);
    expect(hasError(errorsOf((p) => (p.freightSchedule[0] = "x")), "freightSchedule[0]")).toBe(true);
  });
});

describe("validatePreset: 山札の異常", () => {
  it("存在しない駅・種別と色の不一致・不正な枚数を拒否する", () => {
    expect(hasError(errorsOf((p) => (p.deck.composition[0].stationId = "NO-STATION")), "存在しない駅")).toBe(true);
    expect(hasError(errorsOf((p) => (p.deck.composition[0].color = "yellow")), "一致しません")).toBe(true);
    expect(hasError(errorsOf((p) => (p.deck.composition[0].copies = -1)), "copies")).toBe(true);
    expect(hasError(errorsOf((p) => (p.deck.composition[0].count = 0)), "count")).toBe(true);
  });
});

describe("validatePreset: 初期配置の異常", () => {
  it("列車IDの重複を拒否する", () => {
    const errors = errorsOf((p) => (p.initialSetup.trains[1].id = p.initialSetup.trains[0].id));
    expect(hasError(errors, "重複しています")).toBe(true);
  });

  it("存在しないブロック・拠点を拒否する", () => {
    expect(hasError(errorsOf((p) => placeOnBlock(p, 0, "NO-BLOCK")), "存在しないブロック")).toBe(true);
    expect(hasError(errorsOf((p) => (p.initialSetup.trains[10].placement.facilityId = "NO-FACILITY")), "存在しない拠点")).toBe(true);
  });

  it("同じブロックの重複占有を拒否する", () => {
    const errors = errorsOf((p) => {
      placeOnBlock(p, 0);
      placeOnBlock(p, 1);
    });
    expect(hasError(errors, "重複して占有")).toBe(true);
  });

  it("会社と配置先の不一致を拒否する", () => {
    expect(hasError(errorsOf((p) => placeOnBlock(p, 0, "B-LAR-G-MAIN")), "配置できません")).toBe(true);
    expect(hasError(errorsOf((p) => (p.initialSetup.trains[10].placement.facilityId = "B-DEPOT")), "配置できません")).toBe(true);
  });

  it("進入できない拠点（積み込み基地）への配置を拒否する", () => {
    const errors = errorsOf((p) => (p.initialSetup.trains[10].placement.facilityId = "A-CARGO"));
    expect(hasError(errors, "進入できません")).toBe(true);
  });

  it("終点車庫の格納上限を超える配置を拒否する", () => {
    // 初期状態で A-GARAGE には A-L16〜A-L18 の3編成が入っている。1編成加えて4編成にすると拒否される
    expect(hasError(errorsOf(() => undefined), "格納上限")).toBe(false);
    const errors = errorsOf((p) => {
      p.initialSetup.trains[14].placement.facilityId = "A-GARAGE";
    });
    expect(hasError(errors, "格納上限")).toBe(true);
  });

  it("格納中の編成が進行状態のものを拒否する", () => {
    expect(hasError(errorsOf((p) => (p.initialSetup.trains[10].control.motion = "go")), "motion")).toBe(true);
  });

  it("普通列車以外の初期配置・盤面外の配置・不正な操作状態を拒否する", () => {
    expect(hasError(errorsOf((p) => (p.initialSetup.trains[0].kind = "royal")), "普通列車のみ")).toBe(true);
    expect(hasError(errorsOf((p) => (p.initialSetup.trains[0].placement = { where: "offBoard" })), "block または facility")).toBe(true);
    expect(hasError(errorsOf((p) => (p.initialSetup.trains[0].control.motion = "fly")), "control")).toBe(true);
    expect(hasError(errorsOf((p) => (p.initialSetup.trains[0].control.selectedEdgeId = "NO-EDGE")), "control")).toBe(true);
    expect(hasError(errorsOf((p) => (p.initialSetup.trains[0].yellowPassengers = -1)), "yellowPassengers")).toBe(true);
  });

  it("車両総数の不一致（編成の過不足・ストックの変更）を拒否する", () => {
    expect(hasError(errorsOf((p) => p.initialSetup.trains.pop()), "B社の普通列車は18編成")).toBe(true);
    expect(hasError(errorsOf((p) => (p.initialSetup.vehicleStock.royal = 3)), "王宮列車は2編成")).toBe(true);
    expect(hasError(errorsOf((p) => (p.initialSetup.vehicleStock.freight = 0)), "貨物列車は4編成")).toBe(true);
    expect(hasError(errorsOf((p) => delete p.initialSetup.vehicleStock), "vehicleStock")).toBe(true);
  });

  it("待機乗客の存在しない駅・定員超過・不正な人数を拒否する", () => {
    expect(hasError(errorsOf((p) => (p.initialSetup.stationPassengers = { "NO-STATION": { green: 0, blue: 0, yellow: 0 } })), "存在しない駅")).toBe(true);
    // アッシュベリー・コモン（中間駅）の定員は2人
    expect(hasError(errorsOf((p) => (p.initialSetup.stationPassengers = { "A-ST-ASH": { green: 2, blue: 1, yellow: 0 } })), "定員")).toBe(true);
    expect(hasError(errorsOf((p) => (p.initialSetup.stationPassengers = { "A-ST-ASH": { green: -1, blue: 0, yellow: 0 } })), "全色")).toBe(true);
    expect(hasError(errorsOf((p) => (p.initialSetup.stationPassengers = { "A-ST-ASH": { green: 1 } })), "全色")).toBe(true);
  });

  it("複数の問題をまとめて報告する", () => {
    const errors = errorsOf((p) => {
      p.name = "";
      p.penaltyValues.overCapacity = -1;
    });
    expect(errors.length).toBeGreaterThanOrEqual(2);
  });
});
