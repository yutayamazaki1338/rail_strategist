/** 乗客の発生予定人数の集計（docs/22 3章）。 */

import { describe, expect, it } from "vitest";
import { createFullBoard } from "../../shared/board/fullBoard";
import { createEmptyPassengerCounts } from "../../shared/types/passenger";
import type { PassengerCounts } from "../../shared/types/passenger";
import type { LocalTrain, Train, TrainMotion } from "../../shared/types/train";
import type { BoardTrainsView } from "./boardView";
import { confirmedSpawns, forecastSpawns } from "./passengerForecast";

const counts = (partial: Partial<PassengerCounts>): PassengerCounts => ({ ...createEmptyPassengerCounts(), ...partial });

function local(id: string, blockId: string, motion: TrainMotion): LocalTrain {
  return {
    id,
    owner: "A",
    kind: "local",
    placement: { where: "block", blockId },
    control: { motion, selectedEdgeId: null },
    yellowPassengers: 0,
  } as LocalTrain;
}

/** A社の駅 A-ST-FENTON の緑本線に waiting の乗客がいて、trains が走る盤面。 */
function view(waiting: Partial<PassengerCounts>, ...trains: Train[]): BoardTrainsView {
  const board = createFullBoard();
  board.stations["A-ST-FENTON"]!.waiting = counts(waiting);
  return { board, trains: Object.fromEntries(trains.map((t) => [t.id, t])) };
}

const GREEN = "A-FEN-G-MAIN";
const BLUE = "A-FEN-B-MAIN";

describe("forecastSpawns", () => {
  it("通常発生は渡した人数で、黄色は未確定", () => {
    expect(forecastSpawns(view({}), "A", 2)).toEqual({ normal: 2, green: 0, blue: 0, yellow: null });
  });

  it("停止指示の切り替えで 0 → 1 → 0 になる", () => {
    const at = (motion: TrainMotion) => forecastSpawns(view({ green: 1 }, local("t", GREEN, motion)), "A", 2).blue;
    expect([at("go"), at("stop"), at("go")]).toEqual([0, 1, 0]);
  });

  it("緑の回収は青、青の回収は緑の追加発生になる", () => {
    expect(forecastSpawns(view({ green: 3 }, local("t", GREEN, "stop")), "A", 2)).toMatchObject({ blue: 1, green: 0 });
    expect(forecastSpawns(view({ blue: 1 }, local("t", BLUE, "stop")), "A", 2)).toMatchObject({ blue: 0, green: 1 });
  });

  it("複数の列車・複数人でも、色ごとに最大1人", () => {
    const state = view({ green: 3, blue: 3 }, local("a", GREEN, "stop"), local("b", "A-FEN-G-SIDING", "stop"), local("c", BLUE, "stop"));
    expect(forecastSpawns(state, "A", 2)).toMatchObject({ green: 1, blue: 1 });
  });

  it("ホームの路線で回収できない色・駅の外の停車・相手会社の駅は数えない", () => {
    expect(forecastSpawns(view({ blue: 2 }, local("t", GREEN, "stop")), "A", 2)).toMatchObject({ green: 0, blue: 0 });
    expect(forecastSpawns(view({ green: 1 }, local("t", "A-FW-B1", "stop")), "A", 2)).toMatchObject({ blue: 0 });
    expect(forecastSpawns(view({ green: 1 }, local("t", GREEN, "stop")), "B", 2)).toMatchObject({ blue: 0 });
  });

  it("状態を変更しない", () => {
    const state = view({ green: 1 }, local("t", GREEN, "stop"));
    const before = structuredClone(state);
    forecastSpawns(state, "A", 2);
    expect(state).toEqual(before);
  });
});

describe("confirmedSpawns", () => {
  const board = createFullBoard();
  const collection = (stationId: string, collected: Partial<PassengerCounts>) => ({
    turn: 1,
    trainId: "t",
    stationId,
    collected: counts(collected),
  });
  const handover = (receiver: "A" | "B", passengers: number) => ({ turn: 1, trainId: "t", receiver, passengers });

  it("実際の回収結果から緑・青を確定し、相手会社の駅の回収は数えない", () => {
    const collections = [collection("A-ST-FENTON", { green: 2 }), collection("B-ST-LARK", { blue: 1 })];
    expect(confirmedSpawns(board, "A", collections, [], 2)).toEqual({ normal: 2, green: 0, blue: 1, yellow: 0 });
  });

  it.each([
    ["なし", [], 0],
    ["1人", [handover("A", 1)], 1],
    ["複数人", [handover("A", 2), handover("A", 1)], 3],
    ["相手への受け渡し", [handover("B", 2)], 0],
  ])("黄色は自社が受け取った人数（%s）", (_name, handovers, expected) => {
    expect(confirmedSpawns(board, "A", [], handovers, 2).yellow).toBe(expected);
  });
});
