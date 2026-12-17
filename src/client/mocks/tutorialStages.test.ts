import { describe, expect, it } from "vitest";
import { resolveSampleTurn } from "../../shared/engine/resolveSampleTurn";
import { NODE_IDS, STATION_IDS, TRAIN_IDS } from "../../shared/fixtures/sampleBoardState";
import { isFacility } from "../../shared/types/board";
import { computeWarnings, getExitCycle, getTrainCycle } from "../components/boardOrders";
import { createTutorialState } from "./tutorialStages";

describe("チュートリアルの練習用配置", () => {
  it("停止した列車はその場にとどまり、次のターンで進行を再開できる", () => {
    const start = createTutorialState("movement");
    const train = start.trains[TRAIN_IDS.running]!;
    const [go, stop] = getTrainCycle(start.board, train);
    expect(stop).toBe("stop");
    train.control = { motion: "stop", selectedEdgeId: null };
    const held = resolveSampleTurn(start).state;
    expect(held.trains[train.id]?.placement).toEqual(train.placement);
    held.trains[train.id]!.control = { motion: "go", selectedEdgeId: go ?? null };
    const finished = resolveSampleTurn(held).state;
    expect(finished.trains[train.id]?.placement).toEqual({ where: "block", blockId: NODE_IDS.fwBlue2 });
    expect(finished.turnState.timer.phase).toBe("finished");
  });

  it("待避線を選択すると、次のターンに反対側の待避線へ折り返す", () => {
    const start = createTutorialState("switching");
    const train = start.trains[TRAIN_IDS.running]!;
    const [main, stop, siding] = getTrainCycle(start.board, train);
    expect(stop).toBe("stop");
    expect(start.board.edges[main!]?.to).toBe(NODE_IDS.bexleyBlueMain);
    expect(start.board.edges[siding!]?.to).toBe(NODE_IDS.bexleyBlueSiding);
    train.control = { motion: "go", selectedEdgeId: siding! };
    const afterSwitch = resolveSampleTurn(start).state;
    expect(afterSwitch.trains[train.id]?.placement).toEqual({ where: "block", blockId: NODE_IDS.bexleyBlueSiding });
    expect(resolveSampleTurn(afterSwitch).state.trains[train.id]?.placement).toEqual({
      where: "block", blockId: NODE_IDS.bexleyGreenSiding,
    });
  });

  it("緑線の列車を停止すると、緑の乗客1名を回収する", () => {
    const start = createTutorialState("passengers");
    const train = start.trains[TRAIN_IDS.atStation]!;
    train.control = { motion: "stop", selectedEdgeId: null };
    const { log } = resolveSampleTurn(start);
    expect(log.collections).toMatchObject([
      { stationId: STATION_IDS.wisterbullHeath, collected: { green: 1, blue: 0, yellow: 0 } },
    ]);
  });

  it.each([["green", NODE_IDS.fwGreen2], ["blue", NODE_IDS.wisterBlue]] as const)(
    "%s の出庫予約で、車両基地から1編成が出庫する",
    (line, blockId) => {
      const start = createTutorialState("dispatch");
      const depot = start.board.nodes[NODE_IDS.depot]!;
      if (!isFacility(depot) || depot.facilityKind !== "depot") throw new Error("車両基地がありません。");
      depot.exitReservation[line] = getExitCycle(start.board, depot, line)[1] ?? null;
      const { state } = resolveSampleTurn(start);
      expect(state.trains[TRAIN_IDS.inDepot]?.placement).toEqual({ where: "block", blockId });
    },
  );

  it("先行列車を進行にすると閉塞警告と減点を回避できる", () => {
    const blocked = createTutorialState("blocked");
    expect(computeWarnings(blocked)).toHaveLength(1);
    expect(resolveSampleTurn(blocked).log.penaltyEvents).toMatchObject([{ kind: "blockedAhead" }]);

    const clear = createTutorialState("blocked");
    clear.trains[TRAIN_IDS.atStation]!.control = { motion: "go", selectedEdgeId: null };
    expect(computeWarnings(clear)).toEqual([]);
    expect(resolveSampleTurn(clear).log.penaltyEvents).toEqual([]);
  });
});
