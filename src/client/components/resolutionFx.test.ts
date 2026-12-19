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
  PENALTY_FX_MS,
  RESOLUTION_DONE_EXTRA_MS,
  RESOLUTION_STEP_MS,
  SPAWN_FX_MS,
  STEP_LABEL,
  buildClientResolutionFx,
  getClientStageView,
  planClientFrames,
  planSoloFrames,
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

describe("個別演出の時系列", () => {
  const stationA = "A-ST-FENTON";
  const stationB = "A-ST-BEXLEY";

  /** 実際の解決結果の公開イベントだけを差し替えて、時系列を作る。 */
  function frames(events: Partial<ClientTurnResolution["events"]>) {
    const prev = makeState();
    const resolution = buildClientTurnResolution(prev, resolveSampleTurn(prev, undefined, NOW), "A");
    resolution.events = { ...resolution.events, penaltyEvents: [], collections: [], spawns: [], handoversReceived: [], ...events };
    const { base } = buildClientResolutionFx(resolution, null);
    return { resolution, list: planClientFrames(base, resolution, buildClientGameView(prev, "A")) };
  }
  const spawn = (stationId: string, color: "green" | "blue", added: number, overflowed = 0) => ({
    turn: 1,
    company: "A" as const,
    stationId,
    color,
    count: added + overflowed,
    reason: "turn" as const,
    added,
    overflowed,
  });
  const blocked = (nodeId: string, trainId: string) => ({
    turn: 1,
    company: "A" as const,
    kind: "blockedAhead" as const,
    count: 1,
    points: 1,
    trainId,
    nodeId,
  });
  const focuses = (list: ReturnType<typeof frames>["list"]) => list.flatMap((f) => (f.fx.focus ? [f.fx.focus] : []));
  const total = (list: ReturnType<typeof frames>["list"]) => list.reduce((sum, f) => sum + f.duration, 0);

  it("対象がなければ個別の待ち時間を設けず、4段階を順に1コマずつ見せる", () => {
    const { list } = frames({});
    expect(list.map((f) => f.fx.step)).toEqual(["move", "collect", "penalty", "spawn"]);
    expect(focuses(list)).toEqual([]);
    expect(total(list)).toBe(RESOLUTION_STEP_MS * 4 + RESOLUTION_DONE_EXTRA_MS);
  });

  it("減点は左から右へ、同じ箇所も1件ずつ約3秒。減点2件と発生3人は個別演出で12秒", () => {
    const { list } = frames({
      penaltyEvents: [blocked("A-BEX-B-MAIN", "right"), blocked("A-FEN-G-MAIN", "left")],
      spawns: [spawn(stationB, "green", 1), spawn(stationA, "blue", 2)],
    });
    const shown = focuses(list);
    expect(shown.map((f) => f.kind)).toEqual(["penalty", "penalty", "spawn", "spawn", "spawn"]);
    expect(shown.slice(0, 2).map((f) => f.trainId)).toEqual(["left", "right"]);
    expect(shown.slice(2).map((f) => f.stationId)).toEqual([stationA, stationA, stationB]);
    expect(new Set(shown.map((f) => f.key)).size).toBe(shown.length);
    const individual = list.filter((f) => f.fx.focus);
    expect(total(individual) - RESOLUTION_DONE_EXTRA_MS).toBe(PENALTY_FX_MS * 2 + SPAWN_FX_MS * 3);
    expect(PENALTY_FX_MS * 2 + SPAWN_FX_MS * 3).toBe(12000);

    const same = frames({ penaltyEvents: [blocked("A-FEN-G-MAIN", "first"), blocked("A-FEN-G-MAIN", "second")] });
    expect(focuses(same.list).map((f) => f.trainId)).toEqual(["first", "second"]);
  });

  it("待機人数は回収後の値から1人ずつ増え、定員超過は待機に足さず減点として続ける", () => {
    const { list, resolution } = frames({
      spawns: [spawn(stationA, "green", 1, 1), spawn(stationA, "blue", 1)],
      penaltyEvents: [{ turn: 1, company: "A", kind: "overCapacity", count: 1, points: 1, stationId: stationA }],
    });
    const start = resolution.stages.afterCollect.board.stations[stationA]!.waiting;
    const spawnFrames = list.filter((f) => f.fx.step === "spawn");
    expect(spawnFrames.map((f) => f.fx.focus!.kind)).toEqual(["spawn", "penalty", "spawn"]);
    expect(spawnFrames.map((f) => f.fx.waiting![stationA])).toEqual([
      { ...start, green: start.green + 1 },
      { ...start, green: start.green + 1 },
      { ...start, green: start.green + 1, blue: start.blue + 1 },
    ]);
    expect(spawnFrames[1]!.penalties).toHaveLength(1);
    expect(list.filter((f) => f.fx.step === "penalty").map((f) => f.fx.focus)).toEqual([undefined]);
  });

  it("場所を特定できない減点は個別演出にせず、減点の段階で音の対象にする", () => {
    const { list } = frames({
      penaltyEvents: [{ turn: 50, company: "A", kind: "freightNotArrived", count: 1, points: 1, trainId: "none" }],
    });
    expect(focuses(list)).toEqual([]);
    expect(list.find((f) => f.fx.step === "penalty")!.penalties).toHaveLength(1);
  });

  it("黄色は移動の段階から、緑・青は回収の段階から確定値になる", () => {
    const { list } = frames({ handoversReceived: [{ turn: 1, trainId: "t", receiver: "A", passengers: 2 }] });
    expect(list.map((f) => f.fx.forecast!.yellow)).toEqual([2, 2, 2, 2]);
  });

  it("ソロの結果は自社の分だけを演出し、待機人数は確定状態に一致する", () => {
    const prev = makeState();
    const result = resolveSampleTurn(prev, undefined, NOW);
    const base = {
      collected: new Set<string>(),
      blockedTrains: new Set<string>(),
      blockedFacilities: new Set<string>(),
      overflow: new Set<string>(),
      beforeSpawn: {},
    };
    const list = planSoloFrames(base, result, prev, "A");
    for (const f of list) {
      const id = f.fx.focus?.stationId;
      if (id) expect(result.state.board.stations[id]!.company).toBe("A");
    }
    const last = list.at(-1)!.fx.waiting ?? {};
    for (const [id, waiting] of Object.entries(last)) expect(waiting, id).toEqual(result.state.board.stations[id]!.waiting);
  });
});
