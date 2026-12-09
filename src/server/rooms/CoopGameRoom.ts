/**
 * 協力プレイの対戦ルーム（docs/13_matchmaking_requirements.md 2章・4章、docs/03 工程2）。
 *
 * - 2人（A社・B社）で1室を使う。参加人数の上限は2人。
 * - 入室は Colyseus 標準の席予約で行う。マッチング処理（MatchmakingRoom、後続）は次の手順で入室させる。
 *   1. `matchMaker.createRoom(COOP_GAME_ROOM, {})` でルームを作る（作成時に枠を確保。満室なら作成が拒否される）。
 *   2. 2人それぞれに `matchMaker.reserveSeatFor(room, {}, { company })` で席を予約する（第3引数は {@link CoopSeatAuth}）。
 *   3. 返った席予約を `MatchFoundMessage.entry` で各自に送り、クライアントは「運行開始」で `consumeSeatReservation` する。
 * - 作成時にサーバーの枠管理（roomCapacity.ts）から1室分の枠を確保する。満室なら作成を拒否し、破棄時に解放する。
 *
 * ルームの登録（gameServer.ts）、片方だけ入室した場合の期限切れ通知、Ready・操作確定・ターン解決は後続。
 */

import { type Client, ErrorCode, Room, ServerError } from "@colyseus/core";
import type { CompanyId } from "../../shared/types/game";
import { COMPANY_IDS } from "../../shared/types/game";
import type { RoomCapacity, RoomSlot, RoomSlotKind } from "./roomCapacity";

/**
 * 席予約に付ける、サーバー側の認証データ（`matchMaker.reserveSeatFor` の第3引数）。
 * 入室時に Colyseus が `client.auth` に入れる。クライアントからは変えられない。
 */
export interface CoopSeatAuth {
  /** マッチング時にサーバーが割り当てた担当会社。 */
  company: CompanyId;
}

/** マッチ成立から「運行開始」で入室するまでの猶予（秒）。席予約の有効時間に使う。誰も入室しなければルームは破棄される。 */
export const COOP_SEAT_RESERVATION_SEC = 20;

function isCompanyId(value: unknown): value is CompanyId {
  return (COMPANY_IDS as readonly unknown[]).includes(value);
}

/** 参加者の担当会社（席予約時にサーバーが付けた認証データ）。 */
function companyOf(client: Client): CompanyId | undefined {
  return (client.auth as CoopSeatAuth | undefined)?.company;
}

export abstract class CoopGameRoom extends Room {
  /** A社・B社の2人。 */
  maxClients = 2;

  seatReservationTimeout = COOP_SEAT_RESERVATION_SEC;

  /** このサーバーの対戦ルームで共有する枠管理（gameServer.ts の派生クラスが渡す）。 */
  protected abstract readonly roomCapacity: RoomCapacity;

  /** 確保する枠の種類（2人で1室分）。Bot 相手のルームは派生クラスで "bot" にする（後続）。 */
  protected readonly slotKind: RoomSlotKind = "standard";

  /** このルームが確保した枠。release() は何度呼んでも1回分しか戻さない（RoomSlot の保証）。 */
  private slot?: RoomSlot;

  onCreate() {
    const reservation = this.roomCapacity.tryReserve(this.slotKind);
    if (!reservation.ok) {
      console.log(`[CoopGameRoom ${this.roomId}] 満室のため作成を拒否`);
      throw new ServerError(ErrorCode.MATCHMAKE_UNHANDLED, "対戦ルームに空きがありません");
    }
    this.slot = reservation.slot;
    try {
      this.initialize();
    } catch (e) {
      // 確保後に初期化が失敗したら、すぐに枠を戻す（Colyseus はこのあと非同期で onDispose も呼ぶ）
      this.slot.release();
      throw e;
    }
    console.log(`[CoopGameRoom ${this.roomId}] 作成`);
  }

  /**
   * 枠を確保したあとの初期化。協力プレイの状態の準備は後続でここに加える。
   * 派生クラスで差し替えられる（初期化失敗時に枠が戻ることの確認に使う）。
   */
  protected initialize(): void {}

  /** 担当会社は席予約時の認証データ（auth）だけで決める。クライアントの入室オプション（第2引数）は使わない。 */
  onJoin(client: Client, _options?: unknown, auth?: CoopSeatAuth) {
    const company = auth?.company;
    if (!isCompanyId(company)) {
      throw new ServerError(ErrorCode.AUTH_FAILED, "担当会社が割り当てられていない席です");
    }
    // onJoin の時点で、入室中の本人もすでに this.clients に入っている
    if (this.clients.some((c) => c !== client && companyOf(c) === company)) {
      throw new ServerError(ErrorCode.AUTH_FAILED, `${company}社はすでに入室しています`);
    }
    console.log(`[CoopGameRoom ${this.roomId}] 入室 ${client.sessionId}（${company}社）`);
  }

  onLeave(client: Client, code?: number) {
    console.log(`[CoopGameRoom ${this.roomId}] 退出 ${client.sessionId} (code ${code})`);
  }

  onDispose() {
    this.slot?.release();
    console.log(`[CoopGameRoom ${this.roomId}] 破棄`);
  }
}
