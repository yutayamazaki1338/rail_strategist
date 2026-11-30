/**
 * 対戦ルーム（docs/12_solo_integration_design.md）。
 *
 * 現段階はソロだけを扱う。
 * - ルーム作成時に固定の初期盤面（検証用データ）を1つ作り、確定状態としてルームが持つ。
 *   山札はルームごとにランダムな種でシャッフルする（07 2.1章）。
 * - `initialState` リクエストに、確定状態を応答として返す。
 * - `commitTurn` リクエストで操作を受け取り、検証・反映してから1ターン解決し、結果を返す。
 *   不正な操作は `ctx.reject` で拒否し、確定状態は変えない。
 * - 退出するとルームは空になり、autoDispose で破棄される。
 * フェーズ（Ready・操作時間）の管理と秘匿フィルタリングは後続。
 */

import { type Client, type MessageContext, Room } from "@colyseus/core";
import { resolveSampleTurn } from "../../shared/engine/resolveSampleTurn";
import { shuffleInitialDecks } from "../../shared/engine/startGame";
import { getSoloPlayerCompany } from "../../shared/engine/turnActions";
import { createInitialSampleBoardState } from "../../shared/fixtures/sampleBoardState";
import type {
  CommitTurnRejection,
  InitialStateMessage,
  TurnActions,
  TurnResolvedMessage,
} from "../../shared/messages/protocol";
import { MESSAGE } from "../../shared/messages/protocol";
import { applyTurnActions, TurnActionError } from "../engine/applyTurnActions";

export class GameRoom extends Room {
  /** ソロ専用。 */
  maxClients = 1;

  /** 確定状態。 */
  private game = shuffleInitialDecks(
    createInitialSampleBoardState(Date.now()),
    crypto.getRandomValues(new Uint32Array(1))[0]!,
  );

  messages = {
    // ハンドラの戻り値が request への応答になる
    [MESSAGE.initialState]: (): InitialStateMessage => ({ state: this.game }),

    [MESSAGE.commitTurn]: (_client: Client, actions: TurnActions, ctx: MessageContext) => {
      try {
        const applied = applyTurnActions(this.game, actions, getSoloPlayerCompany(this.game));
        const result: TurnResolvedMessage = resolveSampleTurn(applied);
        console.log(`[GameRoom ${this.roomId}] ターン${this.game.turnState.turn}を解決`);
        this.game = result.state;
        return result;
      } catch (e) {
        if (!(e instanceof TurnActionError)) throw e;
        console.log(`[GameRoom ${this.roomId}] 操作を拒否: ${e.message}`);
        const reason: CommitTurnRejection = { message: e.message };
        return ctx.reject(reason);
      }
    },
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
