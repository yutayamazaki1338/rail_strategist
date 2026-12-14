/**
 * 全盤面デザインのプレビュー用の仮データ（docs/06_board_data_model.md 7.3章）。
 *
 * 描画の見た目を確認するための仮の配置であり、正式なゲーム開始時の列車・乗客の初期配置ではない。
 * サーバー・ゲーム開始の処理からは使わない。各状態（停止・黄色の乗客・貨物・王宮・満員の駅・満車の終点車庫など）が
 * 1つずつ画面で確認できるように並べている。
 *
 * 盤面は createFullBoard()（shared/board/fullBoard.ts）、ゲーム状態の枠は createInitialSampleBoardState() を土台にし、
 * gameId・board・trains・decks だけを差し替える。
 */

import { createFullBoard } from "../../shared/board/fullBoard";
import { createInitialSampleBoardState } from "../../shared/fixtures/sampleBoardState";
import type { NodeId, StationId, TrainId } from "../../shared/types/board";
import { isFacility } from "../../shared/types/board";
import type { CompanyId, GameState } from "../../shared/types/game";
import type { PassengerCounts } from "../../shared/types/passenger";
import { createEmptyCompanyDecks } from "../../shared/types/passenger";
import type { FreightTrain, LocalTrain, RoyalTrain, Train } from "../../shared/types/train";
import { createDefaultControl, createStoredControl } from "../../shared/types/train";

/** プレビュー用の仮の状態であることを示すゲームID。 */
const PREVIEW_GAME_ID = "preview-full-board";

/** 盤面上の普通列車（進行。停止にするときは stop を指定）。 */
function localOnBlock(id: TrainId, owner: CompanyId, blockId: NodeId, options: { stop?: boolean; yellow?: number } = {}): LocalTrain {
  return {
    id,
    kind: "local",
    owner,
    placement: { where: "block", blockId },
    control: { ...createDefaultControl(), motion: options.stop ? "stop" : "go" },
    yellowPassengers: options.yellow ?? 0,
  };
}

/** 特殊拠点に格納中の普通列車。 */
function localInFacility(id: TrainId, owner: CompanyId, facilityId: NodeId): LocalTrain {
  return {
    id,
    kind: "local",
    owner,
    placement: { where: "facility", facilityId },
    control: createStoredControl(),
    yellowPassengers: 0,
  };
}

function freight(id: TrainId, owner: CompanyId, originId: NodeId, destinationId: NodeId, placement: Train["placement"]): FreightTrain {
  return {
    id,
    kind: "freight",
    owner,
    placement,
    control: placement.where === "block" ? createDefaultControl() : createStoredControl(),
    originId,
    destinationId,
    spawnedTurn: 1,
    deliveredTurn: null,
  };
}

function royalOnBlock(id: TrainId, blockId: NodeId): RoyalTrain {
  return { id, kind: "royal", owner: "special", placement: { where: "block", blockId }, control: createDefaultControl() };
}

function counts(green: number, blue: number, yellow: number): PassengerCounts {
  return { green, blue, yellow };
}

/** 駅の待機乗客（主要駅・中間駅とも、満員・空き・ゼロを混ぜる）。 */
const WAITING: Record<StationId, PassengerCounts> = {
  "A-ST-FLINT": counts(2, 1, 1), // 満員（4/4）
  "A-ST-ASH": counts(0, 1, 0), // 1/2
  "A-ST-FENTON": counts(1, 1, 0),
  "A-ST-WISTER": counts(1, 0, 1), // 満員（2/2）
  "A-ST-BEXLEY": counts(0, 0, 0),
  "B-ST-LARK": counts(1, 1, 1),
  "B-ST-GREY": counts(1, 0, 0),
  "B-ST-ELMS": counts(2, 1, 1), // 満員（4/4）
  "B-ST-THOMAS": counts(0, 2, 0), // 満員（2/2）
  "B-ST-RAVEN": counts(0, 1, 0),
};

/** 全盤面のプレビュー用ゲーム状態を生成する（呼び出しごとに新しいオブジェクト）。 */
export function createFullBoardPreviewState(): GameState {
  const base = createInitialSampleBoardState();
  const board = createFullBoard();

  for (const [stationId, waiting] of Object.entries(WAITING)) {
    board.stations[stationId]!.waiting = { ...waiting };
  }

  const trains: Train[] = [
    // 盤面上の普通列車：駅構内（本線・待避線）、駅間、直通境界
    localOnBlock("A-T1", "A", "A-FEN-G-MAIN"),
    localOnBlock("A-T2", "A", "A-FW-B1"),
    localOnBlock("A-T3", "A", "A-WIS-G", { stop: true }), // 停止
    localOnBlock("A-T4", "A", "A-BEX-B-SIDING", { yellow: 2 }), // 黄色の乗客を保持
    localOnBlock("A-T5", "A", "X-BORDER-B"), // 直通境界（青線）
    localOnBlock("B-T1", "B", "B-LAR-G-SIDING"),
    localOnBlock("B-T2", "B", "B-GE-G1"),
    localOnBlock("B-T3", "B", "B-RAV-B-MAIN", { stop: true }), // 停止
    localOnBlock("B-T4", "B", "B-ELM-B-MAIN"),
    // 貨物列車（盤面上に2編成、積み込み基地で待機中に1編成）
    freight("F1", "A", "A-CARGO", "B-CARGO", { where: "block", blockId: "A-FA-G1" }),
    freight("F2", "B", "B-CARGO", "A-CARGO", { where: "block", blockId: "B-TR-B2" }),
    freight("F3", "A", "A-CARGO", "B-CARGO", { where: "facility", facilityId: "A-CARGO" }),
    // 王宮列車（システムが自動で運行）
    royalOnBlock("R1", "A-AF-B2"),
    // 車両基地・終点車庫の格納編成
    localInFacility("A-T6", "A", "A-DEPOT"),
    localInFacility("B-T5", "B", "B-DEPOT"),
    localInFacility("B-T6", "B", "B-DEPOT"),
    localInFacility("A-T7", "A", "A-GARAGE"),
    localInFacility("A-T8", "A", "A-GARAGE"),
    localInFacility("A-T9", "A", "A-GARAGE"), // A社の終点車庫は満車（3/3）
    localInFacility("B-T7", "B", "B-GARAGE"),
  ];

  // 拠点の格納リストを、列車の位置と一致させる
  for (const train of trains) {
    if (train.placement.where !== "facility") continue;
    const facility = board.nodes[train.placement.facilityId];
    if (!facility || !isFacility(facility)) throw new Error(`${train.id} の格納先の拠点がありません: ${train.placement.facilityId}`);
    if (facility.facilityKind === "cargoBase") facility.pendingFreightIds.push(train.id);
    else facility.storedTrainIds.push(train.id);
  }

  return {
    ...base,
    gameId: PREVIEW_GAME_ID,
    board,
    trains: Object.fromEntries(trains.map((t) => [t.id, t])),
    decks: { A: createEmptyCompanyDecks(), B: createEmptyCompanyDecks() },
  };
}
