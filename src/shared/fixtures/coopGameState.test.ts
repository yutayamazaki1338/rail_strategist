import { describe, expect, it } from "vitest";
import { getOutgoingEdges, getStationVacancy, isBlock, isFacility } from "../types/board";
import { COMPANY_IDS, TOTAL_TURNS } from "../types/game";
import { DECK_KINDS, getTotalPassengers } from "../types/passenger";
import { getOperatingCompany } from "../types/train";
import { COOP_NODE_IDS, COOP_TRAIN_IDS, createCoopGameState } from "./coopGameState";

const NOW = Date.UTC(2026, 0, 1, 0, 0, 0);
const make = (gameId = "room-1", seed = 123) => createCoopGameState({ gameId, now: NOW, seed });

describe("createCoopGameState: 盤面", () => {
  it("全盤面の構造（駅10・ブロック66・特殊拠点6・エッジ100）を持つ", () => {
    const { board } = make();
    const nodes = Object.values(board.nodes);
    expect(Object.keys(board.stations)).toHaveLength(10);
    expect(nodes.filter(isBlock)).toHaveLength(66);
    expect(nodes.filter(isFacility)).toHaveLength(6);
    expect(Object.keys(board.edges)).toHaveLength(100);
  });

  it("各社に待機乗客が少数あり、すべて定員以内", () => {
    const { board } = make();
    for (const company of COMPANY_IDS) {
      const own = Object.values(board.stations).filter((s) => s.company === company);
      expect(own.reduce((sum, s) => sum + getTotalPassengers(s.waiting), 0)).toBeGreaterThan(0);
    }
    for (const station of Object.values(board.stations)) expect(getStationVacancy(station)).toBeGreaterThanOrEqual(0);
  });
});

describe("createCoopGameState: 初期値", () => {
  it("ID・参加者・ターン・フェーズ・Ready・確定・スコアを初期化する", () => {
    const s = make("room-x");
    expect(s.gameId).toBe("room-x");
    expect(s).toMatchObject({ status: "matching", mode: "multi", difficulty: "easy", startedAt: NOW, endedAt: null });
    for (const company of COMPANY_IDS) {
      expect(s.participants[company]).toMatchObject({ company, kind: "human", account: "guest", userId: null });
    }
    expect(s.turnState).toEqual({
      turn: 1,
      totalTurns: TOTAL_TURNS,
      timer: { phase: "ready", startedAt: NOW, endsAt: null, durationSec: null },
      readyByCompany: { A: false, B: false },
      submittedByCompany: { A: false, B: false },
    });
    expect(s.score.teamTotal).toBe(0);
    expect(s.score.byCompany.A.total + s.score.byCompany.B.total).toBe(0);
    expect(s.turnLogs).toEqual([]);
    for (const company of COMPANY_IDS) {
      expect(s.requests[company]).toEqual({ sent: { go: null, stop: null }, received: { go: null, stop: null } });
    }
    expect(s.countdowns.every((c) => c.nextTurn === null)).toBe(true);
  });
});

describe("createCoopGameState: 列車と格納編成", () => {
  it("両社の列車・格納編成が配置され、参照が一致する", () => {
    const s = make();
    const trains = Object.values(s.trains);
    expect(trains.map((t) => t.id).sort()).toEqual(Object.values(COOP_TRAIN_IDS).sort());

    const occupied = new Set<string>();
    for (const train of trains) {
      expect(s.trains[train.id]).toBe(train);
      if (train.placement.where === "block") {
        const node = s.board.nodes[train.placement.blockId];
        expect(node && isBlock(node)).toBe(true);
        expect(occupied.has(train.placement.blockId)).toBe(false);
        occupied.add(train.placement.blockId);
        expect(train.control.motion).toBe("go");
      } else if (train.placement.where === "facility") {
        const facility = s.board.nodes[train.placement.facilityId];
        expect(facility && isFacility(facility)).toBe(true);
        if (facility && isFacility(facility) && facility.facilityKind !== "cargoBase") {
          expect(facility.storedTrainIds).toContain(train.id);
        }
        expect(train.control.motion).toBe("stop");
      }
      expect(getOperatingCompany(s.board, train)).toBe(train.owner);
    }

    // 拠点側の在庫もすべて列車と一致し、その他の拠点は空
    const stored = Object.values(s.board.nodes)
      .filter(isFacility)
      .flatMap((f) => (f.facilityKind === "cargoBase" ? f.pendingFreightIds : f.storedTrainIds));
    expect(stored.sort()).toEqual([COOP_TRAIN_IDS.aStored, COOP_TRAIN_IDS.bStored]);
    for (const f of Object.values(s.board.nodes).filter(isFacility)) {
      if (f.facilityKind !== "cargoBase") expect(f.exitReservation).toEqual({ green: null, blue: null });
    }
  });

  it("両社の列車は有向エッジで直通境界へ進める", () => {
    const s = make();
    const reach = (from: string, to: string) => getOutgoingEdges(s.board, from).some((e) => e.to === to);
    expect(reach(COOP_NODE_IDS.aStart, "X-BORDER-B")).toBe(true);
    expect(reach(COOP_NODE_IDS.bStart, "X-BORDER-G")).toBe(true);
  });
});

describe("createCoopGameState: 山札", () => {
  it("各社31枚（通常16・緑5・青5・黄5）で、自社の駅のカードのみ", () => {
    const s = make();
    const ids = new Set<string>();
    for (const company of COMPANY_IDS) {
      const sizes = DECK_KINDS.map((k) => s.decks[company][k].drawPile.length);
      expect(sizes).toEqual([16, 5, 5, 5]);
      for (const kind of DECK_KINDS) {
        expect(s.decks[company][kind].discardPile).toEqual([]);
        for (const card of s.decks[company][kind].drawPile) {
          expect(card.deck).toBe(kind);
          expect(s.board.stations[card.stationId]!.company).toBe(company);
          expect(ids.has(card.id)).toBe(false);
          ids.add(card.id);
        }
      }
    }
    expect(ids.size).toBe(62);
  });

  it("主要駅は白枠が各方向2枚、中間駅は各方向1枚（07 2.2章）", () => {
    const s = make();
    for (const station of Object.values(s.board.stations)) {
      const normal = s.decks[station.company].normal.drawPile.filter((c) => c.stationId === station.id);
      const per = station.structure === "major" ? 2 : 1;
      expect(normal.filter((c) => c.color === "green")).toHaveLength(per);
      expect(normal.filter((c) => c.color === "blue")).toHaveLength(per);
    }
  });
});

describe("createCoopGameState: 再現性と独立性", () => {
  it("同じ入力から同じ状態になり、種が違うと山札の並びだけが変わる", () => {
    expect(make("r", 7)).toEqual(make("r", 7));
    const a = make("r", 1);
    const b = make("r", 2);
    const order = (s: typeof a) => s.decks.A.normal.drawPile.map((c) => c.id);
    expect(order(a)).not.toEqual(order(b));
    expect([...order(a)].sort()).toEqual([...order(b)].sort());
    expect(a.rngState).not.toBe(b.rngState);
  });

  it("別の呼び出しとオブジェクトを共有しない", () => {
    const a = make("room-a");
    const b = make("room-b");
    const before = structuredClone(b);

    a.board.stations["A-ST-BEXLEY"]!.waiting.green += 1;
    a.trains[COOP_TRAIN_IDS.aRunning]!.control.motion = "stop";
    a.decks.A.normal.drawPile.pop();
    const depot = a.board.nodes[COOP_NODE_IDS.aDepot];
    if (depot && isFacility(depot) && depot.facilityKind === "depot") depot.storedTrainIds.length = 0;
    a.turnState.readyByCompany.A = true;

    expect(b).toEqual(before);
  });

  it("ルームIDが違っても、ID以外の内容は同じ", () => {
    const a = make("room-a", 5);
    const b = make("room-b", 5);
    expect({ ...a, gameId: "" }).toEqual({ ...b, gameId: "" });
  });
});
