import { describe, expect, it } from "vitest";
import { COMPANY_IDS, TOTAL_TURNS, VEHICLE_TOTALS, getTotalVehicles } from "../types/game";
import { DECK_KINDS } from "../types/passenger";
import type { Train } from "../types/train";
import { createPresetGameState } from "./createPresetGameState";
import { getExitOptions, resolveSampleTurn } from "./resolveSampleTurn";
import { loadPreset } from "../../server/engine/loadPreset";
import type { DepotNode, FacilityNode } from "../types/board";
import { buildExitReservation } from "../types/board";

const NOW = 1_700_000_000_000;

const make = (overrides: Partial<Parameters<typeof createPresetGameState>[1]> = {}, preset = loadPreset()) =>
  createPresetGameState(preset, { gameId: "room-1", now: NOW, seed: 123, mode: "multi", ...overrides });

const trainsOf = (trains: Record<string, Train>, company: "A" | "B", where: "block" | "facility") =>
  Object.values(trains).filter((t) => t.owner === company && t.placement.where === where);

describe("createPresetGameState: 列車の配分", () => {
  it("各社の普通列車18編成が自社の車両基地15・終点車庫3に入り、駅構内・線路上は空になる", () => {
    const state = make();
    for (const company of COMPANY_IDS) {
      expect(trainsOf(state.trains, company, "block")).toHaveLength(0);
      const inFacility = trainsOf(state.trains, company, "facility");
      expect(inFacility).toHaveLength(18);
      const at = (facilityId: string) =>
        inFacility.filter((t) => t.placement.where === "facility" && t.placement.facilityId === facilityId);
      expect(at(`${company}-DEPOT`)).toHaveLength(15);
      expect(at(`${company}-GARAGE`)).toHaveLength(3);
      expect(at(`${company}-GARAGE`).map((t) => t.id).sort()).toEqual([`${company}-L16`, `${company}-L17`, `${company}-L18`]);
    }
    expect(Object.values(state.trains).every((t) => t.placement.where === "facility")).toBe(true);
  });

  it("車両総数42・初期配置36・未登場6の内訳に重複や欠落がない", () => {
    const state = make();
    const stock = state.vehicleStock!;
    expect(Object.keys(state.trains)).toHaveLength(36);
    expect(stock).toEqual({ royal: 2, freight: 4 });
    expect(Object.keys(state.trains).length + stock.royal + stock.freight).toBe(getTotalVehicles());
    expect(Object.values(state.trains).every((t) => t.kind === "local")).toBe(true);
    for (const company of COMPANY_IDS) {
      const ids = Object.values(state.trains).filter((t) => t.owner === company).map((t) => t.id);
      expect(ids).toHaveLength(VEHICLE_TOTALS.local[company]);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it("格納リストが列車の位置と一致し、格納中の編成は停止状態", () => {
    const state = make();
    for (const company of COMPANY_IDS) {
      for (const [facility, count] of [["DEPOT", 15], ["GARAGE", 3]] as const) {
        const id = `${company}-${facility}`;
        const node = state.board.nodes[id] as { storedTrainIds: string[] };
        const placed = Object.values(state.trains)
          .filter((t) => t.placement.where === "facility" && t.placement.facilityId === id)
          .map((t) => t.id);
        expect(node.storedTrainIds).toHaveLength(count);
        expect([...node.storedTrainIds].sort()).toEqual(placed.sort());
      }
      const stored = trainsOf(state.trains, company, "facility").map((t) => t.id);
      expect(stored).toHaveLength(18);
      expect(stored.every((id) => state.trains[id]!.control.motion === "stop")).toBe(true);
      expect(stored.every((id) => state.trains[id]!.control.selectedEdgeId === null)).toBe(true);
    }
  });

  it("ソロと人同士の協力プレイで、参加者以外の初期配置が同じになる", () => {
    const solo = make({ mode: "solo" });
    const multi = make({ mode: "multi" });
    expect(solo.trains).toEqual(multi.trains);
    expect(solo.board).toEqual(multi.board);
    expect(solo.vehicleStock).toEqual(multi.vehicleStock);
  });

  it("第1ターンから、各社の車両基地で既存の出庫予約が解決される", () => {
    const { penaltyValues } = loadPreset();
    for (const mode of ["solo", "multi"] as const) {
      const state = make({ mode });
      for (const company of COMPANY_IDS) {
        const depot = state.board.nodes[`${company}-DEPOT`] as FacilityNode;
        const edge = getExitOptions(state.board, depot)[0];
        expect(edge).toBeDefined();
        (depot as DepotNode).exitReservation = buildExitReservation(state.board, [edge!.id]);
      }
      const resolved = resolveSampleTurn(state, penaltyValues, NOW, 0);
      for (const company of COMPANY_IDS) {
        expect(trainsOf(resolved.state.trains, company, "block")).toHaveLength(1);
        const depot = resolved.state.board.nodes[`${company}-DEPOT`] as { storedTrainIds: string[] };
        expect(depot.storedTrainIds).toHaveLength(14);
      }
    }
  });
});

describe("createPresetGameState: 初期値", () => {
  it("第1ターン（全50）・Ready待ち・減点0・輸送0人・要請未使用で始まる", () => {
    const state = make();
    expect(TOTAL_TURNS).toBe(50);
    expect(state).toMatchObject({
      gameId: "room-1",
      difficulty: "normal",
      startedAt: NOW,
      endedAt: null,
      turnLogs: [],
      score: { teamTotal: 0, yellowTransported: 0 },
      turnState: { turn: 1, totalTurns: 50, timer: { phase: "ready", endsAt: null } },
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

  it("通常プリセットでは、各社の主要3駅に黄色が1人ずつ（各社3人）置かれ、緑・青は0人で、すべて定員内", () => {
    const state = make();
    const yellowStations = {
      A: ["A-ST-FLINT", "A-ST-FENTON", "A-ST-BEXLEY"],
      B: ["B-ST-LARK", "B-ST-ELMS", "B-ST-RAVEN"],
    } as const;
    for (const company of COMPANY_IDS) {
      const own = Object.values(state.board.stations).filter((s) => s.company === company);
      expect(own.reduce((sum, s) => sum + s.waiting.yellow, 0)).toBe(3);
      for (const id of yellowStations[company]) {
        expect(state.board.stations[id]!.waiting).toEqual({ green: 0, blue: 0, yellow: 1 });
      }
      for (const station of own) {
        expect(station.waiting.green + station.waiting.blue).toBe(0);
        expect(station.waiting.green + station.waiting.blue + station.waiting.yellow).toBeLessThanOrEqual(station.capacity);
      }
    }
  });

  it("初期配置を空にした設定では待機乗客は0人、明示した駅だけに反映される（通常プリセットの初期黄色とは別）", () => {
    const empty = loadPreset();
    empty.initialSetup.stationPassengers = {};
    const emptyState = make({}, empty);
    expect(Object.values(emptyState.board.stations).every((s) => s.waiting.green + s.waiting.blue + s.waiting.yellow === 0)).toBe(true);

    const preset = loadPreset();
    preset.initialSetup.stationPassengers = { "B-ST-LARK": { green: 1, blue: 2, yellow: 1 } };
    const configured = make({}, preset);
    expect(configured.board.stations["B-ST-LARK"]!.waiting).toEqual({ green: 1, blue: 2, yellow: 1 });
    expect(configured.board.stations["A-ST-FLINT"]!.waiting).toEqual({ green: 0, blue: 0, yellow: 0 });
  });
});

describe("createPresetGameState: 特殊列車の発車予定", () => {
  it("プリセットの日程を状態へ渡し、プリセットとは独立している", () => {
    const preset = loadPreset();
    const state = make({}, preset);
    expect(state.specialSchedule).toEqual({ freight: preset.freightSchedule, royal: preset.royalSchedule });
    expect(state.specialSchedule!.freight.map((s) => s.timing)).toEqual([
      { type: "atTurn", turn: 5 },
      { type: "atTurn", turn: 15 },
    ]);
    expect(state.specialSchedule!.royal.every((s) => s.timing.type === "atTurn" && s.timing.turn === 10)).toBe(true);

    state.specialSchedule!.freight.pop();
    expect(preset.freightSchedule).toHaveLength(2);
    expect(make({}, preset).specialSchedule!.freight).toHaveLength(2);
  });

  it("運行画面の次回予定は、貨物列車が第5ターン・王宮列車が第10ターンで始まる（ソロ・協力とも）", () => {
    for (const mode of ["solo", "multi"] as const) {
      expect(make({ mode }).countdowns).toEqual([
        { kind: "freight", nextTurn: 5 },
        { kind: "royal", nextTurn: 10 },
      ]);
    }
  });

  it("日程が空のプリセットは予定なしで始まる", () => {
    const preset = loadPreset();
    preset.freightSchedule = [];
    preset.royalSchedule = [];
    const state = make({}, preset);
    expect(state.specialSchedule).toEqual({ freight: [], royal: [] });
    expect(state.countdowns).toEqual([
      { kind: "freight", nextTurn: null },
      { kind: "royal", nextTurn: null },
    ]);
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
    a.trains["A-L01"]!.control.motion = "go";
    (a.board.nodes["A-DEPOT"] as { storedTrainIds: string[] }).storedTrainIds.pop();
    (a.board.nodes["A-GARAGE"] as { storedTrainIds: string[] }).storedTrainIds.pop();
    a.decks.A.normal.drawPile.pop();
    a.board.stations["A-ST-FLINT"]!.waiting.green = 3;
    expect(b.trains["A-L01"]!.control.motion).toBe("stop");
    expect((b.board.nodes["A-DEPOT"] as { storedTrainIds: string[] }).storedTrainIds).toHaveLength(15);
    expect((b.board.nodes["A-GARAGE"] as { storedTrainIds: string[] }).storedTrainIds).toHaveLength(3);
    expect(b.decks.A.normal.drawPile).toHaveLength(16);
    expect(b.board.stations["A-ST-FLINT"]!.waiting.green).toBe(0);
  });

  it("プリセットを変更せず、生成後の状態を変えてもプリセットに影響しない", () => {
    const preset = loadPreset();
    const before = JSON.stringify(preset);
    const state = make({}, preset);
    expect(JSON.stringify(preset)).toBe(before);
    state.trains["A-L01"]!.control.motion = "go";
    state.vehicleStock!.royal = 0;
    expect(preset.initialSetup.trains[0]!.control.motion).toBe("stop");
    expect(preset.initialSetup.vehicleStock!.royal).toBe(2);
  });

  it("車両基地・終点車庫以外への格納は例外にする", () => {
    const preset = loadPreset();
    preset.initialSetup.trains[10]!.placement = { where: "facility", facilityId: "A-CARGO" };
    expect(() => make({}, preset)).toThrow("格納先が車両基地・終点車庫ではありません");
  });
});
