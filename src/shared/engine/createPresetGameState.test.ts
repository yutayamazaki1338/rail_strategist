import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { DifficultyPreset } from "../types/game";
import { COMPANY_IDS, TOTAL_TURNS, VEHICLE_TOTALS, getTotalVehicles } from "../types/game";
import { DECK_KINDS } from "../types/passenger";
import type { Train } from "../types/train";
import { createPresetGameState } from "./createPresetGameState";
import { validatePreset } from "./validatePreset";
import { createFullBoard } from "../board/fullBoard";

const NOW = 1_700_000_000_000;

function loadPreset(): DifficultyPreset {
  const raw = JSON.parse(readFileSync(new URL("../../../config/presets/normal.json", import.meta.url), "utf8"));
  const result = validatePreset(raw, createFullBoard());
  if (!result.ok) throw new Error(result.errors.join("\n"));
  return result.preset;
}

const make = (overrides: Partial<Parameters<typeof createPresetGameState>[1]> = {}, preset = loadPreset()) =>
  createPresetGameState(preset, { gameId: "room-1", now: NOW, seed: 123, mode: "multi", ...overrides });

const trainsOf = (trains: Record<string, Train>, company: "A" | "B", where: "block" | "facility") =>
  Object.values(trains).filter((t) => t.owner === company && t.placement.where === where);

describe("createPresetGameState: 列車の配分", () => {
  it("各社の駅構内10編成・車両基地8編成・終点車庫0編成になる", () => {
    const state = make();
    for (const company of COMPANY_IDS) {
      expect(trainsOf(state.trains, company, "block")).toHaveLength(10);
      const inFacility = trainsOf(state.trains, company, "facility");
      expect(inFacility).toHaveLength(8);
      expect(inFacility.every((t) => t.placement.where === "facility" && t.placement.facilityId === `${company}-DEPOT`)).toBe(true);
      expect(state.board.nodes[`${company}-GARAGE`]).toMatchObject({ storedTrainIds: [] });
    }
  });

  it("車両総数42・初期配置36・未登場6が一致する", () => {
    const state = make();
    const stock = state.vehicleStock!;
    expect(Object.keys(state.trains)).toHaveLength(36);
    expect(stock).toEqual({ royal: 2, freight: 4 });
    expect(Object.keys(state.trains).length + stock.royal + stock.freight).toBe(getTotalVehicles());
    for (const company of COMPANY_IDS) {
      expect(Object.values(state.trains).filter((t) => t.owner === company)).toHaveLength(VEHICLE_TOTALS.local[company]);
    }
  });

  it("各社の5駅の緑線・青線の本線に1編成ずつ、進行状態で置かれる", () => {
    const state = make();
    const blockTrains = Object.values(state.trains).filter((t) => t.placement.where === "block");
    const blocks = blockTrains.map((t) => (t.placement.where === "block" ? t.placement.blockId : ""));
    expect(new Set(blocks).size).toBe(20);
    for (const id of ["A-FLI-G-MAIN", "A-ASH-B", "B-RAV-B-MAIN", "B-THO-G"]) expect(blocks).toContain(id);
    expect(blockTrains.every((t) => t.control.motion === "go" && t.control.selectedEdgeId === null)).toBe(true);
    // 待避線・駅間・直通境界は空
    expect(blocks.some((id) => id.includes("BORDER"))).toBe(false);
  });

  it("格納リストが列車の位置と一致し、格納中の編成は停止状態", () => {
    const state = make();
    for (const company of COMPANY_IDS) {
      const depot = state.board.nodes[`${company}-DEPOT`] as { storedTrainIds: string[] };
      const stored = trainsOf(state.trains, company, "facility").map((t) => t.id);
      expect([...depot.storedTrainIds].sort()).toEqual(stored.sort());
      expect(stored.every((id) => state.trains[id]!.control.motion === "stop")).toBe(true);
    }
  });
});

describe("createPresetGameState: 初期値", () => {
  it("1ターン目・Ready待ち・減点0・要請未使用で始まる", () => {
    const state = make();
    expect(state).toMatchObject({
      gameId: "room-1",
      difficulty: "normal",
      startedAt: NOW,
      endedAt: null,
      turnLogs: [],
      score: { teamTotal: 0 },
      turnState: { turn: 1, totalTurns: TOTAL_TURNS, timer: { phase: "ready", endsAt: null } },
    });
    expect(state.requests.A.sent).toEqual({ go: null, stop: null });
  });

  it("人同士は matching・両社が人間、ソロは playing・B社が Bot", () => {
    const multi = make({ mode: "multi" });
    expect(multi.status).toBe("matching");
    expect(multi.mode).toBe("multi");
    expect(COMPANY_IDS.map((c) => multi.participants[c].kind)).toEqual(["human", "human"]);

    const solo = make({ mode: "solo" });
    expect(solo.status).toBe("playing");
    expect(solo.mode).toBe("solo");
    expect(solo.participants.A.kind).toBe("human");
    expect(solo.participants.B.kind).toBe("bot");
  });

  it("待機乗客は暫定で 0 人、設定すればその駅に反映される", () => {
    const state = make();
    expect(Object.values(state.board.stations).every((s) => s.waiting.green + s.waiting.blue + s.waiting.yellow === 0)).toBe(true);

    const preset = loadPreset();
    preset.initialSetup.stationPassengers = { "B-ST-LARK": { green: 1, blue: 2, yellow: 1 } };
    const configured = make({}, preset);
    expect(configured.board.stations["B-ST-LARK"]!.waiting).toEqual({ green: 1, blue: 2, yellow: 1 });
    expect(configured.board.stations["A-ST-FLINT"]!.waiting).toEqual({ green: 0, blue: 0, yellow: 0 });
  });
});

describe("createPresetGameState: 山札", () => {
  it("各社31枚（通常16・緑5・青5・黄5）で、自社の駅のカードだけを持つ", () => {
    const state = make();
    for (const company of COMPANY_IDS) {
      const sizes = Object.fromEntries(DECK_KINDS.map((k) => [k, state.decks[company][k].drawPile.length]));
      expect(sizes).toEqual({ normal: 16, green: 5, blue: 5, yellow: 5 });
      const cards = DECK_KINDS.flatMap((k) => state.decks[company][k].drawPile);
      expect(cards.every((c) => state.board.stations[c.stationId]!.company === company)).toBe(true);
      expect(state.decks[company].normal.discardPile).toEqual([]);
    }
  });

  it("同じ種からは同じ並び、別の種からは別の並びになる", () => {
    const ids = (seed: number) => make({ seed }).decks.A.normal.drawPile.map((c) => c.id);
    expect(ids(5)).toEqual(ids(5));
    expect(ids(5)).not.toEqual(ids(6));
    expect([...ids(5)].sort()).toEqual([...ids(6)].sort());
    expect(make({ seed: 5 }).rngState).toBe(make({ seed: 5 }).rngState);
  });

  it("設定のカード表を変えると山札に反映される", () => {
    const preset = loadPreset();
    preset.deck.composition = preset.deck.composition.filter((s) => s.deck !== "yellow");
    const state = make({}, preset);
    expect(state.decks.A.yellow.drawPile).toHaveLength(0);
    expect(state.decks.A.normal.drawPile).toHaveLength(16);
  });
});

describe("createPresetGameState: 再現性と独立性", () => {
  it("同じプリセット・同じ入力から同じ状態を生成する", () => {
    expect(make()).toEqual(make());
  });

  it("呼び出しごとに新しいオブジェクトで、別ルームの状態を共有しない", () => {
    const a = make({ gameId: "room-a" });
    const b = make({ gameId: "room-b" });
    expect(a.gameId).not.toBe(b.gameId);
    a.trains["A-L01"]!.control.motion = "stop";
    (a.board.nodes["A-DEPOT"] as { storedTrainIds: string[] }).storedTrainIds.pop();
    a.decks.A.normal.drawPile.pop();
    a.board.stations["A-ST-FLINT"]!.waiting.green = 3;
    expect(b.trains["A-L01"]!.control.motion).toBe("go");
    expect((b.board.nodes["A-DEPOT"] as { storedTrainIds: string[] }).storedTrainIds).toHaveLength(8);
    expect(b.decks.A.normal.drawPile).toHaveLength(16);
    expect(b.board.stations["A-ST-FLINT"]!.waiting.green).toBe(0);
  });

  it("プリセットを変更せず、生成後の状態を変えてもプリセットに影響しない", () => {
    const preset = loadPreset();
    const before = JSON.stringify(preset);
    const state = make({}, preset);
    expect(JSON.stringify(preset)).toBe(before);
    state.trains["A-L01"]!.control.motion = "stop";
    state.vehicleStock!.royal = 0;
    expect(preset.initialSetup.trains[0]!.control.motion).toBe("go");
    expect(preset.initialSetup.vehicleStock!.royal).toBe(2);
  });

  it("車両基地・終点車庫以外への格納は例外にする", () => {
    const preset = loadPreset();
    preset.initialSetup.trains[10]!.placement = { where: "facility", facilityId: "A-CARGO" };
    expect(() => make({}, preset)).toThrow("格納先が車両基地・終点車庫ではありません");
  });
});
