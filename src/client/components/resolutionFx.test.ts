/**
 * 協力プレイの解決演出・ログ生成の単体テスト（docs/15 6章）。
 * サーバー側の公開変換（buildClientTurnResolution）で実際の会社別の解決結果を作り、公開イベントだけから
 * 演出情報と表示ログが作られることを確認する。
 */

import { describe, expect, it } from "vitest";
import { buildClientGameView, buildClientTurnResolution } from "../../server/engine/clientGameView";
import { resolveSampleTurn } from "../../shared/engine/resolveSampleTurn";
import { COOP_TRAIN_IDS, createCoopGameState } from "../../shared/fixtures/coopGameState";
import type { ClientTurnResolution } from "../../shared/messages/protocol";
import type { CompanyId, GameState } from "../../shared/types/game";
import type { LocalTrain } from "../../shared/types/train";
import {
  AFTER_PENALTY,
  RESOLUTION_STEP_MS,
  STEP_LABEL,
  buildClientResolutionFx,
  getClientStageView,
} from "./resolutionFx";

const NOW = Date.UTC(2026, 0, 1, 0, 0, 0);
const makeState = (): GameState => createCoopGameState({ gameId: "room-1", now: NOW, seed: 42 });

/** A社の列車が黄色1名を乗せて境界へ進み、B社の列車も境界へ進む状態を解決する。 */
function resolveHandover(viewer: CompanyId) {
  const prev = makeState();
  (prev.trains[COOP_TRAIN_IDS.aRunning] as LocalTrain).yellowPassengers = 1;
  const resolution = resolveSampleTurn(prev, undefined, NOW);
  return {
    before: buildClientGameView(prev, viewer),
    result: buildClientTurnResolution(prev, resolution, viewer),
  };
}

const texts = (messages: { step: string; text: string }[], step: string) =>
  messages.filter((m) => m.step === step).map((m) => m.text);

describe("buildClientResolutionFx / 直通の受け渡し", () => {
  it("受け取る側（B社）：列車の受け取りと黄色乗客の受け取りが出る", () => {
    const { before, result } = resolveHandover("B");
    const { messages } = buildClientResolutionFx(result, before);
    expect(texts(messages, "move").some((t) => t.includes(COOP_TRAIN_IDS.aRunning) && t.includes("受け取りました"))).toBe(true);
    expect(texts(messages, "spawn").some((t) => t.includes(COOP_TRAIN_IDS.aRunning) && t.includes("黄色の乗客1名"))).toBe(true);
  });

  it("送る側（A社）：直通で表示から消えたことが出て、受け取りの文は出ない", () => {
    const { before, result } = resolveHandover("A");
    const { messages } = buildClientResolutionFx(result, before);
    expect(texts(messages, "move").some((t) => t.includes(COOP_TRAIN_IDS.aRunning) && t.includes("直通"))).toBe(true);
    expect(messages.some((m) => m.text.includes("黄色の乗客1名"))).toBe(false);
    // 受け取った B 社の列車は A 社側では受け取りになる
    expect(texts(messages, "move").some((t) => t.includes(COOP_TRAIN_IDS.bRunning) && t.includes("受け取りました"))).toBe(true);
  });

  it("相手の内部情報（相手の駅・拠点・列車）の名前が文に含まれない", () => {
    for (const viewer of ["A", "B"] as const) {
      const { before, result } = resolveHandover(viewer);
      const json = JSON.stringify(buildClientResolutionFx(result, before).messages);
      const other = viewer === "A" ? "B" : "A";
      expect(json).not.toContain(`${other}-ST-`);
      expect(json).not.toContain(`${other}-DEPOT`);
      expect(json).not.toContain(viewer === "A" ? COOP_TRAIN_IDS.bStored : COOP_TRAIN_IDS.aStored);
    }
  });

  it("before がない・ターンが違うときは、移動の比較文を出さずに動く", () => {
    const { before, result } = resolveHandover("A");
    expect(texts(buildClientResolutionFx(result, null).messages, "move").some((t) => t.includes("直通"))).toBe(false);
    const stale = { ...before, turnState: { ...before.turnState, turn: before.turnState.turn + 5 } };
    expect(texts(buildClientResolutionFx(result, stale).messages, "move").some((t) => t.includes("直通"))).toBe(false);
  });

  it("自社の列車が位置を変えたとき「元 → 先」の文が出る", () => {
    const { before, result } = resolveHandover("A");
    const moved = texts(buildClientResolutionFx(result, before).messages, "move");
    expect(moved.length).toBeGreaterThan(0);
  });
});

describe("buildClientResolutionFx / 強調表示", () => {
  function base(): ClientTurnResolution {
    const prev = makeState();
    return buildClientTurnResolution(prev, resolveSampleTurn(prev, undefined, NOW), "A");
  }

  it("回収駅・定員超過・beforeSpawn・閉塞の列車と拠点を作る", () => {
    const resolution = base();
    const stationIds = Object.keys(resolution.stages.afterCollect.board.stations);
    const [s1, s2] = stationIds as [string, string];
    resolution.events = {
      ...resolution.events,
      collections: [{ turn: 1, trainId: "A-T1", stationId: s1, collected: { green: 1, blue: 0, yellow: 2 } }],
      spawns: [
        { turn: 1, company: "A", stationId: s2, color: "blue", count: 3, reason: "turn", added: 1, overflowed: 2 },
        { turn: 1, company: "A", stationId: s1, color: "green", count: 1, reason: "turn", added: 1, overflowed: 0 },
      ],
      penaltyEvents: [
        { turn: 1, company: "A", kind: "blockedAhead", count: 1, points: 1, trainId: "A-T1", nodeId: "A-BEX-B-MAIN" },
        { turn: 1, company: "A", kind: "blockedAhead", count: 1, points: 1, trainId: "A-T2", nodeId: "A-GARAGE" },
        { turn: 1, company: "A", kind: "overCapacity", count: 2, points: 2, stationId: s2 },
      ],
    };
    const { base: fx, messages } = buildClientResolutionFx(resolution, null);

    expect([...fx.collected]).toEqual([s1]);
    expect([...fx.overflow]).toEqual([s2]);
    expect([...fx.blockedTrains]).toEqual(["A-T1"]);
    expect([...fx.blockedFacilities]).toEqual(["A-GARAGE"]);
    expect(Object.keys(fx.beforeSpawn).sort()).toEqual([...stationIds].sort());
    expect(fx.beforeSpawn[s1]).toEqual(resolution.stages.afterCollect.board.stations[s1]!.waiting);

    expect(texts(messages, "collect")).toHaveLength(1);
    expect(texts(messages, "collect")[0]).toContain("緑1・青0・黄2");
    expect(texts(messages, "penalty")).toHaveLength(2);
    expect(texts(messages, "spawn").some((t) => t.includes("2名あふれ・定員超過"))).toBe(true);
  });

  it("王宮列車の停止・未到着・未配送の減点が減点の段階の文になる", () => {
    const resolution = base();
    resolution.events = {
      ...resolution.events,
      penaltyEvents: [
        { turn: 25, company: "A", kind: "royalTrainStopped", count: 1, points: 1, trainId: "R1", nodeId: "A-X" },
        { turn: 25, company: "A", kind: "freightNotArrived", count: 1, points: 1, trainId: "F1" },
        { turn: 25, company: "A", kind: "yellowNotDelivered", count: 2, points: 2, trainId: "A-T1" },
      ],
    };
    const { base: fx, messages } = buildClientResolutionFx(resolution, null);
    expect([...fx.blockedTrains]).toEqual(["R1"]);
    expect(texts(messages, "penalty")).toHaveLength(3);
    expect(texts(messages, "penalty")[2]).toContain("黄色の乗客2名");
  });

  it("終了したターンでは終了の文が出る", () => {
    const resolution = base();
    resolution.state = { ...resolution.state, status: "finished" };
    const { messages } = buildClientResolutionFx(resolution, null);
    expect(texts(messages, "spawn").at(-1)).toContain("ターンが終了しました");
  });

  it("入力を変更しない", () => {
    const { before, result } = resolveHandover("B");
    const snapshotBefore = structuredClone(before);
    const snapshotResult = structuredClone(result);
    buildClientResolutionFx(result, before);
    expect(before).toEqual(snapshotBefore);
    expect(result).toEqual(snapshotResult);
  });
});

describe("getClientStageView", () => {
  it("手順ごとに移動後・回収後・確定後の状態を選ぶ", () => {
    const resolution = buildClientTurnResolution(makeState(), resolveSampleTurn(makeState(), undefined, NOW), "A");
    expect(getClientStageView(resolution, "move")).toBe(resolution.stages.afterMove);
    expect(getClientStageView(resolution, "collect")).toBe(resolution.stages.afterCollect);
    expect(getClientStageView(resolution, "penalty")).toBe(resolution.stages.afterCollect);
    expect(getClientStageView(resolution, "spawn")).toBe(resolution.state);
    expect(getClientStageView(resolution, "done")).toBe(resolution.state);
  });
});

describe("既存のソロ用演出の定義", () => {
  it("ステップの表示名・減点後の判定が従来のまま", () => {
    expect(STEP_LABEL.move).toBe("列車移動");
    expect(AFTER_PENALTY.has("collect")).toBe(false);
    expect(AFTER_PENALTY.has("done")).toBe(true);
    expect(RESOLUTION_STEP_MS).toBe(1000);
  });
});
