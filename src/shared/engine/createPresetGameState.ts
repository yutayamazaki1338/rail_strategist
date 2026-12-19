/**
 * 難易度プリセットから、全盤面を使う初期ゲーム状態を生成する（docs/16 4章）。
 *
 * 入力のプリセットは `validatePreset` で検証済みであること。盤面は `createFullBoard()` で生成し、
 * 列車・格納リスト・待機乗客・山札・未登場ストックをプリセットに従って初期化する。
 * ゲームID・開始時刻・乱数の種は呼び出し側（ルーム）が渡すので、ルーム間で状態は共有されない。
 * 同じプリセット・同じ種・同じ入力からは、同じ状態が得られる。
 */

import { createFullBoard } from "../board/fullBoard";
import type { Board } from "../types/board";
import { isFacility } from "../types/board";
import type { DifficultyPreset, GameId, GameState, Participant, PerCompany, PlayMode, UnixTimeMs } from "../types/game";
import { COMPANY_IDS, TOTAL_TURNS, createEmptyRequestState, createEmptyScoreState } from "../types/game";
import type { DeckSet } from "../types/passenger";
import {
  DECK_KINDS,
  DEFAULT_NORMAL_DRAWS_PER_TURN,
  createCardsFromSpecs,
  createEmptyCompanyDecks,
  createEmptyPassengerCounts,
  filterSpecsByCompany,
} from "../types/passenger";
import { computeSpawnCountdowns } from "./specialTrains";
import { shuffleInitialDecks } from "./startGame";

export interface CreatePresetGameStateOptions {
  /** サーバーが割り当てるルームID。 */
  gameId: GameId;
  /** 開始時刻。 */
  now: UnixTimeMs;
  /** 山札のシャッフルに使う種（サーバーがルームごとに選ぶ）。 */
  seed: number;
  /** solo：A社が人間・B社が簡易Bot（開始済み）。multi：両社とも人間（両社の入室がそろうまで matching）。 */
  mode: PlayMode;
}

function createParticipants(mode: PlayMode): PerCompany<Participant> {
  if (mode === "multi") {
    return {
      A: { company: "A", kind: "human", account: "guest", userId: null },
      B: { company: "B", kind: "human", account: "guest", userId: null },
    };
  }
  return {
    A: { company: "A", kind: "human", account: "guest", userId: null, displayName: "プレイヤー" },
    B: { company: "B", kind: "bot", account: null, userId: null, displayName: "簡易Bot" },
  };
}

function createDecks(board: Board, preset: DifficultyPreset): DeckSet {
  const decks: DeckSet = { A: createEmptyCompanyDecks(), B: createEmptyCompanyDecks() };
  for (const company of COMPANY_IDS) {
    const specs = filterSpecsByCompany(board, company, preset.deck.composition);
    const cards = createCardsFromSpecs(specs, `${company}-CARD`);
    for (const kind of DECK_KINDS) decks[company][kind].drawPile = cards[kind];
  }
  return decks;
}

/** プリセットから初期ゲーム状態を生成する（呼び出しごとに新しいオブジェクト。プリセットは変更しない）。 */
export function createPresetGameState(
  preset: DifficultyPreset,
  { gameId, now, seed, mode }: CreatePresetGameStateOptions,
): GameState {
  const board = createFullBoard();
  const { initialSetup } = preset;

  for (const [stationId, counts] of Object.entries(initialSetup.stationPassengers ?? {})) {
    board.stations[stationId]!.waiting = { ...createEmptyPassengerCounts(), ...counts };
  }

  const trains = structuredClone(initialSetup.trains);
  // 拠点の格納リストを列車の位置と一致させる
  for (const train of trains) {
    if (train.placement.where !== "facility") continue;
    const facility = board.nodes[train.placement.facilityId];
    if (!facility || !isFacility(facility) || facility.facilityKind === "cargoBase") {
      throw new Error(`${train.id} の格納先が車両基地・終点車庫ではありません: ${train.placement.facilityId}`);
    }
    facility.storedTrainIds.push(train.id);
  }

  const specialSchedule = structuredClone({ freight: preset.freightSchedule, royal: preset.royalSchedule });

  const initial: GameState = {
    gameId,
    status: mode === "solo" ? "playing" : "matching",
    mode,
    difficulty: preset.id,
    participants: createParticipants(mode),
    turnState: {
      turn: 1,
      totalTurns: TOTAL_TURNS,
      timer: { phase: "ready", startedAt: now, endsAt: null, durationSec: null },
      readyByCompany: { A: false, B: false },
      submittedByCompany: { A: false, B: false },
    },
    board,
    trains: Object.fromEntries(trains.map((t) => [t.id, t])),
    decks: createDecks(board, preset),
    rngState: 0,
    requests: { A: createEmptyRequestState(), B: createEmptyRequestState() },
    score: createEmptyScoreState(),
    // 運行画面の次回の発車予定。以降は発車処理（resolveSampleTurn）が解決のたびに更新する
    countdowns: computeSpawnCountdowns(specialSchedule, 1),
    // 解決で引く枚数と同じ値を、発生予定の表示に使う
    normalDrawsPerTurn: preset.deck.normalDrawsPerTurn ?? DEFAULT_NORMAL_DRAWS_PER_TURN,
    vehicleStock: initialSetup.vehicleStock ? { ...initialSetup.vehicleStock } : undefined,
    specialSchedule,
    turnLogs: [],
    startedAt: now,
    endedAt: null,
  };

  return shuffleInitialDecks(initial, seed);
}
