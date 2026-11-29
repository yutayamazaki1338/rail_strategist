/**
 * Colyseus 接続ラッパー（docs/03_file_structure.md、docs/12_solo_integration_design.md）。
 * 画面からは入室・初期状態の受信・操作確定・退出だけを使い、SDK の詳細を隠す。
 */

import { Client } from "@colyseus/sdk";
import { collectTurnActions, getSoloPlayerCompany } from "../../shared/engine/turnActions";
import type {
  CommitTurnRejection,
  InitialStateMessage,
  TurnActions,
  TurnResolvedMessage,
} from "../../shared/messages/protocol";
import { GAME_ROOM, MESSAGE } from "../../shared/messages/protocol";
import type { GameState } from "../../shared/types/game";

/** 入室中の対戦。退出には leave を呼ぶ。 */
export interface RoomSession {
  initialState: GameState;
  /**
   * 画面の下書きから自社の操作を取り出して送り、サーバーが1ターン解決した結果を受け取る。
   * 拒否・切断・タイムアウトのときは、画面に出せるメッセージを持つ Error で reject する。
   */
  commitTurn(draft: GameState): Promise<TurnResolvedMessage>;
  leave(): Promise<unknown>;
}

/** 接続先。開発時（Vite :5173）はローカルのサーバー、本番は配信元と同じ。 */
function serverUrl(): string {
  return import.meta.env.DEV ? "http://localhost:2567" : window.location.origin;
}

/** request の失敗を、画面に出せるメッセージの Error にする。 */
function toDisplayError(error: unknown): Error {
  if (error instanceof Error && error.name === "rejected") {
    const reason = (error as Error & { reason?: CommitTurnRejection }).reason;
    return new Error(`操作が受け付けられませんでした：${reason?.message ?? "理由不明"}`);
  }
  return new Error(`サーバーと通信できませんでした：${error instanceof Error ? error.message : String(error)}`);
}

/**
 * ソロの対戦ルームを新しく作って入室し、初期状態を受け取る。
 * 初期状態は request/response で受け取る（切断・タイムアウトで reject される）。
 */
export async function joinSoloRoom(url: string = serverUrl()): Promise<RoomSession> {
  const room = await new Client(url).create(GAME_ROOM);
  try {
    const { state } = await room.request<undefined, InitialStateMessage>(MESSAGE.initialState);
    const company = getSoloPlayerCompany(state);
    return {
      initialState: state,
      commitTurn: (draft) =>
        room
          .request<TurnActions, TurnResolvedMessage>(MESSAGE.commitTurn, collectTurnActions(draft, company))
          .catch((e: unknown) => Promise.reject(toDisplayError(e))),
      leave: () => room.leave(),
    };
  } catch (error) {
    await room.leave().catch(() => {});
    throw error;
  }
}
