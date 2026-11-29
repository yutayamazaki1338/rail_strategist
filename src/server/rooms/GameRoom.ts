/**
 * 対戦ルーム（docs/12_solo_integration_design.md）。
 *
 * 現段階はソロ入室だけを扱う。
 * - ルーム作成時に固定の初期盤面（検証用データ）を1つ作り、ルームが持つ。
 * - クライアントの `initialState` リクエストに、初期盤面を応答として返す。
 * - 退出するとルームは空になり、autoDispose で破棄される。
 * 操作確定・ターン解決・秘匿フィルタリングは後続。
 */

import { type Client, Room } from "@colyseus/core";
import { createInitialSampleBoardState } from "../../shared/fixtures/sampleBoardState";
import type { InitialStateMessage } from "../../shared/messages/protocol";
import { MESSAGE } from "../../shared/messages/protocol";

export class GameRoom extends Room {
  /** ソロ専用。 */
  maxClients = 1;

  private game = createInitialSampleBoardState(Date.now());

  messages = {
    // ハンドラの戻り値が request への応答になる
    [MESSAGE.initialState]: (): InitialStateMessage => ({ state: this.game }),
  };

  onCreate() {
    console.log(`[GameRoom ${this.roomId}] 作成`);
  }

  onJoin(client: Client) {
    console.log(`[GameRoom ${this.roomId}] 入室 ${client.sessionId}`);
  }

  onLeave(client: Client, code?: number) {
    console.log(`[GameRoom ${this.roomId}] 退出 ${client.sessionId} (code ${code})`);
  }

  onDispose() {
    console.log(`[GameRoom ${this.roomId}] 破棄`);
  }
}
