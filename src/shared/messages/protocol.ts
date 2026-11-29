/**
 * クライアント〜サーバ間のルーム名・メッセージ名と payload の型（docs/12_solo_integration_design.md）。
 */

import type { GameState } from "../types/game";

/** 対戦ルームの登録名。 */
export const GAME_ROOM = "game";

/** メッセージ名。 */
export const MESSAGE = {
  /** 初期状態の要求と応答（Colyseus の request/response。クライアントは `room.request` で受け取る）。 */
  initialState: "initialState",
} as const;

/** `MESSAGE.initialState` の応答。 */
export interface InitialStateMessage {
  /** 今回はソロの検証用盤面をそのまま送る。秘匿フィルタリング（ClientGameView）は後続。 */
  state: GameState;
}
