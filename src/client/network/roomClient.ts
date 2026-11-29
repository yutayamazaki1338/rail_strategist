/**
 * Colyseus 接続ラッパー（docs/03_file_structure.md、docs/12_solo_integration_design.md）。
 * 画面からは入室・初期状態の受信・退出だけを使い、SDK の詳細を隠す。
 */

import { Client } from "@colyseus/sdk";
import type { InitialStateMessage } from "../../shared/messages/protocol";
import { GAME_ROOM, MESSAGE } from "../../shared/messages/protocol";
import type { GameState } from "../../shared/types/game";

/** 入室中の対戦。退出には leave を呼ぶ。 */
export interface RoomSession {
  initialState: GameState;
  leave(): Promise<unknown>;
}

/** 接続先。開発時（Vite :5173）はローカルのサーバー、本番は配信元と同じ。 */
function serverUrl(): string {
  return import.meta.env.DEV ? "http://localhost:2567" : window.location.origin;
}

/**
 * ソロの対戦ルームを新しく作って入室し、初期状態を受け取る。
 * 初期状態は request/response で受け取る（切断・タイムアウトで reject される）。
 */
export async function joinSoloRoom(url: string = serverUrl()): Promise<RoomSession> {
  const room = await new Client(url).create(GAME_ROOM);
  try {
    const { state } = await room.request<undefined, InitialStateMessage>(MESSAGE.initialState);
    return { initialState: state, leave: () => room.leave() };
  } catch (error) {
    await room.leave().catch(() => {});
    throw error;
  }
}
