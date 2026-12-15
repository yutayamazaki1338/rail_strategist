/**
 * 協力プレイ（人間2人）用の検証用初期ゲーム状態（docs/14 2章）。
 *
 * 全盤面（createFullBoard）に、同期の検証シナリオとして両社の普通列車1編成・格納編成1編成・
 * 少数の待機乗客を置き、各社31枚の山札をシャッフルして返す。正式な初期配置ではない。
 * チュートリアル（sampleBoardState.ts）・盤面プレビュー（fullBoardPreviewState.ts）には依存しない。
 */

import { createFullBoard } from "../board/fullBoard";
import { shuffleInitialDecks } from "../engine/startGame";
import type { Board, NodeId, StationId, TrainId } from "../types/board";
import { isFacility } from "../types/board";
import type { CompanyId, GameId, GameState, UnixTimeMs } from "../types/game";
import { COMPANY_IDS, TOTAL_TURNS, createEmptyRequestState, createEmptyScoreState } from "../types/game";
import type { DeckCardSpec, DeckSet, PassengerCounts } from "../types/passenger";
import {
  DECK_KINDS,
  createCardsFromSpecs,
  createEmptyCompanyDecks,
  createEmptyPassengerCounts,
  filterSpecsByCompany,
} from "../types/passenger";
import type { LocalTrain, Train } from "../types/train";
import { createDefaultControl, createStoredControl } from "../types/train";

/** 検証用の列車ID。 */
export const COOP_TRAIN_IDS = {
  aRunning: "A-T1",
  aStored: "A-T2",
  bRunning: "B-T1",
  bStored: "B-T2",
} as const satisfies Record<string, TrainId>;

/** 検証用の初期配置で使うブロック・拠点のID。 */
export const COOP_NODE_IDS = {
  /** A社：直通境界（青線）へ進める位置。 */
  aStart: "A-BEX-B-MAIN",
  /** B社：直通境界（緑線）へ進める位置。 */
  bStart: "B-LAR-G-MAIN",
  aDepot: "A-DEPOT",
  bDepot: "B-DEPOT",
} as const satisfies Record<string, NodeId>;

/** 駅ごとの初期の待機乗客（各社2駅。定員内）。 */
const INITIAL_WAITING: Readonly<Record<StationId, Partial<PassengerCounts>>> = {
  "A-ST-BEXLEY": { yellow: 1 },
  "A-ST-FENTON": { green: 1 },
  "B-ST-LARK": { yellow: 1 },
  "B-ST-ELMS": { blue: 1 },
};

/**
 * 全体デッキのカード表（07 2.2章）。主要駅は白枠が各方向2枚、中間駅は各方向1枚。
 * 青枠（緑向き）・緑枠（青向き）・黄枠（黄向き）は全駅1枚ずつ。
 */
export function fullDeckComposition(board: Board): DeckCardSpec[] {
  return Object.values(board.stations).flatMap((station) => {
    const normal = station.structure === "major" ? 2 : 1;
    const stationId = station.id;
    return [
      { deck: "normal", stationId, color: "green", copies: normal },
      { deck: "normal", stationId, color: "blue", copies: normal },
      { deck: "blue", stationId, color: "green", copies: 1 },
      { deck: "green", stationId, color: "blue", copies: 1 },
      { deck: "yellow", stationId, color: "yellow", copies: 1 },
    ] satisfies DeckCardSpec[];
  });
}

function createDecks(board: Board): DeckSet {
  const specs = fullDeckComposition(board);
  const decks: DeckSet = { A: createEmptyCompanyDecks(), B: createEmptyCompanyDecks() };
  for (const company of COMPANY_IDS) {
    const cards = createCardsFromSpecs(filterSpecsByCompany(board, company, specs), `${company}-CARD`);
    for (const kind of DECK_KINDS) decks[company][kind].drawPile = cards[kind];
  }
  return decks;
}

function localTrain(id: TrainId, owner: CompanyId, placement: LocalTrain["placement"]): LocalTrain {
  return {
    id,
    kind: "local",
    owner,
    placement,
    control: placement.where === "block" ? createDefaultControl() : createStoredControl(),
    yellowPassengers: 0,
  };
}

export interface CreateCoopGameStateOptions {
  /** サーバーが割り当てるルームID。 */
  gameId: GameId;
  /** 開始時刻（テストでは固定できる）。 */
  now: UnixTimeMs;
  /** 山札のシャッフルに使う種（サーバーがルームごとに選ぶ）。 */
  seed: number;
}

/**
 * 協力プレイ用の検証用初期状態を生成する（呼び出しごとに新しいオブジェクト）。
 * 両社の入室がそろうまでは status を matching とする（playing への切替は後続の進行処理が行う）。
 */
export function createCoopGameState({ gameId, now, seed }: CreateCoopGameStateOptions): GameState {
  const board = createFullBoard();

  for (const [stationId, partial] of Object.entries(INITIAL_WAITING)) {
    board.stations[stationId]!.waiting = { ...createEmptyPassengerCounts(), ...partial };
  }

  const N = COOP_NODE_IDS;
  const T = COOP_TRAIN_IDS;
  const trains: Train[] = [
    localTrain(T.aRunning, "A", { where: "block", blockId: N.aStart }),
    localTrain(T.aStored, "A", { where: "facility", facilityId: N.aDepot }),
    localTrain(T.bRunning, "B", { where: "block", blockId: N.bStart }),
    localTrain(T.bStored, "B", { where: "facility", facilityId: N.bDepot }),
  ];

  // 拠点の格納リストを列車の位置と一致させる
  for (const train of trains) {
    if (train.placement.where !== "facility") continue;
    const facility = board.nodes[train.placement.facilityId];
    if (!facility || !isFacility(facility) || facility.facilityKind === "cargoBase") {
      throw new Error(`${train.id} の格納先が車両基地・終点車庫ではありません: ${train.placement.facilityId}`);
    }
    facility.storedTrainIds.push(train.id);
  }

  const initial: GameState = {
    gameId,
    status: "matching",
    mode: "multi",
    difficulty: "easy",
    participants: {
      A: { company: "A", kind: "human", account: "guest", userId: null },
      B: { company: "B", kind: "human", account: "guest", userId: null },
    },
    turnState: {
      turn: 1,
      totalTurns: TOTAL_TURNS,
      timer: { phase: "ready", startedAt: now, endsAt: null, durationSec: null },
      readyByCompany: { A: false, B: false },
      submittedByCompany: { A: false, B: false },
    },
    board,
    trains: Object.fromEntries(trains.map((t) => [t.id, t])),
    decks: createDecks(board),
    rngState: 0,
    requests: { A: createEmptyRequestState(), B: createEmptyRequestState() },
    score: createEmptyScoreState(),
    countdowns: [
      { kind: "freight", nextTurn: null },
      { kind: "royal", nextTurn: null },
    ],
    turnLogs: [],
    startedAt: now,
    endedAt: null,
  };

  return shuffleInitialDecks(initial, seed);
}
