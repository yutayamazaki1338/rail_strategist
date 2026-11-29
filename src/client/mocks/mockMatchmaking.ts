/**
 * 協力プレイのマッチング（模擬）。実際の通信は行わない。
 *
 * - 検索を始めると、待機上限 60 秒（FR-03）から1秒ずつ残り時間を減らす。
 * - 検索開始から MOCK_MATCH_AFTER_SEC 秒で模擬マッチを成立させ、自分を A社に割り当てる。
 * - キャンセルすると検索を破棄する。古い検索のタイマー通知は searchId が一致しないため無視する。
 * - 60 秒満了時の処理（Bot へのフォールバック等）は範囲外。
 *
 * 画面から独立した純粋な状態遷移（reducer）として書き、テストで遷移を確認できるようにする。
 */

import type { CompanyId, GameState, UnixTimeMs } from "../../shared/types/game";
import { OPERATION_TIME_LIMIT_SEC } from "../../shared/types/game";
import { createInitialSampleBoardState } from "../../shared/fixtures/sampleBoardState";

/** 野良マッチングの待機上限（秒、FR-03）。 */
export const MATCH_WAIT_LIMIT_SEC = 60;
/** 模擬マッチが成立するまでの秒数。 */
export const MOCK_MATCH_AFTER_SEC = 5;
/** 模擬マッチで割り当てる自分の会社。 */
export const MOCK_ASSIGNED_COMPANY: CompanyId = "A";

export type MatchingState =
  | { status: "idle" }
  | { status: "searching"; searchId: number; startedAt: UnixTimeMs; remainingSec: number }
  | { status: "matched"; searchId: number; company: CompanyId };

export type MatchingAction =
  | { type: "start"; searchId: number; now: UnixTimeMs }
  | { type: "tick"; searchId: number; now: UnixTimeMs }
  | { type: "cancel" };

export const initialMatchingState: MatchingState = { status: "idle" };

/** マッチングの状態遷移。 */
export function matchingReducer(state: MatchingState, action: MatchingAction): MatchingState {
  switch (action.type) {
    case "start":
      return { status: "searching", searchId: action.searchId, startedAt: action.now, remainingSec: MATCH_WAIT_LIMIT_SEC };
    case "cancel":
      return { status: "idle" };
    case "tick": {
      // 検索中以外、または別の（キャンセル済みの）検索の通知は無視する
      if (state.status !== "searching" || state.searchId !== action.searchId) return state;
      const elapsedSec = Math.floor((action.now - state.startedAt) / 1000);
      if (elapsedSec >= MOCK_MATCH_AFTER_SEC) {
        return { status: "matched", searchId: state.searchId, company: MOCK_ASSIGNED_COMPANY };
      }
      const remainingSec = Math.max(0, MATCH_WAIT_LIMIT_SEC - elapsedSec);
      return remainingSec === state.remainingSec ? state : { ...state, remainingSec };
    }
  }
}

/**
 * 協力プレイ（模擬）の初期状態。既存の A社盤面を使い、第1ターンの Ready 待ちから始める。
 * 相手（B社）は準備済みとして扱う。
 */
export function createCoopSampleState(now?: UnixTimeMs): GameState {
  const state = createInitialSampleBoardState(now);
  state.mode = "multi";
  state.participants.A = { company: "A", kind: "human", account: "guest", userId: null, displayName: "あなた" };
  state.participants.B = { company: "B", kind: "human", account: "guest", userId: null, displayName: "相手（模擬）" };
  return markOpponentReady(state);
}

/** 模擬の相手（B社）を準備済みにする（各ターンの Ready 待ちの開始時に使う）。入力は変更しない。 */
export function markOpponentReady(prev: GameState, opponent: CompanyId = "B"): GameState {
  const state = structuredClone(prev);
  state.turnState.readyByCompany[opponent] = true;
  return state;
}

/**
 * Ready 待ちで「準備完了」を押す。全員が準備済みになったら操作フェーズへ進める（FR-13、00 4章）。
 * 操作フェーズの制限時間は型に合わせて記録するが、モックでは計測・満了処理をしない（08 5章）。
 * 入力は変更しない。
 */
export function pressReady(prev: GameState, company: CompanyId, now: UnixTimeMs = Date.now()): GameState {
  if (prev.turnState.timer.phase !== "ready") return prev;
  const state = structuredClone(prev);
  state.turnState.readyByCompany[company] = true;
  const { A, B } = state.turnState.readyByCompany;
  if (A && B) {
    state.turnState.timer = {
      phase: "operation",
      startedAt: now,
      endsAt: now + OPERATION_TIME_LIMIT_SEC * 1000,
      durationSec: OPERATION_TIME_LIMIT_SEC,
    };
  }
  return state;
}
