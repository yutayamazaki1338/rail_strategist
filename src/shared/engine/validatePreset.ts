/**
 * 難易度プリセット（JSON）の実行時検証（docs/16 4章）。
 *
 * 外部から読み込んだ値を `DifficultyPreset` として使えるかを、盤面に照らして確かめる。
 * 不正な設定は理由の一覧つきで拒否し、検証用データへの無言のフォールバックはしない。
 * 未確定のルール（特殊列車の出現スケジュール、操作時間の変更など）は、未対応の設定として拒否する。
 */

import type { Board } from "../types/board";
import { canTrainKindEnterFacility, getFacilityCapacity, isBlock, isFacility } from "../types/board";
import type { DifficultyPreset, DifficultyPresetId } from "../types/game";
import { COMPANY_IDS, OPERATION_TIME_LIMIT_SEC, PENALTY_KINDS, VEHICLE_TOTALS } from "../types/game";
import type { DeckCardSpec, PassengerCounts } from "../types/passenger";
import { DECK_KINDS, PASSENGER_COLORS, getTotalPassengers, isValidCardSpec } from "../types/passenger";
import type { LocalTrain } from "../types/train";

export type PresetValidationResult =
  | { ok: true; preset: DifficultyPreset }
  | { ok: false; errors: string[] };

const PRESET_IDS: readonly DifficultyPresetId[] = ["easy", "normal", "hard"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/** プリセットを盤面に照らして検証する。入力は変更しない。 */
export function validatePreset(raw: unknown, board: Board): PresetValidationResult {
  const errors: string[] = [];
  const fail = (path: string, message: string): void => {
    errors.push(`${path}: ${message}`);
  };

  if (!isRecord(raw)) return { ok: false, errors: ["プリセットがオブジェクトではありません"] };

  if (!PRESET_IDS.includes(raw.id as DifficultyPresetId)) fail("id", "難易度IDが正しくありません");
  if (typeof raw.name !== "string" || raw.name === "") fail("name", "表示名が必要です");
  if (raw.description !== undefined && typeof raw.description !== "string") fail("description", "文字列ではありません");
  if (raw.operationTimeLimitSec !== undefined && raw.operationTimeLimitSec !== OPERATION_TIME_LIMIT_SEC) {
    fail("operationTimeLimitSec", `未対応です（${OPERATION_TIME_LIMIT_SEC}秒のみ）`);
  }

  // ---- 減点値 ----
  if (!isRecord(raw.penaltyValues)) fail("penaltyValues", "オブジェクトではありません");
  else {
    for (const kind of PENALTY_KINDS) {
      if (!isCount(raw.penaltyValues[kind])) fail(`penaltyValues.${kind}`, "0以上の整数ではありません");
    }
  }

  // ---- 特殊列車の出現スケジュール（未確定ルールのため空のみ） ----
  for (const key of ["freightSchedule", "royalSchedule"] as const) {
    if (!Array.isArray(raw[key])) fail(key, "配列ではありません");
    else if (raw[key].length > 0) fail(key, "特殊列車の出現は未対応です（空にしてください）");
  }

  // ---- 山札 ----
  if (!isRecord(raw.deck)) fail("deck", "オブジェクトではありません");
  else {
    const { normalDrawsPerTurn, composition } = raw.deck;
    if (normalDrawsPerTurn !== undefined && !isCount(normalDrawsPerTurn)) {
      fail("deck.normalDrawsPerTurn", "0以上の整数ではありません");
    }
    if (!Array.isArray(composition)) fail("deck.composition", "配列ではありません");
    else {
      composition.forEach((spec: unknown, i: number) => {
        const path = `deck.composition[${i}]`;
        if (!isRecord(spec)) return fail(path, "オブジェクトではありません");
        if (!DECK_KINDS.includes(spec.deck as DeckCardSpec["deck"])) fail(path, "山札の種別が正しくありません");
        if (typeof spec.stationId !== "string" || !board.stations[spec.stationId]) fail(path, "存在しない駅です");
        if (!PASSENGER_COLORS.includes(spec.color as DeckCardSpec["color"])) fail(path, "乗客の色が正しくありません");
        if (!isCount(spec.copies)) fail(path, "copies が0以上の整数ではありません");
        if (spec.count !== undefined && !(isCount(spec.count) && spec.count > 0)) fail(path, "count が1以上の整数ではありません");
        if (DECK_KINDS.includes(spec.deck as never) && PASSENGER_COLORS.includes(spec.color as never)) {
          if (!isValidCardSpec(spec as unknown as DeckCardSpec)) fail(path, "山札の種別と乗客の色が一致しません");
        }
      });
    }
  }

  // ---- 初期配置 ----
  if (!isRecord(raw.initialSetup)) fail("initialSetup", "オブジェクトではありません");
  else {
    validateInitialSetup(raw.initialSetup, board, fail);
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, preset: structuredClone(raw) as unknown as DifficultyPreset };
}

function validateInitialSetup(
  setup: Record<string, unknown>,
  board: Board,
  fail: (path: string, message: string) => void,
): void {
  // ---- 待機乗客 ----
  const waiting = setup.stationPassengers ?? {};
  if (!isRecord(waiting)) fail("initialSetup.stationPassengers", "オブジェクトではありません");
  else {
    for (const [stationId, counts] of Object.entries(waiting)) {
      const path = `initialSetup.stationPassengers.${stationId}`;
      const station = board.stations[stationId];
      if (!station) fail(path, "存在しない駅です");
      if (!isRecord(counts) || !PASSENGER_COLORS.every((c) => isCount(counts[c]))) {
        fail(path, "全色の人数が0以上の整数である必要があります");
      } else if (station && getTotalPassengers(counts as unknown as PassengerCounts) > station.capacity) {
        fail(path, `駅の定員（${station.capacity}人）を超えています`);
      }
    }
  }

  // ---- 未登場ストック（車両総数は固定） ----
  const stock = setup.vehicleStock;
  if (!isRecord(stock) || !isCount(stock.royal) || !isCount(stock.freight)) {
    fail("initialSetup.vehicleStock", "royal・freight が0以上の整数のオブジェクトが必要です");
  } else {
    if (stock.royal !== VEHICLE_TOTALS.royal) fail("initialSetup.vehicleStock.royal", `王宮列車は${VEHICLE_TOTALS.royal}編成です`);
    if (stock.freight !== VEHICLE_TOTALS.freight) fail("initialSetup.vehicleStock.freight", `貨物列車は${VEHICLE_TOTALS.freight}編成です`);
  }

  // ---- 列車 ----
  if (!Array.isArray(setup.trains)) return fail("initialSetup.trains", "配列ではありません");
  const ids = new Set<string>();
  const occupied = new Set<string>();
  const facilityCounts = new Map<string, number>();
  const localCounts = { A: 0, B: 0 };

  setup.trains.forEach((train: unknown, i: number) => {
    const path = `initialSetup.trains[${i}]`;
    if (!isRecord(train)) return fail(path, "オブジェクトではありません");

    if (typeof train.id !== "string" || train.id === "") fail(path, "id が必要です");
    else if (ids.has(train.id)) fail(path, `列車ID ${train.id} が重複しています`);
    else ids.add(train.id);

    if (train.kind !== "local") return fail(path, "初期配置は普通列車のみ対応です");
    const owner = train.owner as LocalTrain["owner"];
    if (!COMPANY_IDS.includes(owner)) return fail(path, "owner が正しくありません");
    localCounts[owner] += 1;

    if (!isCount(train.yellowPassengers)) fail(path, "yellowPassengers が0以上の整数ではありません");
    const control = train.control;
    if (
      !isRecord(control) ||
      (control.motion !== "go" && control.motion !== "stop") ||
      !(control.selectedEdgeId === null || (typeof control.selectedEdgeId === "string" && board.edges[control.selectedEdgeId]))
    ) {
      fail(path, "control が正しくありません");
    }

    const placement = train.placement;
    if (!isRecord(placement)) return fail(path, "placement がオブジェクトではありません");
    if (placement.where === "block") {
      const node = typeof placement.blockId === "string" ? board.nodes[placement.blockId] : undefined;
      if (!node || !isBlock(node)) return fail(path, "存在しないブロックです");
      if (node.company !== owner) fail(path, `${owner}社の列車を${node.company}社のブロックへ配置できません`);
      if (occupied.has(node.id)) fail(path, `ブロック ${node.id} が重複して占有されています`);
      occupied.add(node.id);
    } else if (placement.where === "facility") {
      const node = typeof placement.facilityId === "string" ? board.nodes[placement.facilityId] : undefined;
      if (!node || !isFacility(node)) return fail(path, "存在しない拠点です");
      if (!canTrainKindEnterFacility(node, "local")) fail(path, `普通列車は ${node.id} へ進入できません`);
      if (node.company !== owner) fail(path, `${owner}社の列車を${node.company}社の拠点へ配置できません`);
      const count = (facilityCounts.get(node.id) ?? 0) + 1;
      facilityCounts.set(node.id, count);
      const limit = getFacilityCapacity(node);
      if (limit !== null && count > limit) fail(path, `拠点 ${node.id} の格納上限（${limit}編成）を超えています`);
      if (train.control && isRecord(train.control) && train.control.motion !== "stop") {
        fail(path, "格納中の編成の motion は stop である必要があります");
      }
    } else {
      fail(path, "placement.where は block または facility のみ対応です");
    }
  });

  for (const company of COMPANY_IDS) {
    if (localCounts[company] !== VEHICLE_TOTALS.local[company]) {
      fail("initialSetup.trains", `${company}社の普通列車は${VEHICLE_TOTALS.local[company]}編成である必要があります（現在${localCounts[company]}）`);
    }
  }
}
