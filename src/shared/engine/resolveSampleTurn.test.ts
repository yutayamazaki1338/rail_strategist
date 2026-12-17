import { describe, expect, it } from "vitest";
import type { DepotNode, FacilityNode, NodeId, TerminalGarageNode, TrainId } from "../types/board";
import {
  buildExitReservation,
  canExitFacility,
  createEmptyExitReservation,
  getFacilityExitLimit,
  listExitReservation,
} from "../types/board";
import type { GameState } from "../types/game";
import { TOTAL_TURNS } from "../types/game";
import type { PassengerCounts } from "../types/passenger";
import { getTotalPassengers } from "../types/passenger";
import type { Train } from "../types/train";
import { NODE_IDS, STATION_IDS, TRAIN_IDS, createInitialSampleBoardState } from "../fixtures/sampleBoardState";
import { createPresetGameState } from "./createPresetGameState";
import { SAMPLE_PENALTY_VALUES, getExitOptions, getMoveOptions, resolveSampleTurn } from "./resolveSampleTurn";
import { loadPreset } from "../../server/engine/loadPreset";

const NOW = 0;

/** 拠点から指定ブロックへの出庫を予約した出庫予約。 */
function reserveTo(state: GameState, depot: DepotNode, blockId: NodeId) {
  return buildExitReservation(state.board, [getExitOptions(state.board, depot).find((e) => e.to === blockId)!.id]);
}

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
    const stopAt = (s: GameState, trainId: TrainId, blockId: NodeId) => {
      s.trains[trainId]!.placement = { where: "block", blockId };
      s.trains[trainId]!.control = { motion: "stop", selectedEdgeId: null };
    };
    /** ウィスターブルヒースの待機乗客を waiting にし、列車 trainId を blockId で停止させて1ターン解決する。 */
    const collectAt = (waiting: PassengerCounts, trainId: TrainId, blockId: NodeId, setup?: (s: GameState) => void) => {
      const s = createInitialSampleBoardState();
      s.board.stations[STATION_IDS.wisterbullHeath]!.waiting = waiting;
      setup?.(s);
      stopAt(s, trainId, blockId);
      return resolveSampleTurn(s, undefined, NOW);
    };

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
      expect(log.collections.map((c) => c.collected)).toEqual([{ green: 0, blue: 1, yellow: 1 }]);
      const t2 = state.trains[TRAIN_IDS.atStation];
      expect(t2?.kind === "local" && t2.yellowPassengers).toBe(1);
    });

    it("A社の駅では、緑線のホームで黄色を回収しない", () => {
      const { state, log } = collectAt({ green: 0, blue: 0, yellow: 1 }, TRAIN_IDS.atStation, NODE_IDS.wisterGreen);
      expect(log.collections).toEqual([]);
      const t2 = state.trains[TRAIN_IDS.atStation];
      expect(t2?.kind === "local" && t2.yellowPassengers).toBe(0);
    });

    it("同じ駅の緑線と青線の列車は、それぞれ自分の路線の色を回収する", () => {
      const { log } = collectAt({ green: 1, blue: 1, yellow: 0 }, TRAIN_IDS.atStation, NODE_IDS.wisterGreen, (s) =>
        stopAt(s, TRAIN_IDS.running, NODE_IDS.wisterBlue),
      );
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
    depot.exitReservation = reserveTo(s, depot, NODE_IDS.wisterBlue);
    const { state } = resolveSampleTurn(s, undefined, NOW);
    expect(state.trains[TRAIN_IDS.inDepot]?.placement).toEqual({ where: "block", blockId: NODE_IDS.wisterBlue });
    expect(state.trains[TRAIN_IDS.inDepot]?.control).toEqual({ motion: "go", selectedEdgeId: null });
    const after = depotOf(state);
    expect(after.storedTrainIds).toEqual([]);
    expect(after.exitReservation).toEqual(createEmptyExitReservation());
  });

  it("出庫は先に入庫した編成から行う", () => {
    const s = createInitialSampleBoardState();
    const depot = depotOf(s);
    // A-T2 を後から入庫した編成として格納する
    s.trains[TRAIN_IDS.atStation]!.placement = { where: "facility", facilityId: NODE_IDS.depot };
    depot.storedTrainIds.push(TRAIN_IDS.atStation);
    depot.exitReservation = reserveTo(s, depot, NODE_IDS.wisterBlue);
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
    depot.exitReservation = reserveTo(s, depot, NODE_IDS.wisterBlue);
    const { state, log } = resolveSampleTurn(s, undefined, NOW);
    expect(state.trains[TRAIN_IDS.inDepot]?.placement).toEqual({ where: "facility", facilityId: NODE_IDS.depot });
    expect(depotOf(state).exitReservation).toEqual(createEmptyExitReservation());
    const blocked = log.penaltyEvents.filter((e) => e.kind === "blockedAhead");
    expect(blocked).toEqual([expect.objectContaining({ company: "A", trainId: TRAIN_IDS.inDepot, nodeId: NODE_IDS.depot })]);
  });

  it("占有中の出庫先も予約でき、先行列車が空ければ同じターンに出庫できる", () => {
    const s = createInitialSampleBoardState();
    const depot = depotOf(s);
    // 出庫先（ウィスターブルヒース青線）に進行中の列車を置く → 先に進んで空く
    s.trains[TRAIN_IDS.atStation]!.placement = { where: "block", blockId: NODE_IDS.wisterBlue };
    depot.exitReservation = reserveTo(s, depot, NODE_IDS.wisterBlue);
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

describe("プリセットの設定の反映", () => {
  const turnDraws = (log: { spawns: { reason: string; company: string }[] }, company: string) =>
    log.spawns.filter((sp) => sp.reason === "turn" && sp.company === company).length;

  it("通常ドロー枚数を指定すると、その枚数だけ毎ターン引く", () => {
    for (const draws of [0, 1, 3]) {
      const { log } = resolveSampleTurn(createInitialSampleBoardState(NOW), undefined, NOW, draws);
      // チュートリアル盤面の山札は A社の駅だけなので、A社で確かめる
      expect(turnDraws(log, "A")).toBe(draws);
    }
  });

  it("通常ドロー枚数を省略すると既定の2枚を引き、明示した場合と同じ結果になる", () => {
    const s = createInitialSampleBoardState(NOW);
    const { log } = resolveSampleTurn(s, undefined, NOW);
    expect(turnDraws(log, "A")).toBe(2);
    expect(resolveSampleTurn(s, SAMPLE_PENALTY_VALUES, NOW, 2)).toEqual(resolveSampleTurn(s, undefined, NOW));
  });

  it("減点値の指定が減点イベントと会社別・チームの集計に反映される", () => {
    const blocked = (values?: typeof SAMPLE_PENALTY_VALUES) => {
      const s = createInitialSampleBoardState(NOW);
      const t2 = s.trains[TRAIN_IDS.atStation]!;
      t2.placement = { where: "block", blockId: NODE_IDS.fwBlue2 };
      t2.control.motion = "stop";
      return resolveSampleTurn(s, values, NOW);
    };
    const base = blocked();
    const tripled = blocked({ ...SAMPLE_PENALTY_VALUES, blockedAhead: 3 });

    const event = (r: ReturnType<typeof blocked>) => r.log.penaltyEvents.find((e) => e.kind === "blockedAhead")!;
    expect(event(base).points).toBe(1);
    expect(event(tripled)).toMatchObject({ count: 1, points: 3 });
    expect(tripled.state.score.byCompany.A.points.blockedAhead).toBe(3);
    expect(tripled.state.score.teamTotal - base.state.score.teamTotal).toBe(2);
  });

  it("減点値 0 を指定すると、減点イベントは記録されるが点数は加算されない", () => {
    const s = createInitialSampleBoardState(NOW);
    const t2 = s.trains[TRAIN_IDS.atStation]!;
    t2.placement = { where: "block", blockId: NODE_IDS.fwBlue2 };
    t2.control.motion = "stop";
    const { log, state } = resolveSampleTurn(s, { ...SAMPLE_PENALTY_VALUES, blockedAhead: 0 }, NOW);
    expect(log.penaltyEvents.find((e) => e.kind === "blockedAhead")).toMatchObject({ count: 1, points: 0 });
    expect(state.score.byCompany.A.counts.blockedAhead).toBe(1);
    expect(state.score.byCompany.A.points.blockedAhead).toBe(0);
  });
});

/** 通常プリセット（検証済み）。全盤面の初期状態を作るのに使う。 */
const preset = loadPreset();

describe("車両基地への入庫は編成の所有会社の基地に限る（docs/17 2章）", () => {
  /** 全盤面の初期状態で、基地の編成を指定のブロックへ進行状態で置く。 */
  function stateWith(placements: Record<TrainId, NodeId>): GameState {
    const state = createPresetGameState(preset, { gameId: "g", now: NOW, seed: 1, mode: "multi" });
    for (const [trainId, blockId] of Object.entries(placements)) {
      const train = state.trains[trainId]!;
      const depot = state.board.nodes[`${train.owner}-DEPOT`] as DepotNode;
      depot.storedTrainIds = depot.storedTrainIds.filter((id) => id !== trainId);
      train.placement = { where: "block", blockId };
      train.control = { motion: "go", selectedEdgeId: null };
    }
    return state;
  }

  const depotEdge = (state: GameState, trainId: TrainId, depotId: NodeId) =>
    getMoveOptions(state.board, state.trains[trainId]!).find((e) => e.kind === "entry" && e.to === depotId);

  it("B社の基地へ入れるのはB社所有の編成だけで、A社所有の編成は直通後も候補から外れる", () => {
    const state = stateWith({ "A-L01": "B-GRE-B", "B-L01": "B-GE-G1" });
    expect(depotEdge(state, "A-L01", "B-DEPOT")).toBeUndefined();
    expect(depotEdge(state, "B-L01", "B-DEPOT")).toBeDefined();
  });

  it("A社の基地へ入れるのはA社所有の編成だけで、B社所有の編成はA社の区間でも候補から外れる", () => {
    const state = stateWith({ "A-L01": "A-WIS-G", "B-L01": "A-FW-B2" });
    expect(depotEdge(state, "B-L01", "A-DEPOT")).toBeUndefined();
    expect(depotEdge(state, "A-L01", "A-DEPOT")).toBeDefined();
  });

  it("自社の基地へ入庫すると格納され、他社所有の編成が他社の基地へ進む指示は既定の移動先に置き換わる", () => {
    const state = stateWith({ "A-L01": "A-WIS-G" });
    const edge = depotEdge(state, "A-L01", "A-DEPOT")!;
    state.trains["A-L01"]!.control = { motion: "go", selectedEdgeId: edge.id };
    const { state: next } = resolveSampleTurn(state, undefined, NOW);
    expect(next.trains["A-L01"]!.placement).toEqual({ where: "facility", facilityId: "A-DEPOT" });
    expect((next.board.nodes["A-DEPOT"] as DepotNode).storedTrainIds).toContain("A-L01");

    // B社所有の編成が A社の基地への入庫エッジを指定しても、移動候補にないので既定の移動先へ進む
    const foreign = stateWith({ "B-L01": "A-WIS-G" });
    foreign.trains["B-L01"]!.control = { motion: "go", selectedEdgeId: edge.id };
    const result = resolveSampleTurn(foreign, undefined, NOW).state;
    expect(result.trains["B-L01"]!.placement.where).toBe("block");
    expect((result.board.nodes["A-DEPOT"] as DepotNode).storedTrainIds).not.toContain("B-L01");
  });

  it("王宮列車は所有会社を問わず、到着した車両基地で盤面から消える", () => {
    const state = stateWith({ "A-L01": "B-GRE-B" });
    state.trains["R-01"] = {
      id: "R-01",
      kind: "royal",
      owner: "special",
      placement: { where: "block", blockId: "B-GRE-B" },
      control: { motion: "go", selectedEdgeId: null },
    };
    delete state.trains["A-L01"];
    const edge = depotEdge(state, "R-01", "B-DEPOT");
    expect(edge).toBeDefined();
    state.trains["R-01"]!.control = { motion: "go", selectedEdgeId: edge!.id };
    const { state: next } = resolveSampleTurn(state, undefined, NOW);
    expect(next.trains["R-01"]!.placement).toEqual({ where: "offBoard" });
  });
});

describe("車両基地・終点車庫の出庫の解決（docs/17 3章）", () => {
  const GREEN = "A-FW-G2"; // A社車両基地の緑線の出庫先（駅間ブロック）
  const BLUE = "A-WIS-B"; // 青線の出庫先（ウィスターブルヒースの青線本線）

  const fullState = (): GameState => createPresetGameState(preset, { gameId: "g", now: NOW, seed: 1, mode: "multi" });
  const depotNode = (s: GameState, id = "A-DEPOT") => s.board.nodes[id] as DepotNode;
  const exitEdgeId = (depotId: NodeId, blockId: NodeId) => `E-OUT-${depotId}-${blockId}`;

  /** 基地の出庫を、指定した出庫先ブロックについて予約する。 */
  function reserve(s: GameState, blockIds: NodeId[], depotId = "A-DEPOT"): void {
    depotNode(s, depotId).exitReservation = buildExitReservation(
      s.board,
      blockIds.map((b) => exitEdgeId(depotId, b)),
    );
  }

  /** 基地の編成をブロックへ置く（停止中、または進行中）。 */
  function putOnBlock(s: GameState, trainId: TrainId, blockId: NodeId, motion: "go" | "stop"): void {
    const train = s.trains[trainId]!;
    const depot = depotNode(s, `${train.owner}-DEPOT`);
    depot.storedTrainIds = depot.storedTrainIds.filter((id) => id !== trainId);
    train.placement = { where: "block", blockId };
    train.control = { motion, selectedEdgeId: null };
  }

  /** 基地の在庫を指定の編成だけにする（他の編成は盤面から取り除く）。 */
  function keepStock(s: GameState, trainIds: TrainId[]): void {
    const depot = depotNode(s);
    for (const id of depot.storedTrainIds) if (!trainIds.includes(id)) delete s.trains[id];
    depot.storedTrainIds = [...trainIds];
  }

  const blockedEvents = (r: ReturnType<typeof resolveSampleTurn>) => r.log.penaltyEvents.filter((e) => e.kind === "blockedAhead");
  const placementOf = (r: ReturnType<typeof resolveSampleTurn>, id: TrainId) => r.state.trains[id]!.placement;

  it("在庫が2編成以上あり両方向が空いていれば、異なる2編成が緑線・青線へ1編成ずつ出庫する", () => {
    const s = fullState();
    reserve(s, [GREEN, BLUE]);
    const r = resolveSampleTurn(s, undefined, NOW);
    // 先に入庫した編成から、緑線・青線の順に割り当てる
    expect(placementOf(r, "A-L01")).toEqual({ where: "block", blockId: GREEN });
    expect(placementOf(r, "A-L02")).toEqual({ where: "block", blockId: BLUE });
    expect(r.state.trains["A-L01"]!.control).toEqual({ motion: "go", selectedEdgeId: null });
    const depot = depotNode(r.state);
    expect(depot.storedTrainIds).toHaveLength(13);
    expect(depot.storedTrainIds).not.toContain("A-L01");
    expect(depot.storedTrainIds).not.toContain("A-L02");
    expect(depot.exitsThisTurn).toBe(2);
    expect(depot.exitReservation).toEqual(createEmptyExitReservation());
    expect(blockedEvents(r)).toHaveLength(0);
  });

  it("片方向の出庫先が閉塞していれば、空いている方向だけ出庫する（青線だけ・緑線だけ）", () => {
    for (const [blocked, open] of [[GREEN, BLUE], [BLUE, GREEN]] as const) {
      const s = fullState();
      putOnBlock(s, "A-L03", blocked, "stop");
      reserve(s, [GREEN, BLUE]);
      const r = resolveSampleTurn(s, undefined, NOW);
      const exited = ["A-L01", "A-L02"].filter((id) => r.state.trains[id]!.placement.where === "block");
      expect(exited).toHaveLength(1);
      expect(placementOf(r, exited[0]!)).toEqual({ where: "block", blockId: open });
      // 閉塞した方向の編成は基地に残り、減点は1編成分
      expect(blockedEvents(r)).toEqual([expect.objectContaining({ company: "A", nodeId: "A-DEPOT" })]);
      // 基地15編成 − 先行列車として盤面へ置いた1編成 − 出庫した1編成
      expect(depotNode(r.state).storedTrainIds).toHaveLength(13);
      expect(depotNode(r.state).exitReservation).toEqual(createEmptyExitReservation());
    }
  });

  it("両方向とも閉塞していれば、どちらの編成も基地に残り、予約は解除される", () => {
    const s = fullState();
    putOnBlock(s, "A-L03", GREEN, "stop");
    putOnBlock(s, "A-L04", BLUE, "stop");
    reserve(s, [GREEN, BLUE]);
    const r = resolveSampleTurn(s, undefined, NOW);
    for (const id of ["A-L01", "A-L02"]) expect(placementOf(r, id)).toEqual({ where: "facility", facilityId: "A-DEPOT" });
    expect(depotNode(r.state).storedTrainIds.slice(0, 2)).toEqual(["A-L01", "A-L02"]);
    expect(blockedEvents(r).map((e) => e.trainId).sort()).toEqual(["A-L01", "A-L02"]);
    expect(depotNode(r.state).exitsThisTurn).toBe(0);
    expect(depotNode(r.state).exitReservation).toEqual(createEmptyExitReservation());
  });

  it("先行列車が同じターンに出庫先を空ければ、減点なしで出庫できる", () => {
    const s = fullState();
    putOnBlock(s, "A-L03", GREEN, "go"); // 進行中の先行列車
    reserve(s, [GREEN]);
    const r = resolveSampleTurn(s, undefined, NOW);
    expect(placementOf(r, "A-L01")).toEqual({ where: "block", blockId: GREEN });
    expect(placementOf(r, "A-L03")).not.toEqual({ where: "block", blockId: GREEN });
    expect(blockedEvents(r)).toHaveLength(0);
  });

  it("在庫1編成で両方向を予約しても出庫は1編成までで、緑線が空いていれば緑線へ出る", () => {
    const s = fullState();
    keepStock(s, ["A-L01"]);
    reserve(s, [GREEN, BLUE]);
    const r = resolveSampleTurn(s, undefined, NOW);
    expect(placementOf(r, "A-L01")).toEqual({ where: "block", blockId: GREEN });
    const onBoard = Object.values(r.state.trains).filter((t) => t.owner === "A" && t.placement.where === "block");
    expect(onBoard).toHaveLength(1);
    const depot = depotNode(r.state);
    // 在庫・盤面・予約が一致する
    expect(depot.storedTrainIds).toEqual([]);
    expect(depot.exitsThisTurn).toBe(1);
    expect(depot.exitReservation).toEqual(createEmptyExitReservation());
    expect(blockedEvents(r)).toHaveLength(0);
  });

  it("在庫1編成で緑線が閉塞していれば、同じ編成が青線へ出る（減点なし）", () => {
    const s = fullState();
    putOnBlock(s, "A-L03", GREEN, "stop");
    keepStock(s, ["A-L01"]);
    reserve(s, [GREEN, BLUE]);
    const r = resolveSampleTurn(s, undefined, NOW);
    expect(placementOf(r, "A-L01")).toEqual({ where: "block", blockId: BLUE });
    expect(depotNode(r.state).storedTrainIds).toEqual([]);
    expect(blockedEvents(r)).toHaveLength(0);
  });

  it("在庫1編成で両方向が閉塞していれば、基地に残り減点は1編成分だけ", () => {
    const s = fullState();
    putOnBlock(s, "A-L03", GREEN, "stop");
    putOnBlock(s, "A-L04", BLUE, "stop");
    keepStock(s, ["A-L01"]);
    reserve(s, [GREEN, BLUE]);
    const r = resolveSampleTurn(s, undefined, NOW);
    expect(placementOf(r, "A-L01")).toEqual({ where: "facility", facilityId: "A-DEPOT" });
    expect(depotNode(r.state).storedTrainIds).toEqual(["A-L01"]);
    expect(blockedEvents(r)).toHaveLength(1);
    expect(depotNode(r.state).exitReservation).toEqual(createEmptyExitReservation());
  });

  it("在庫が0の基地の予約は何も起こさず解除される", () => {
    const s = fullState();
    keepStock(s, []);
    reserve(s, [GREEN, BLUE]);
    const r = resolveSampleTurn(s, undefined, NOW);
    expect(depotNode(r.state).exitReservation).toEqual(createEmptyExitReservation());
    expect(blockedEvents(r)).toHaveLength(0);
  });

  it("出庫上限は車両基地が1ターン2編成、終点車庫と積み込み基地は1編成", () => {
    const s = fullState();
    const depot = depotNode(s);
    const garage = s.board.nodes["A-GARAGE"] as FacilityNode;
    const cargo = s.board.nodes["A-CARGO"] as FacilityNode;
    expect([depot, garage, cargo].map(getFacilityExitLimit)).toEqual([2, 1, 1]);
    expect(canExitFacility(depot)).toBe(true);
    depot.exitsThisTurn = 1;
    expect(canExitFacility(depot)).toBe(true);
    depot.exitsThisTurn = 2;
    expect(canExitFacility(depot)).toBe(false);
  });

  it("終点車庫は1ターンに1編成しか出庫できない（通常プリセットで格納済みの3編成を使い、両社とも第1ターンに出庫できる）", () => {
    for (const company of ["A", "B"] as const) {
      const s = fullState();
      const garageId = `${company}-GARAGE`;
      const garage = s.board.nodes[garageId] as TerminalGarageNode;
      const own = [`${company}-L16`, `${company}-L17`, `${company}-L18`];
      expect(s.turnState.turn).toBe(1);
      expect(garage.storedTrainIds).toEqual(own);
      // 終点車庫は出庫できる方向が1つで、同じ方向へ2件は予約できない
      const exits = getExitOptions(s.board, garage);
      expect(new Set(exits.map((e) => e.line)).size).toBe(1);
      garage.exitReservation = buildExitReservation(s.board, [exits[0]!.id, exits[1]!.id]);
      expect(listExitReservation(garage.exitReservation)).toHaveLength(1);
      const r = resolveSampleTurn(s, undefined, NOW);
      const after = r.state.board.nodes[garageId] as TerminalGarageNode;
      expect(after.storedTrainIds).toEqual(own.slice(1));
      expect(placementOf(r, own[0]!)).toEqual({ where: "block", blockId: exits[1]!.to });
      expect(after.exitsThisTurn).toBe(1);
      expect(blockedEvents(r)).toHaveLength(0);
    }
  });
});

describe("特殊列車の発車の解決（docs/17 4章の暫定仕様）", () => {
  const stateAtTurn = (turn: number): GameState => {
    const s = createPresetGameState(preset, { gameId: "g", now: NOW, seed: 1, mode: "multi" });
    s.turnState.turn = turn;
    return s;
  };

  it("第4ターンの解決で第5ターンの貨物列車が発車し、発車の出来事と次回予定を返す", () => {
    const before = stateAtTurn(4);
    const snapshot = structuredClone(before);
    const r = resolveSampleTurn(before, undefined, NOW);
    expect(before).toEqual(snapshot); // 入力は変更しない
    expect(r.state.turnState.turn).toBe(5);
    expect(Object.keys(r.state.trains).filter((id) => id.startsWith("F-"))).toEqual(["F-01", "F-02"]);
    expect(r.state.countdowns).toEqual([
      { kind: "freight", nextTurn: 15 },
      { kind: "royal", nextTurn: 10 },
    ]);
    const spawn = r.messages.filter((m) => m.step === "spawn" && m.text.startsWith("F-"));
    expect(spawn.map((m) => m.text.split("：")[0])).toEqual(["F-01", "F-02", "F-01"]); // 発生2件＋出庫1件
    // 途中経過（移動後・回収後）には、まだ発車した列車はいない
    expect(r.stages.afterMove.trains["F-01"]).toBeUndefined();
    expect(r.stages.afterCollect.trains["F-01"]).toBeUndefined();
  });

  it("第3ターンの解決では発車せず、予定は残る", () => {
    const r = resolveSampleTurn(stateAtTurn(3), undefined, NOW);
    expect(Object.keys(r.state.trains).some((id) => id.startsWith("F-") || id.startsWith("R-"))).toBe(false);
    expect(r.state.specialSchedule!.freight).toHaveLength(2);
    expect(r.state.countdowns[0]).toEqual({ kind: "freight", nextTurn: 5 });
  });

  it("特殊列車の予定を持たない状態（チュートリアルなど）は、次回予定も列車も変わらない", () => {
    const s = createInitialSampleBoardState(NOW);
    const r = resolveSampleTurn(s, undefined, NOW);
    expect(r.state.countdowns).toEqual(s.countdowns);
    expect(Object.keys(r.state.trains)).toEqual(Object.keys(s.trains));
  });

  it("最終ターン（第50ターン）の解決では新しい発車をしない", () => {
    const s = stateAtTurn(TOTAL_TURNS);
    const r = resolveSampleTurn(s, undefined, NOW);
    expect(r.state.status).toBe("finished");
    expect(Object.keys(r.state.trains)).toHaveLength(36);
  });
});

describe("回収ドローと黄色の輸送控除（Issue #20）", () => {
  /** 通常プリセットの全盤面。待機乗客は空にして、テストで置いた乗客だけにする。 */
  const fullState = (): GameState => {
    const s = createPresetGameState(preset, { gameId: "g", now: NOW, seed: 1, mode: "multi" });
    for (const station of Object.values(s.board.stations)) station.waiting = { green: 0, blue: 0, yellow: 0 };
    return s;
  };

  /** 基地の編成 trainId を blockId に置く。 */
  const place = (s: GameState, trainId: TrainId, blockId: NodeId, motion: "go" | "stop", yellow = 0) => {
    const train = s.trains[trainId]!;
    const depot = s.board.nodes[`${train.owner}-DEPOT`] as DepotNode;
    depot.storedTrainIds = depot.storedTrainIds.filter((id) => id !== trainId);
    train.placement = { where: "block", blockId };
    train.control = { motion, selectedEdgeId: null };
    if (train.kind === "local") train.yellowPassengers = yellow;
  };

  /** 通常ドローを0枚にして1ターン解決する（回収・受け渡しのドローだけを確かめる）。 */
  const resolve = (s: GameState) => resolveSampleTurn(s, undefined, NOW, 0);
  const drawn = (state: GameState, company: "A" | "B", deck: "green" | "blue" | "yellow") =>
    state.decks[company][deck].discardPile.length;
  const reasons = (log: { spawns: { reason: string; company: string }[] }, reason: string, company: string) =>
    log.spawns.filter((sp) => sp.reason === reason && sp.company === company).length;

  describe("緑・青の回収ドロー", () => {
    it("複数の駅・編成で回収しても、会社ごとに緑・青それぞれ1枚だけ引く（人数分ではない）", () => {
      const s = fullState();
      s.board.stations["A-ST-WISTER"]!.waiting = { green: 1, blue: 1, yellow: 0 };
      s.board.stations["A-ST-ASH"]!.waiting = { green: 1, blue: 0, yellow: 0 };
      s.board.stations["B-ST-GREY"]!.waiting = { green: 1, blue: 0, yellow: 0 };
      place(s, "A-L01", "A-WIS-G", "stop");
      place(s, "A-L02", "A-ASH-G", "stop");
      place(s, "A-L03", "A-WIS-B", "stop");
      place(s, "B-L01", "B-GRE-G", "stop");
      const { state, log } = resolve(s);
      expect(log.collections).toHaveLength(4);
      expect([drawn(state, "A", "green"), drawn(state, "A", "blue")]).toEqual([1, 1]);
      expect([drawn(state, "B", "green"), drawn(state, "B", "blue")]).toEqual([1, 0]);
      expect(reasons(log, "collected", "A")).toBe(2);
      expect(reasons(log, "collected", "B")).toBe(1);
    });

    it("回収が0人の色は引かず、黄色だけの回収からはドローしない", () => {
      const s = fullState();
      s.board.stations["A-ST-WISTER"]!.waiting = { green: 0, blue: 0, yellow: 1 };
      place(s, "A-L01", "A-WIS-B", "stop");
      const { state, log } = resolve(s);
      expect(log.collections.map((c) => c.collected)).toEqual([{ green: 0, blue: 0, yellow: 1 }]);
      expect([drawn(state, "A", "green"), drawn(state, "A", "blue"), drawn(state, "A", "yellow")]).toEqual([0, 0, 0]);
      expect(reasons(log, "collected", "A")).toBe(0);
    });
  });

  describe("黄色の輸送（直通境界への進入）", () => {
    it("相手管轄の境界へ進入した時点で受け渡し、受け取る側は人数分を同じターンに引き、輸送完了人数が増える", () => {
      const s = fullState();
      place(s, "A-L01", "A-BEX-B-MAIN", "go", 2);
      const { state, log } = resolve(s);
      expect(log.handovers).toEqual([{ turn: 1, trainId: "A-L01", receiver: "B", passengers: 2 }]);
      expect(state.trains["A-L01"]!.placement).toEqual({ where: "block", blockId: "X-BORDER-B" });
      expect((state.trains["A-L01"] as { yellowPassengers: number }).yellowPassengers).toBe(0);
      expect(state.score.yellowTransported).toBe(2);
      expect(drawn(state, "B", "yellow")).toBe(2);
      expect(drawn(state, "A", "yellow")).toBe(0);
      // 同じターンに受け取り側の駅へ黄色の乗客が発生する
      expect(reasons(log, "received", "B")).toBe(2);
    });

    it("境界の先が閉塞して同じ境界に留まる編成は、再び受け渡さず輸送完了人数も増えない", () => {
      const s = fullState();
      place(s, "A-L01", "X-BORDER-B", "go", 1);
      place(s, "B-L01", "B-LAR-B-MAIN", "stop");
      place(s, "B-L02", "B-LAR-B-SIDING", "stop");
      const { state, log } = resolve(s);
      expect(state.trains["A-L01"]!.placement).toEqual({ where: "block", blockId: "X-BORDER-B" });
      expect((state.trains["A-L01"] as { yellowPassengers: number }).yellowPassengers).toBe(1);
      expect(log.handovers).toEqual([]);
      expect(state.score.yellowTransported).toBe(0);
      expect(drawn(state, "B", "yellow")).toBe(0);
      expect(log.penaltyEvents.some((e) => e.kind === "blockedAhead")).toBe(true);
    });

    it("乗客を置けない（定員超過）場合も、受け渡した人数は輸送完了人数として残る", () => {
      const s = fullState();
      for (const station of Object.values(s.board.stations)) {
        if (station.company === "B") station.waiting = { green: station.capacity, blue: 0, yellow: 0 };
      }
      place(s, "A-L01", "A-BEX-B-MAIN", "go", 2);
      const { state, log } = resolve(s);
      const received = log.spawns.filter((sp) => sp.reason === "received");
      expect(received).toHaveLength(2);
      expect(received.every((sp) => sp.added === 0 && sp.overflowed > 0)).toBe(true);
      expect(state.score.yellowTransported).toBe(2);
      expect(state.score.byCompany.B.counts.overCapacity).toBeGreaterThanOrEqual(2);
    });
  });

  describe("最終ターンの精算", () => {
    const lastTurn = (): GameState => {
      const s = fullState();
      s.turnState.turn = TOTAL_TURNS;
      return s;
    };

    it("第50ターンの解決でゲームが終わり、未到着を精算してから輸送分を差し引く（会社別の内訳は残る）", () => {
      const s = lastTurn();
      s.score.yellowTransported = 2; // これまでの輸送
      place(s, "A-L01", "A-WIS-G", "stop", 3); // 黄色を3人持ったまま終了 → 未輸送3点
      const r = resolve(s);
      expect(r.state.status).toBe("finished");
      expect(r.state.score.byCompany.A.total).toBe(3);
      expect(r.state.score.byCompany.A.counts.yellowNotDelivered).toBe(3);
      expect(r.state.score.teamTotal).toBe(1); // 3 − 2
      expect(r.messages.some((m) => m.text.includes(`${TOTAL_TURNS}ターンが終了しました`))).toBe(true);
    });

    it("第50ターンの引き渡しも輸送完了人数に含まれ、最終減点は0点を下回らない", () => {
      const s = lastTurn();
      place(s, "A-L01", "A-BEX-B-MAIN", "go", 2); // 最終ターンに境界へ進入して引き渡す
      place(s, "B-L01", "B-RAV-B-MAIN", "stop", 3); // B社の未輸送3点
      const r = resolve(s);
      expect(r.state.score.yellowTransported).toBe(2);
      expect(r.state.score.byCompany.B.total).toBe(3);
      expect(r.state.score.teamTotal).toBe(1); // 3 − 2

      const floor = lastTurn();
      floor.score.yellowTransported = 10;
      place(floor, "A-L01", "A-WIS-G", "stop", 1);
      const result = resolve(floor).state.score;
      expect(result.byCompany.A.total).toBe(1);
      expect(result.teamTotal).toBe(0);
    });

    it("終了前のターンでは、累積減点がそのままチームの減点（輸送分はまだ差し引かない）", () => {
      const s = fullState();
      s.score.yellowTransported = 5;
      place(s, "A-L01", "A-FEN-G-MAIN", "go", 0);
      s.board.stations["A-ST-FENTON"]!.waiting = { green: 4, blue: 0, yellow: 0 };
      const r = resolveSampleTurn(s, undefined, NOW, 2);
      expect(r.state.status).not.toBe("finished");
      expect(r.state.score.teamTotal).toBe(r.state.score.byCompany.A.total + r.state.score.byCompany.B.total);
    });
  });
});
