import { describe, expect, it } from "vitest";
<<<<<<< HEAD:src/shared/engine/resolveSampleTurn.test.ts
import type { DepotNode } from "../types/board";
import type { GameState } from "../types/game";
import { getTotalPassengers } from "../types/passenger";
import type { Train } from "../types/train";
import { NODE_IDS, STATION_IDS, TRAIN_IDS, createInitialSampleBoardState } from "../fixtures/sampleBoardState";
=======
import type { DepotNode, NodeId, TrainId } from "../../shared/types/board";
import type { GameState } from "../../shared/types/game";
import type { PassengerCounts } from "../../shared/types/passenger";
import { getTotalPassengers } from "../../shared/types/passenger";
import type { Train } from "../../shared/types/train";
import { NODE_IDS, STATION_IDS, TRAIN_IDS, createInitialSampleBoardState } from "./sampleBoardState";
>>>>>>> 919a194b74121af0baa0db2de96aeef26f3d9820:src/client/mocks/resolveSampleTurn.test.ts
import { getExitOptions, getMoveOptions, resolveSampleTurn } from "./resolveSampleTurn";

const NOW = 0;

function depotOf(state: GameState): DepotNode {
  const node = state.board.nodes[NODE_IDS.depot];
  if (!node || node.kind !== "facility" || node.facilityKind !== "depot") throw new Error("depot not found");
  return node;
}

describe("sampleBoardState", () => {
  it("盤面上の列車は進行状態で始まり、在庫編成は出庫予約なしで始まる", () => {
    const s = createInitialSampleBoardState();
    for (const id of [TRAIN_IDS.running, TRAIN_IDS.atStation, TRAIN_IDS.holdingYellow]) {
      expect(s.trains[id]?.control.motion).toBe("go");
    }
    expect(s.trains[TRAIN_IDS.inDepot]?.control).toEqual({ motion: "stop", selectedEdgeId: null });
  });
});

describe("山札の作り直し（07 2.1章）", () => {
  it("山札が空になったら、捨て札をシャッフルして作り直し、乱数の状態を進める", () => {
    const s = createInitialSampleBoardState(NOW);
    s.rngState = 99;
    const normal = s.decks.A.normal;
    normal.discardPile = normal.drawPile;
    normal.drawPile = [];
    const before = normal.discardPile.map((c) => c.id);

    const { state } = resolveSampleTurn(s, undefined, NOW);
    const after = state.decks.A.normal;
    // 2枚引いたあとの残り＋捨て札で、全カードがそろっている
    const all = [...after.drawPile, ...after.discardPile].map((c) => c.id).sort();
    expect(all).toEqual([...before].sort());
    expect(after.discardPile).toHaveLength(2);
    // 捨て札の並びのまま戻すのではなく、混ぜ直している
    expect([...after.discardPile, ...after.drawPile].map((c) => c.id)).not.toEqual(before);
    expect(state.rngState).not.toBe(99);
  });

  it("同じ状態からは同じ結果になる（サーバーの解決結果をテストで再現できる）", () => {
    const s = createInitialSampleBoardState(NOW);
    s.rngState = 5;
    s.decks.A.normal.discardPile = s.decks.A.normal.drawPile;
    s.decks.A.normal.drawPile = [];
    expect(resolveSampleTurn(s, undefined, NOW)).toEqual(resolveSampleTurn(s, undefined, NOW));
  });
});

describe("resolveSampleTurn", () => {
  it("入力の状態を変更しない", () => {
    const before = createInitialSampleBoardState();
    const snapshot = structuredClone(before);
    resolveSampleTurn(before, undefined, NOW);
    expect(before).toEqual(snapshot);
  });

  it("初期状態のまま進めると、進行中の列車が既定の移動先へ1ブロック進み、ターンが進む", () => {
    const { state, log } = resolveSampleTurn(createInitialSampleBoardState(), undefined, NOW);
    expect(state.trains[TRAIN_IDS.running]?.placement).toEqual({ where: "block", blockId: NODE_IDS.fwBlue2 });
    // 駅の本線から駅間ブロックへ（入庫ではなく本線側が既定）
    expect(state.trains[TRAIN_IDS.atStation]?.placement).toEqual({ where: "block", blockId: NODE_IDS.fwGreen2 });
    // 行き止まりの待避線では引き返し線が唯一の進行先
    expect(state.trains[TRAIN_IDS.holdingYellow]?.placement).toEqual({
      where: "block",
      blockId: NODE_IDS.bexleyGreenSiding,
    });
    // 全編成が進行なので回収は起きない
    expect(log.collections).toEqual([]);
    expect(state.turnState.turn).toBe(2);
  });

  it("停止に切り替えた普通列車が待機乗客を回収する（緑・青は山札ドロー、黄色は列車に保持）", () => {
    const s = createInitialSampleBoardState();
    s.trains[TRAIN_IDS.atStation]!.control.motion = "stop";
    s.trains[TRAIN_IDS.holdingYellow]!.control.motion = "stop";
    const { state, log } = resolveSampleTurn(s, undefined, NOW);
    expect(log.collections).toEqual([
      {
        turn: 1,
        trainId: TRAIN_IDS.atStation,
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

  describe("回収する色は停車したホームの路線で決まる（07 4章、TBD-09）", () => {
    /** 列車 trainId をブロック blockId に置いて停止させる。 */
<<<<<<< HEAD:src/shared/engine/resolveSampleTurn.test.ts
    const stopAt = (s: GameState, trainId: string, blockId: string) => {
      s.trains[trainId]!.placement = { where: "block", blockId };
      s.trains[trainId]!.control = { motion: "stop", selectedEdgeId: null };
    };
    /** 列車 trainId をブロック blockId に置いて停止させ、1ターン解決した結果を返す。 */
    const collectAt = (s: GameState, trainId: string, blockId: string) => {
=======
    const stopAt = (s: GameState, trainId: TrainId, blockId: NodeId) => {
      s.trains[trainId]!.placement = { where: "block", blockId };
      s.trains[trainId]!.control = { motion: "stop", selectedEdgeId: null };
    };
    /** ウィスターブルヒースの待機乗客を waiting にし、列車 trainId を blockId で停止させて1ターン解決する。 */
    const collectAt = (waiting: PassengerCounts, trainId: TrainId, blockId: NodeId, setup?: (s: GameState) => void) => {
      const s = createInitialSampleBoardState();
      s.board.stations[STATION_IDS.wisterbullHeath]!.waiting = waiting;
      setup?.(s);
>>>>>>> 919a194b74121af0baa0db2de96aeef26f3d9820:src/client/mocks/resolveSampleTurn.test.ts
      stopAt(s, trainId, blockId);
      return resolveSampleTurn(s, undefined, NOW);
    };

<<<<<<< HEAD:src/shared/engine/resolveSampleTurn.test.ts
    it("緑線のホームでは青の客を回収せず、駅に残す", () => {
      const s = createInitialSampleBoardState();
      s.board.stations[STATION_IDS.wisterbullHeath]!.waiting = { green: 1, blue: 1, yellow: 0 };
      const { state, log } = collectAt(s, TRAIN_IDS.atStation, NODE_IDS.wisterGreen);
      expect(log.collections.map((c) => c.collected)).toEqual([{ green: 1, blue: 0, yellow: 0 }]);
      expect(state.board.stations[STATION_IDS.wisterbullHeath]?.waiting.blue).toBeGreaterThanOrEqual(1);
    });

    it("A社の駅では、B社へ向かう青線のホームで黄色を回収する", () => {
      const s = createInitialSampleBoardState();
      s.board.stations[STATION_IDS.wisterbullHeath]!.waiting = { green: 1, blue: 1, yellow: 1 };
      const { state, log } = collectAt(s, TRAIN_IDS.atStation, NODE_IDS.wisterBlue);
=======
    it("緑線のホームでは緑だけを回収し、青の客は回収直後の駅に残る（青の山札も引かない）", () => {
      const { state, log, stages } = collectAt({ green: 1, blue: 1, yellow: 0 }, TRAIN_IDS.atStation, NODE_IDS.wisterGreen);
      expect(log.collections.map((c) => c.collected)).toEqual([{ green: 1, blue: 0, yellow: 0 }]);
      expect(stages.afterCollect.board.stations[STATION_IDS.wisterbullHeath]?.waiting).toEqual({
        green: 0,
        blue: 1,
        yellow: 0,
      });
      expect(state.decks.A.blue.discardPile).toHaveLength(0);
    });

    it("A社の駅では、B社へ向かう青線のホームで黄色を回収する", () => {
      const { state, log } = collectAt({ green: 1, blue: 1, yellow: 1 }, TRAIN_IDS.atStation, NODE_IDS.wisterBlue);
>>>>>>> 919a194b74121af0baa0db2de96aeef26f3d9820:src/client/mocks/resolveSampleTurn.test.ts
      expect(log.collections.map((c) => c.collected)).toEqual([{ green: 0, blue: 1, yellow: 1 }]);
      const t2 = state.trains[TRAIN_IDS.atStation];
      expect(t2?.kind === "local" && t2.yellowPassengers).toBe(1);
    });

    it("A社の駅では、緑線のホームで黄色を回収しない", () => {
<<<<<<< HEAD:src/shared/engine/resolveSampleTurn.test.ts
      const s = createInitialSampleBoardState();
      s.board.stations[STATION_IDS.wisterbullHeath]!.waiting = { green: 0, blue: 0, yellow: 1 };
      const { state, log } = collectAt(s, TRAIN_IDS.atStation, NODE_IDS.wisterGreen);
=======
      const { state, log } = collectAt({ green: 0, blue: 0, yellow: 1 }, TRAIN_IDS.atStation, NODE_IDS.wisterGreen);
>>>>>>> 919a194b74121af0baa0db2de96aeef26f3d9820:src/client/mocks/resolveSampleTurn.test.ts
      expect(log.collections).toEqual([]);
      const t2 = state.trains[TRAIN_IDS.atStation];
      expect(t2?.kind === "local" && t2.yellowPassengers).toBe(0);
    });

    it("同じ駅の緑線と青線の列車は、それぞれ自分の路線の色を回収する", () => {
<<<<<<< HEAD:src/shared/engine/resolveSampleTurn.test.ts
      const s = createInitialSampleBoardState();
      s.board.stations[STATION_IDS.wisterbullHeath]!.waiting = { green: 1, blue: 1, yellow: 0 };
      stopAt(s, TRAIN_IDS.running, NODE_IDS.wisterBlue);
      const { log } = collectAt(s, TRAIN_IDS.atStation, NODE_IDS.wisterGreen);
=======
      const { log } = collectAt({ green: 1, blue: 1, yellow: 0 }, TRAIN_IDS.atStation, NODE_IDS.wisterGreen, (s) =>
        stopAt(s, TRAIN_IDS.running, NODE_IDS.wisterBlue),
      );
>>>>>>> 919a194b74121af0baa0db2de96aeef26f3d9820:src/client/mocks/resolveSampleTurn.test.ts
      const byTrain = Object.fromEntries(log.collections.map((c) => [c.trainId, c.collected]));
      expect(byTrain).toEqual({
        [TRAIN_IDS.atStation]: { green: 1, blue: 0, yellow: 0 },
        [TRAIN_IDS.running]: { green: 0, blue: 1, yellow: 0 },
      });
    });
  });

  it("前の列車が空けたブロックへ後続列車が同じターンに進める", () => {
    const s = createInitialSampleBoardState();
    // A-T2 を駅間B2（A-T1 の前）へ置く。両方とも進行 → A-T2 はウィスターブルヒース青線へ、A-T1 は B2 へ
    s.trains[TRAIN_IDS.atStation]!.placement = { where: "block", blockId: NODE_IDS.fwBlue2 };
    const { state, log } = resolveSampleTurn(s, undefined, NOW);
    expect(state.trains[TRAIN_IDS.atStation]?.placement).toEqual({ where: "block", blockId: NODE_IDS.wisterBlue });
    expect(state.trains[TRAIN_IDS.running]?.placement).toEqual({ where: "block", blockId: NODE_IDS.fwBlue2 });
    expect(log.penaltyEvents.filter((e) => e.kind === "blockedAhead")).toHaveLength(0);
  });

  it("移動先がふさがっている列車は進めず、閉塞の減点が入り、次ターンは停止に切り替わる", () => {
    const s = createInitialSampleBoardState();
    const t2 = s.trains[TRAIN_IDS.atStation]!;
    t2.placement = { where: "block", blockId: NODE_IDS.fwBlue2 };
    t2.control.motion = "stop";
    const { state, log } = resolveSampleTurn(s, undefined, NOW);
    const t1 = state.trains[TRAIN_IDS.running];
    expect(t1?.placement).toEqual({ where: "block", blockId: NODE_IDS.fwBlue1 });
    expect(t1?.control.motion).toBe("stop");
    expect(log.penaltyEvents.filter((e) => e.kind === "blockedAhead")).toHaveLength(1);
    expect(state.score.teamTotal).toBeGreaterThanOrEqual(1);
  });

  it("閉塞で停止に切り替わった列車は、そのターンには乗客を回収しない（TBD-13 の仮の扱い）", () => {
    const s = createInitialSampleBoardState();
    // 駅にいる A-T2 の前（駅間G2）を停止中の A-T1 でふさぎ、進行の A-T2 を閉塞させる
    const t1 = s.trains[TRAIN_IDS.running]!;
    t1.placement = { where: "block", blockId: NODE_IDS.fwGreen2 };
    t1.control.motion = "stop";
    const t2 = s.trains[TRAIN_IDS.atStation]!;
    const toSection = getMoveOptions(s.board, t2).find((e) => e.to === NODE_IDS.fwGreen2)!;
    t2.control.selectedEdgeId = toSection.id;
    const { state, log } = resolveSampleTurn(s, undefined, NOW);
    expect(state.trains[TRAIN_IDS.atStation]?.control.motion).toBe("stop");
    expect(log.collections.some((c) => c.trainId === TRAIN_IDS.atStation)).toBe(false);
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

  it("入庫した編成は出庫予約なし（停止）で格納される", () => {
    const s = createInitialSampleBoardState();
    const t2 = s.trains[TRAIN_IDS.atStation]!;
    const entryEdge = getMoveOptions(s.board, t2).find((e) => e.kind === "entry")!;
    t2.control.selectedEdgeId = entryEdge.id;
    const { state } = resolveSampleTurn(s, undefined, NOW);
    expect(state.trains[TRAIN_IDS.atStation]?.placement).toEqual({ where: "facility", facilityId: NODE_IDS.depot });
    expect(state.trains[TRAIN_IDS.atStation]?.control.motion).toBe("stop");
  });

  it("車両基地の出庫予約で出庫でき、盤面に出た列車は進行になり、予約は解除される", () => {
    const s = createInitialSampleBoardState();
    const depot = depotOf(s);
    depot.exitReservation = getExitOptions(s.board, depot).find((e) => e.to === NODE_IDS.wisterBlue)!.id;
    const { state } = resolveSampleTurn(s, undefined, NOW);
    expect(state.trains[TRAIN_IDS.inDepot]?.placement).toEqual({ where: "block", blockId: NODE_IDS.wisterBlue });
    expect(state.trains[TRAIN_IDS.inDepot]?.control).toEqual({ motion: "go", selectedEdgeId: null });
    const after = depotOf(state);
    expect(after.storedTrainIds).toEqual([]);
    expect(after.exitReservation).toBeNull();
  });

  it("出庫は先に入庫した編成から行う", () => {
    const s = createInitialSampleBoardState();
    const depot = depotOf(s);
    // A-T2 を後から入庫した編成として格納する
    s.trains[TRAIN_IDS.atStation]!.placement = { where: "facility", facilityId: NODE_IDS.depot };
    depot.storedTrainIds.push(TRAIN_IDS.atStation);
    depot.exitReservation = getExitOptions(s.board, depot).find((e) => e.to === NODE_IDS.wisterBlue)!.id;
    const { state } = resolveSampleTurn(s, undefined, NOW);
    expect(state.trains[TRAIN_IDS.inDepot]?.placement.where).toBe("block");
    expect(depotOf(state).storedTrainIds).toEqual([TRAIN_IDS.atStation]);
  });

  it("出庫先が空かなければ、編成を格納したまま閉塞の減点を加えて予約を解除する", () => {
    const s = createInitialSampleBoardState();
    const depot = depotOf(s);
    // 出庫先（ウィスターブルヒース青線）に停止中の列車を置く
    const t2 = s.trains[TRAIN_IDS.atStation]!;
    t2.placement = { where: "block", blockId: NODE_IDS.wisterBlue };
    t2.control.motion = "stop";
    depot.exitReservation = getExitOptions(s.board, depot).find((e) => e.to === NODE_IDS.wisterBlue)!.id;
    const { state, log } = resolveSampleTurn(s, undefined, NOW);
    expect(state.trains[TRAIN_IDS.inDepot]?.placement).toEqual({ where: "facility", facilityId: NODE_IDS.depot });
    expect(depotOf(state).exitReservation).toBeNull();
    const blocked = log.penaltyEvents.filter((e) => e.kind === "blockedAhead");
    expect(blocked).toEqual([expect.objectContaining({ company: "A", trainId: TRAIN_IDS.inDepot, nodeId: NODE_IDS.depot })]);
  });

  it("占有中の出庫先も予約でき、先行列車が空ければ同じターンに出庫できる", () => {
    const s = createInitialSampleBoardState();
    const depot = depotOf(s);
    // 出庫先（ウィスターブルヒース青線）に進行中の列車を置く → 先に進んで空く
    s.trains[TRAIN_IDS.atStation]!.placement = { where: "block", blockId: NODE_IDS.wisterBlue };
    depot.exitReservation = getExitOptions(s.board, depot).find((e) => e.to === NODE_IDS.wisterBlue)!.id;
    const { state, log } = resolveSampleTurn(s, undefined, NOW);
    expect(state.trains[TRAIN_IDS.inDepot]?.placement).toEqual({ where: "block", blockId: NODE_IDS.wisterBlue });
    expect(log.penaltyEvents.filter((e) => e.kind === "blockedAhead")).toHaveLength(0);
  });

  it("貨物列車は車両基地へ入庫できない", () => {
    const s = createInitialSampleBoardState();
    const base = s.trains[TRAIN_IDS.atStation]!;
    const freight: Train = {
      id: "A-F1",
      kind: "freight",
      owner: "A",
      placement: base.placement,
      control: { motion: "go", selectedEdgeId: null },
      originId: "PORT",
      destinationId: "MOUNTAIN",
      spawnedTurn: 1,
      deliveredTurn: null,
    };
    expect(getMoveOptions(s.board, base).some((e) => e.kind === "entry")).toBe(true);
    expect(getMoveOptions(s.board, freight).some((e) => e.kind === "entry")).toBe(false);
  });

  it("駅の待機乗客は最大旅客待機数を超えず、あふれた分は減点される", () => {
    const s = createInitialSampleBoardState();
    const wister = s.board.stations[STATION_IDS.wisterbullHeath]!;
    wister.waiting = { green: 1, blue: 1, yellow: 0 }; // 満員（最大2）
    s.trains[TRAIN_IDS.atStation]!.placement = { where: "block", blockId: NODE_IDS.fwGreen1 };
    let state = s;
    for (let i = 0; i < 10; i++) state = resolveSampleTurn(state, undefined, NOW).state;
    for (const station of Object.values(state.board.stations)) {
      expect(getTotalPassengers(station.waiting)).toBeLessThanOrEqual(station.capacity);
    }
    expect(state.score.byCompany.A.counts.overCapacity).toBeGreaterThan(0);
  });
});
