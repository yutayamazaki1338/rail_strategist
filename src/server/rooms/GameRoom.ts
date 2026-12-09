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
 * - 作成時にサーバーの枠管理（roomCapacity.ts）から全体枠を1つ確保し、満室なら作成を拒否する（docs/13 4章）。
 *   確保した枠は破棄時に解放する。確保後に初期化が失敗した場合も、その場で解放する。
 * フェーズ（Ready・操作時間）の管理と秘匿フィルタリングは後続。
 */

import { type Client, ErrorCode, type MessageContext, Room, ServerError } from "@colyseus/core";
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
import type { GameState } from "../../shared/types/game";
import { applyTurnActions, TurnActionError } from "../engine/applyTurnActions";
import type { RoomCapacity, RoomSlot } from "./roomCapacity";

export abstract class GameRoom extends Room {
  /** ソロ専用。 */
  maxClients = 1;

  /** このサーバーの対戦ルームで共有する枠管理（gameServer.ts の派生クラスが渡す）。 */
  protected abstract readonly roomCapacity: RoomCapacity;

  /** このルームが確保した枠。release() は何度呼んでも1回分しか戻さない（RoomSlot の保証）。 */
  private slot?: RoomSlot;

  /** 確定状態。枠を確保したあと onCreate で作る（メッセージは入室後にしか届かない）。 */
  private game!: GameState;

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
    const reservation = this.roomCapacity.tryReserve("standard");
    if (!reservation.ok) {
      console.log(`[GameRoom ${this.roomId}] 満室のため作成を拒否`);
      throw new ServerError(ErrorCode.MATCHMAKE_UNHANDLED, "対戦ルームに空きがありません");
    }
    this.slot = reservation.slot;
    try {
      this.game = this.createInitialGame();
    } catch (e) {
      // 確保後に初期化が失敗したら、すぐに枠を戻す（Colyseus はこのあと非同期で onDispose も呼ぶ）
      this.slot.release();
      throw e;
    }
    console.log(`[GameRoom ${this.roomId}] 作成`);
  }

  /**
   * 初期状態：固定の初期盤面を、ルームごとにランダムな種でシャッフルしたもの。
   * 派生クラスで差し替えられる（初期化失敗時に枠が戻ることの確認に使う）。
   */
  protected createInitialGame(): GameState {
    return shuffleInitialDecks(createInitialSampleBoardState(Date.now()), crypto.getRandomValues(new Uint32Array(1))[0]!);
  }

  onJoin(client: Client) {
    console.log(`[GameRoom ${this.roomId}] 入室 ${client.sessionId}`);
  }

  onLeave(client: Client, code?: number) {
    console.log(`[GameRoom ${this.roomId}] 退出 ${client.sessionId} (code ${code})`);
  }

  onDispose() {
    this.slot?.release();
    console.log(`[GameRoom ${this.roomId}] 破棄`);
  }
}
