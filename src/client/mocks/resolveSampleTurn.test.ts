import { describe, expect, it } from "vitest";
import { getTotalPassengers } from "../../shared/types/passenger";
import { NODE_IDS, STATION_IDS, TRAIN_IDS, createInitialSampleBoardState } from "./sampleBoardState";
import { getMoveOptions, resolveSampleTurn } from "./resolveSampleTurn";

const NOW = 0;

describe("resolveSampleTurn", () => {
  it("入力の状態を変更しない", () => {
    const before = createInitialSampleBoardState();
    const snapshot = structuredClone(before);
    resolveSampleTurn(before, undefined, NOW);
    expect(before).toEqual(snapshot);
  });

  it("進行中の列車が有向エッジに沿って1ブロック進み、ターンが進む", () => {
    const { state } = resolveSampleTurn(createInitialSampleBoardState(), undefined, NOW);
    expect(state.trains[TRAIN_IDS.running]?.placement).toEqual({ where: "block", blockId: NODE_IDS.fwBlue2 });
    expect(state.turnState.turn).toBe(2);
  });

  it("駅で停止中の普通列車が待機乗客を回収する（緑・青は山札ドロー、黄色は列車に保持）", () => {
    const { state, log } = resolveSampleTurn(createInitialSampleBoardState(), undefined, NOW);
    expect(log.collections).toEqual([
      {
        turn: 1,
        trainId: TRAIN_IDS.stoppedAtStation,
        stationId: STATION_IDS.wisterbullHeath,
        collected: { green: 1, blue: 0, yellow: 0 },
      },
      {
        turn: 1,
        trainId: TRAIN_IDS.holdingYellow,
        stationId: STATION_IDS.bexleyford,
        collected: { green: 0, blue: 0, yellow: 1 },
      },
    ]);
    // 黄色は列車に保持（2名 → 3名）
    const t3 = state.trains[TRAIN_IDS.holdingYellow];
    expect(t3?.kind === "local" && t3.yellowPassengers).toBe(3);
    // 通常の山札2枚 ＋ 緑の回収1名分で緑の山札1枚（黄色の回収ではドローしない）
    expect(log.spawns.filter((s) => s.company === "A")).toHaveLength(3);
    expect(state.decks.A.green.discardPile).toHaveLength(1);
    expect(state.decks.A.yellow.discardPile).toHaveLength(0);
  });

  it("前の列車が空けたブロックへ後続列車が同じターンに進める", () => {
    const s = createInitialSampleBoardState();
    // A-T2 をウィスターブルヒース青線へ移して進行、A-T1（駅間B1）も進行 → A-T1 は B2 へ、A-T2 は駅間へ
    const t2 = s.trains[TRAIN_IDS.stoppedAtStation]!;
    t2.placement = { where: "block", blockId: NODE_IDS.fwBlue2 };
    t2.control = { motion: "go", selectedEdgeId: null };
    const { state, log } = resolveSampleTurn(s, undefined, NOW);
    expect(state.trains[TRAIN_IDS.stoppedAtStation]?.placement).toEqual({ where: "block", blockId: NODE_IDS.wisterBlue });
    expect(state.trains[TRAIN_IDS.running]?.placement).toEqual({ where: "block", blockId: NODE_IDS.fwBlue2 });
    expect(log.penaltyEvents.filter((e) => e.kind === "blockedAhead")).toHaveLength(0);
  });

  it("移動先がふさがっている列車は進めず、閉塞の減点が入る", () => {
    const s = createInitialSampleBoardState();
    s.trains[TRAIN_IDS.stoppedAtStation]!.placement = { where: "block", blockId: NODE_IDS.fwBlue2 };
    const { state, log } = resolveSampleTurn(s, undefined, NOW);
    expect(state.trains[TRAIN_IDS.running]?.placement).toEqual({ where: "block", blockId: NODE_IDS.fwBlue1 });
    expect(log.penaltyEvents.filter((e) => e.kind === "blockedAhead")).toHaveLength(1);
    expect(state.score.teamTotal).toBeGreaterThanOrEqual(1);
  });

  it("本線からは引き返せず、待避線からのみ引き返せる", () => {
    const s = createInitialSampleBoardState();
    const t3 = s.trains[TRAIN_IDS.holdingYellow]!;
    const options = getMoveOptions(s.board, t3);
    const reversal = options.find((e) => e.kind === "reversal");
    expect(reversal?.to).toBe(NODE_IDS.bexleyGreenSiding);

    t3.placement = { where: "block", blockId: NODE_IDS.bexleyBlueMain };
    expect(getMoveOptions(s.board, t3).some((e) => e.kind === "reversal")).toBe(false);
  });

  it("車両基地から出庫先を選ぶと出庫できる", () => {
    const s = createInitialSampleBoardState();
    const t4 = s.trains[TRAIN_IDS.inDepot]!;
    const exitEdge = getMoveOptions(s.board, t4).find((e) => e.to === NODE_IDS.wisterBlue)!;
    t4.control = { motion: "go", selectedEdgeId: exitEdge.id };
    const { state } = resolveSampleTurn(s, undefined, NOW);
    expect(state.trains[TRAIN_IDS.inDepot]?.placement).toEqual({ where: "block", blockId: NODE_IDS.wisterBlue });
    const depot = state.board.nodes[NODE_IDS.depot];
    expect(depot?.kind === "facility" && depot.facilityKind === "depot" && depot.storedTrainIds).toEqual([]);
  });

  it("駅の待機乗客は最大旅客待機数を超えず、あふれた分は減点される", () => {
    const s = createInitialSampleBoardState();
    const wister = s.board.stations[STATION_IDS.wisterbullHeath]!;
    wister.waiting = { green: 1, blue: 1, yellow: 0 }; // 満員（最大2）
    s.trains[TRAIN_IDS.stoppedAtStation]!.placement = { where: "block", blockId: NODE_IDS.fwGreen1 };
    let state = s;
    for (let i = 0; i < 10; i++) state = resolveSampleTurn(state, undefined, NOW).state;
    for (const station of Object.values(state.board.stations)) {
      expect(getTotalPassengers(station.waiting)).toBeLessThanOrEqual(station.capacity);
    }
    expect(state.score.byCompany.A.counts.overCapacity).toBeGreaterThan(0);
  });
});
