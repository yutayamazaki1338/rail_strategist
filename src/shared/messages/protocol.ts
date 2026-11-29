/**
 * クライアント〜サーバ間のルーム名・メッセージ名と payload の型（docs/12_solo_integration_design.md）。
 */

import type { SampleTurnResolution } from "../engine/resolveSampleTurn";
import type { EdgeId, NodeId, TrainId } from "../types/board";
import type { GameState, TurnNumber } from "../types/game";
import type { TrainControl } from "../types/train";

/** 対戦ルームの登録名。 */
export const GAME_ROOM = "game";

/** メッセージ名。 */
export const MESSAGE = {
  /** 初期状態の要求と応答（Colyseus の request/response。クライアントは `room.request` で受け取る）。 */
  initialState: "initialState",
  /** 操作確定の要求と、1ターン解決した結果の応答（request/response）。 */
  commitTurn: "commitTurn",
} as const;

/** `MESSAGE.initialState` の応答。 */
export interface InitialStateMessage {
  /** 今回はソロの検証用盤面をそのまま送る。秘匿フィルタリング（ClientGameView）は後続。 */
  state: GameState;
}

/**
 * `MESSAGE.commitTurn` の要求：1ターン分の自社の操作。
 * 含まれない列車・拠点は前ターンの状態を引き継ぐ（00 5.1章）。
 */
export interface TurnActions {
  /** 操作の対象ターン。現在のターンと一致しなければ拒否される。 */
  turn: TurnNumber;
  /** 盤面上の自社の列車ごとの操作状態。 */
  trains: Record<TrainId, TrainControl>;
  /** 自社の拠点（車両基地・終点車庫）ごとの出庫予約。予約なしは null。 */
  exitReservations: Record<NodeId, EdgeId | null>;
}

/** `MESSAGE.commitTurn` の応答：解決結果。演出用の途中経過（stages）も含む。 */
export type TurnResolvedMessage = SampleTurnResolution;

/**
 * `MESSAGE.commitTurn` を拒否したときの理由（サーバーは `ctx.reject` で返す）。
 * SDK の `room.request` は name が "rejected" の Error で reject し、この値を `error.reason` に入れる。
 */
export interface CommitTurnRejection {
  message: string;
}
