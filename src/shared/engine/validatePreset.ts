/**
 * 難易度プリセット（JSON）の実行時検証（docs/16 4章）。
 *
 * 外部から読み込んだ値を `DifficultyPreset` として使えるかを、盤面に照らして確かめる。
 * 不正な設定は理由の一覧つきで拒否し、検証用データへの無言のフォールバックはしない。
 * 未確定のルール（操作時間の変更、周期的な特殊列車の出現など）は、未対応の設定として拒否する。
 */

import type { Board } from "../types/board";
import { canTrainKindEnterFacility, getFacilityCapacity, isBlock, isFacility } from "../types/board";
import type { DifficultyPreset, DifficultyPresetId } from "../types/game";
import { COMPANY_IDS, OPERATION_TIME_LIMIT_SEC, PENALTY_KINDS, TOTAL_TURNS, VEHICLE_TOTALS } from "../types/game";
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

  // ---- 特殊列車の出現スケジュール ----
  validateSpecialSchedules(raw, board, fail);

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
        const deckOk = DECK_KINDS.includes(spec.deck as DeckCardSpec["deck"]);
        const colorOk = PASSENGER_COLORS.includes(spec.color as DeckCardSpec["color"]);
        if (!deckOk) fail(path, "山札の種別が正しくありません");
        if (typeof spec.stationId !== "string" || !board.stations[spec.stationId]) fail(path, "存在しない駅です");
        if (!colorOk) fail(path, "乗客の色が正しくありません");
        if (!isCount(spec.copies)) fail(path, "copies が0以上の整数ではありません");
        if (spec.count !== undefined && !(isCount(spec.count) && spec.count > 0)) fail(path, "count が1以上の整数ではありません");
        if (deckOk && colorOk && !isValidCardSpec(spec as unknown as DeckCardSpec)) {
          fail(path, "山札の種別と乗客の色が一致しません");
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

/**
 * 特殊列車の出現スケジュールの検証（docs/17 4章）。
 * 出現は指定ターン（atTurn）のみ。ターンは2〜最終ターン（発車は前のターンの解決で行うため、第1ターンは指定できない）。
 * 参照先の盤面ノードと、車両ストック（初期配置の vehicleStock）を超えない編成数を確かめる。
 */
function validateSpecialSchedules(
  raw: Record<string, unknown>,
  board: Board,
  fail: (path: string, message: string) => void,
): void {
  const stock = isRecord(raw.initialSetup) && isRecord(raw.initialSetup.vehicleStock) ? raw.initialSetup.vehicleStock : null;

  const validateTiming = (path: string, timing: unknown): void => {
    if (!isRecord(timing) || timing.type !== "atTurn") return fail(`${path}.timing`, "出現タイミングは atTurn（指定ターン）のみ対応です");
    const { turn } = timing;
    if (typeof turn !== "number" || !Number.isInteger(turn) || turn < 2 || turn > TOTAL_TURNS) {
      fail(`${path}.timing.turn`, `ターンは2〜${TOTAL_TURNS}の整数にしてください`);
    }
  };

  // ---- 貨物列車 ----
  if (!Array.isArray(raw.freightSchedule)) fail("freightSchedule", "配列ではありません");
  else {
    let total = 0;
    raw.freightSchedule.forEach((spec: unknown, i: number) => {
      const path = `freightSchedule[${i}]`;
      if (!isRecord(spec)) return fail(path, "オブジェクトではありません");
      validateTiming(path, spec.timing);
      for (const key of ["originId", "destinationId"] as const) {
        const node = typeof spec[key] === "string" ? board.nodes[spec[key]] : undefined;
        if (!node || !isFacility(node) || node.facilityKind !== "cargoBase") fail(`${path}.${key}`, "存在しない積み込み基地です");
      }
      if (spec.originId === spec.destinationId) fail(path, "発生元と目的地は別の積み込み基地にしてください");
      if (!isCount(spec.count) || spec.count < 1) fail(`${path}.count`, "編成数は1以上の整数にしてください");
      else total += spec.count;
    });
    if (stock && isCount(stock.freight) && total > stock.freight) {
      fail("freightSchedule", `貨物列車の編成数の合計（${total}）が未登場ストック（${stock.freight}）を超えています`);
    }
  }

  // ---- 王宮列車（1件につき1編成） ----
  if (!Array.isArray(raw.royalSchedule)) fail("royalSchedule", "配列ではありません");
  else {
    raw.royalSchedule.forEach((spec: unknown, i: number) => {
      const path = `royalSchedule[${i}]`;
      if (!isRecord(spec)) return fail(path, "オブジェクトではありません");
      validateTiming(path, spec.timing);
      const spawn = typeof spec.spawnBlockId === "string" ? board.nodes[spec.spawnBlockId] : undefined;
      if (!spawn || !isBlock(spawn)) fail(`${path}.spawnBlockId`, "存在しないブロックです");
      const destination = typeof spec.destinationId === "string" ? board.nodes[spec.destinationId] : undefined;
      if (!destination || !isFacility(destination) || destination.facilityKind !== "depot") {
        fail(`${path}.destinationId`, "存在しない車両基地です");
      }
    });
    if (stock && isCount(stock.royal) && raw.royalSchedule.length > stock.royal) {
      fail("royalSchedule", `王宮列車の編成数（${raw.royalSchedule.length}）が未登場ストック（${stock.royal}）を超えています`);
    }
  }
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
      if (isRecord(control) && control.motion !== "stop") {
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
