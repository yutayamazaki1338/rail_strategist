/**
 * 協力プレイの対戦ルーム（docs/13_matchmaking_requirements.md 2章・4章、docs/03 工程2）。
 *
 * - 2人（A社・B社）で1室を使う。参加人数の上限は2人。
 * - 入室は Colyseus 標準の席予約で行う。マッチング処理（MatchmakingRoom、後続）は次の手順で入室させる。
 *   1. `matchMaker.createRoom(COOP_GAME_ROOM, {})` でルームを作る（作成時に枠を確保。満室なら作成が拒否される）。
 *   2. 2人それぞれに `matchMaker.reserveSeatFor(room, {}, { company })` で席を予約する（第3引数は {@link CoopSeatAuth}）。
 *   3. 返った席予約を `MatchFoundMessage.entry` で各自に送り、クライアントは「運行開始」で `consumeSeatReservation` する。
 * - 作成時にサーバーの枠管理（roomCapacity.ts）から1室分の枠を確保する。満室なら作成を拒否し、破棄時に解放する。
 * - 入室期限（MatchFoundMessage.entryEndsAt）の判定は {@link CoopGameRoom.checkEntryDeadline} で行う。
 *   継続に必要な人間の人数は {@link CoopGameRoom.requiredHumans}。
 *
 * Bot 相手のルーム（COOP_BOT_GAME_ROOM）は gameServer.ts の派生クラスで登録する（slotKind "bot"・requiredHumans 1）。
 * Ready・操作確定・ターン解決は後続。
 */

import { type Client, ErrorCode, Room, ServerError } from "@colyseus/core";
import type { EntryExpiredMessage } from "../../shared/messages/protocol";
import { MATCH_ENTRY_MESSAGE } from "../../shared/messages/protocol";
import type { CompanyId, UnixTimeMs } from "../../shared/types/game";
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

/**
 * 入室期限の判定結果（{@link CoopGameRoom.checkEntryDeadline}）。
 * expired のときだけ、入室済みだった会社（entered）を返す。呼び出し側はそれ以外の会社の人に通知する。
 */
export type EntryDeadlineResult =
  | { status: "pending" | "continued" | "closed" }
  | { status: "expired"; entered: CompanyId[] };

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

  /** 確保する枠の種類（1室分）。Bot 相手のルームは派生クラスで "bot" にする。 */
  protected readonly slotKind: RoomSlotKind = "standard";

  /**
   * 入室期限までにそろう必要がある人間の人数（入室した担当会社の数）。人同士は2人、Bot 相手のルームは派生クラスで1。
   * 作成オプションから設定できるようにはしない（クライアントが変えられてしまうため）。
   */
  protected readonly requiredHumans: 1 | 2 = 2;

  /** このルームが確保した枠。release() は何度呼んでも1回分しか戻さない（RoomSlot の保証）。 */
  private slot?: RoomSlot;

  /** 入室期限切れでルームを閉じ始めたら true。通知と閉じる処理を一度だけにする。 */
  private entryExpired = false;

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

  /**
   * 入室期限 entryEndsAt（MatchFoundMessage.entryEndsAt と同じ値）を過ぎていて、入室した人間が必要な人数
   * （requiredHumans）に満たなければ、
   * 入室済みの人に entryExpired（このルームの roomId）を送ってからルームを閉じる（枠は onDispose で戻る）。
   * 通知と閉じる処理は一度だけ行い、重なった判定は closed を返す。
   *
   * 待機用ルームからは `matchMaker.remoteRoomCall(roomId, "checkEntryDeadline", [entryEndsAt])` で呼ぶ。
   * - entryEndsAt 以降に呼ぶ。早すぎた呼び出しは pending で何もしない。
   * - だれも入室しないまま席予約が失効すると Colyseus がルームを先に破棄するので、呼び出しは
   *   「ルームが見つからない」で失敗しうる。呼び出し側はそれも期限切れ（全員が未入室）として扱う。
   * - 入室手続きの途中（onJoin より前）の人も this.clients に入るので入室済みと数える。ただしその人には
   *   通知が届かない（Colyseus は入室完了前の人宛ての送信を保留する）ことがあり、接続が閉じられるだけになる。
   */
  async checkEntryDeadline(entryEndsAt: UnixTimeMs): Promise<EntryDeadlineResult> {
    if (this.entryExpired) return { status: "closed" };
    if (Date.now() < entryEndsAt) return { status: "pending" };
    const entered = new Set(this.clients.map(companyOf).filter(isCompanyId));
    // 同じ会社の2人目は onJoin で拒否するので、会社の数＝入室した人間の数
    if (entered.size >= this.requiredHumans) return { status: "continued" };

    this.entryExpired = true;
    const message: EntryExpiredMessage = { roomId: this.roomId };
    this.broadcast(MATCH_ENTRY_MESSAGE.entryExpired, message);
    console.log(
      `[CoopGameRoom ${this.roomId}] 入室期限切れ（入室 ${entered.size}人／必要 ${this.requiredHumans}人）でルームを閉じる`,
    );
    // 破棄の完了（残っている席予約の失効を含む）は待たずに結果を返す。別プロセスからの呼び出しの待ち時間を超えないため
    this.disconnect().catch((e) => console.error(`[CoopGameRoom ${this.roomId}] ルームを閉じられない`, e));
    return { status: "expired", entered: [...entered] };
  }

  onLeave(client: Client, code?: number) {
    console.log(`[CoopGameRoom ${this.roomId}] 退出 ${client.sessionId} (code ${code})`);
  }

  onDispose() {
    this.slot?.release();
    console.log(`[CoopGameRoom ${this.roomId}] 破棄`);
  }
}
