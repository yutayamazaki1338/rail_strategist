/**
 * 協力プレイの待機用ルーム（相手検索。docs/13_matchmaking_requirements.md 2章・4章、docs/03 工程2）。
 *
 * 検索開始の受付、キャンセル、人同士のマッチ成立を扱う。
 * - `MATCHMAKING_MESSAGE.startSearch` を受け付ける。全体に空きがなければ `roomsFull`（searchId: null）を返す。
 * - 空きがあれば、サーバーで検索IDと待機期限（{@link MATCH_WAIT_LIMIT_MS}）を決めて、申込者に `searchAccepted` を返す。
 *   同じ接続から重ねて要求されても、二重登録も期限の延長もしない。
 * - `MATCHMAKING_MESSAGE.cancelSearch` は、送信者の現在の検索と searchId が一致したときだけ取り消し、
 *   `searchCancelled` を返す（13 2章-2）。取消後の startSearch は、新しい検索IDと期限で受け付ける。
 * - 待機期限内の異なる2接続を受付順に組み合わせ（13 2章-3）、協力プレイ用ルームを1室作る（枠はそのルームの作成時に確保）。
 *   一方にA社、もう一方にB社を割り当てて席予約を発行し、両方そろったら `matchFound` で本人の担当会社と席予約を通知する。
 *   入室期限は席予約の有効時間（COOP_SEAT_RESERVATION_SEC）で、相手検索の待機期限とは別に扱う。
 *   通知の直前に両者の検索IDと期限を確かめ、途中で取消・切断・期限切れがあれば通知せず、作ったルームを破棄して枠を戻す。
 *   組み合わせ時に満室なら、各自の検索IDを付けて `roomsFull` を返す（13 4章）。
 * - 入室期限（entryEndsAt）に達したら協力プレイ用ルームの checkEntryDeadline を呼び、期限切れなら、まだ入室していない
 *   会社の人のうち待機用ルームに接続中の人へ `entryExpired` を送る（入室済みの人へは協力プレイ用ルームが送る）。
 *   判定はマッチごとに一度だけ行い、待機側の接続が切れても（待機用ルームが破棄されても）行う。
 * - 待機用ルームは対戦ルームの枠を使わない。検索受付の時点でも協力プレイ用ルームの枠は確保しない（空きの確認だけ）。
 * - 待機中の検索はこのルームが持つ。組み合わせの相手が見えるよう、待機用ルームは1サーバーに同時に1室だけにする。
 *   joinOrCreate は既存の1室に集まり（maxClients は既定の上限なし）、2室目の作成（create）は onCreate で拒否する。
 *   破棄されたら、次の作成を受け付ける。複数プロセスに分ける構成は対象外。
 *
 * 60秒満了時の Bot への切り替えは後続。
 */

import { type Client, ErrorCode, matchMaker, Room, ServerError } from "@colyseus/core";
import type {
  CancelSearchRequest,
  EntryExpiredMessage,
  MatchFoundMessage,
  RoomsFullMessage,
  SearchAcceptedMessage,
  SearchCancelledMessage,
  SearchId,
} from "../../shared/messages/protocol";
import { COOP_GAME_ROOM, MATCH_ENTRY_MESSAGE, MATCHMAKING_MESSAGE } from "../../shared/messages/protocol";
import type { CompanyId, UnixTimeMs } from "../../shared/types/game";
import { COMPANY_IDS, getOtherCompany } from "../../shared/types/game";
import type { CoopGameRoom, CoopSeatAuth, EntryDeadlineResult } from "./CoopGameRoom";
import { COOP_SEAT_RESERVATION_SEC } from "./CoopGameRoom";
import type { RoomCapacity } from "./roomCapacity";

/** 相手検索の待機時間（ms。FR-03、13 2章-1）。 */
export const MATCH_WAIT_LIMIT_MS = 60_000;

/** 待機中の検索（1接続につき1件）。 */
interface WaitingSearch {
  searchId: SearchId;
  /** 待機期限（サーバー時刻）。重複要求でも変えない。 */
  endsAt: UnixTimeMs;
  /**
   * searching：相手を待っている。pairing：組み合わせ処理中（ルーム作成・席予約を待っている）で、別の組に使わない。
   * 後続の Bot 案内も、ここに状態を足して扱う。
   */
  state: "searching" | "pairing";
}

/** 期限までの残り時間（ms。送信時点）。 */
function remainingMs(endsAt: UnixTimeMs): number {
  return Math.max(0, endsAt - Date.now());
}

/** 組み合わせた1人分。 */
interface PairMember {
  sessionId: string;
  search: WaitingSearch;
}

/** 成立したマッチの、入室期限の確認予定（マッチごとに1件。タイマーが1本だけ持つので、確認は一度だけ）。 */
interface PendingEntryCheck {
  roomId: string;
  /** matchFound で通知した入室期限。 */
  entryEndsAt: UnixTimeMs;
  /** 待機用ルームでの接続と、割り当てた会社。 */
  members: { sessionId: string; company: CompanyId }[];
}

/** 期限前（pending）だったときに確認し直すまでの最短の間隔（ms）。 */
const ENTRY_RECHECK_MIN_MS = 10;

/**
 * サーバーごとに、稼働中の待機用ルームの roomId。1サーバー1室に保つために使う。
 * サーバーの識別には、createGameServer ごとに1つ作られ同じサーバーのルームで共有される roomCapacity を使う
 * （キーとして使うだけで、枠は確保しないので対戦ルームの枠数には計上しない）。
 */
const activeMatchmakingRoomIds = new WeakMap<RoomCapacity, string>();

export abstract class MatchmakingRoom extends Room {
  /** このサーバーの対戦ルームで共有する枠管理（gameServer.ts の派生クラスが渡す）。空きの確認だけに使う。 */
  protected abstract readonly roomCapacity: RoomCapacity;

  /** 待機中の検索（sessionId → 検索）。受付順に並ぶ。 */
  private readonly searches = new Map<string, WaitingSearch>();

  messages = {
    [MATCHMAKING_MESSAGE.startSearch]: (client: Client) => this.startSearch(client),
    [MATCHMAKING_MESSAGE.cancelSearch]: (client: Client, request: CancelSearchRequest | undefined) =>
      this.cancelSearch(client, request),
  };

  /** 同じサーバーで待機用ルームが稼働中なら、2室目の作成を拒否する（確認と登録は同期処理の中で一度に行う）。 */
  onCreate() {
    const existing = activeMatchmakingRoomIds.get(this.roomCapacity);
    if (existing !== undefined) {
      console.log(`[MatchmakingRoom ${this.roomId}] 待機用ルーム ${existing} が稼働中のため作成を拒否`);
      throw new ServerError(ErrorCode.MATCHMAKE_UNHANDLED, "待機用ルームはすでにあります");
    }
    activeMatchmakingRoomIds.set(this.roomCapacity, this.roomId);
    console.log(`[MatchmakingRoom ${this.roomId}] 作成`);
  }

  private startSearch(client: Client) {
    const existing = this.searches.get(client.sessionId);
    if (existing) {
      // 同じ接続の重複要求：登録済みの検索をそのまま通知し直す（二重登録・期限の延長はしない）
      this.sendAccepted(client, existing);
      return;
    }
    if (!this.hasVacancy()) {
      // 満室の申込みは登録しないので、連続で送られてもログを増やさない
      const full: RoomsFullMessage = { searchId: null };
      client.send(MATCHMAKING_MESSAGE.roomsFull, full);
      return;
    }
    const search: WaitingSearch = {
      searchId: crypto.randomUUID(),
      endsAt: Date.now() + MATCH_WAIT_LIMIT_MS,
      state: "searching",
    };
    this.searches.set(client.sessionId, search);
    console.log(`[MatchmakingRoom ${this.roomId}] 検索受付 ${client.sessionId}（${search.searchId}）`);
    this.sendAccepted(client, search);
    this.tryPairing();
  }

  /**
   * 検索は接続ごとに持つので、古い searchId や別の接続の searchId では取り消せない。
   * 一致しない要求には何も返さず、ログも出さない（連続で送られてもログを増やさない）。
   * 組み合わせ処理中の検索も取り消せる（その組は成立させない）。
   */
  private cancelSearch(client: Client, request: CancelSearchRequest | undefined) {
    const current = this.searches.get(client.sessionId);
    if (!current || current.searchId !== request?.searchId) return;
    this.endSearch(client.sessionId);
    console.log(`[MatchmakingRoom ${this.roomId}] 検索取消 ${client.sessionId}（${current.searchId}）`);
    const message: SearchCancelledMessage = { searchId: current.searchId };
    client.send(MATCHMAKING_MESSAGE.searchCancelled, message);
  }

  /**
   * 検索を待機対象から外す（取消・切断・成立・組み合わせ時の満室。後続の期限切れもここを通す）。
   * 検索に付く後始末（期限のタイマーや確保した枠の解放など）は、後続でここにまとめる。通知は呼び出し側で行う。
   */
  private endSearch(sessionId: string): WaitingSearch | undefined {
    const search = this.searches.get(sessionId);
    this.searches.delete(sessionId);
    return search;
  }

  /**
   * 組み合わせ処理中でなく待機期限内の検索を、受付順に2件ずつ組み合わせる。
   * 選んだ2件は非同期処理に入る前に pairing 状態にするので、同じ検索が別の組に使われない。
   */
  private tryPairing() {
    for (;;) {
      const now = Date.now();
      const candidates: PairMember[] = [];
      for (const [sessionId, search] of this.searches) {
        if (search.state !== "searching" || now >= search.endsAt) continue;
        candidates.push({ sessionId, search });
        if (candidates.length === 2) break;
      }
      const [a, b] = candidates;
      if (!a || !b) return;
      if (!this.hasVacancy()) {
        // 割り当て時点で満室（13 4章）：2人とも「空きがありません」にする
        this.endPairAsFull([a, b]);
        continue;
      }
      a.search.state = "pairing";
      b.search.state = "pairing";
      void this.matchPair([a, b]);
    }
  }

  /**
   * 協力プレイ用ルームを作って2人分の席を予約し、両方そろったら matchFound を通知する。
   * 成立しなかったときの後始末（作ったルームの破棄・有効な検索を待機へ戻す）は finally の1か所で行う。
   */
  private async matchPair(pair: [PairMember, PairMember]) {
    let roomId: string | undefined;
    let matched = false;
    try {
      // 枠は CoopGameRoom の作成時に確保される（満室なら作成が拒否される）
      const room = await matchMaker.createRoom(COOP_GAME_ROOM, {}).catch((e: unknown) => {
        const reason = e instanceof Error ? e.message : String(e);
        if (this.hasVacancy()) {
          console.error(`[MatchmakingRoom ${this.roomId}] 組み合わせを中断（空きがあるのにルームを作成できない：${reason}）`);
        } else {
          console.log(`[MatchmakingRoom ${this.roomId}] 組み合わせを中断（満室：${reason}）`);
        }
        return undefined;
      });
      if (!room) {
        this.endPairAsFull(pair.filter((m) => this.isStillPairing(m)));
        return;
      }
      roomId = room.roomId;
      if (!this.isPairStillValid(pair)) return;

      const first = COMPANY_IDS[Math.random() < 0.5 ? 0 : 1]!;
      const companies = [first, getOtherCompany(first)] as const;
      const reservedAt = Date.now();
      const reservations = await Promise.all(
        companies.map((company) => matchMaker.reserveSeatFor(room, {}, { company } satisfies CoopSeatAuth)),
      );
      // 通知の直前に、両者の検索IDと期限、接続を確かめる
      if (!this.isPairStillValid(pair)) return;

      const entryEndsAt = reservedAt + COOP_SEAT_RESERVATION_SEC * 1000;
      pair.forEach((member, i) => {
        this.endSearch(member.sessionId);
        const message: MatchFoundMessage = {
          searchId: member.search.searchId,
          company: companies[i]!,
          entry: reservations[i]!,
          entryEndsAt,
          entryRemainingMs: remainingMs(entryEndsAt),
        };
        this.clients.getById(member.sessionId)?.send(MATCHMAKING_MESSAGE.matchFound, message);
      });
      matched = true;
      console.log(
        `[MatchmakingRoom ${this.roomId}] マッチ成立 ルーム ${roomId}（${pair[0].sessionId}:${companies[0]}社, ${pair[1].sessionId}:${companies[1]}社）`,
      );
      this.scheduleEntryCheck({
        roomId,
        entryEndsAt,
        members: pair.map((member, i) => ({ sessionId: member.sessionId, company: companies[i]! })),
      });
    } catch (e) {
      // 想定外のエラー：同じ組で作り直しを繰り返さないよう、この組は「空きがありません」で終える
      console.error(`[MatchmakingRoom ${this.roomId}] 組み合わせを中断（想定外のエラー）`, e);
      this.endPairAsFull(pair.filter((m) => this.isStillPairing(m)));
    } finally {
      if (!matched) {
        if (roomId) await this.disposeRoom(roomId);
        this.releasePair(pair);
      }
    }
  }

  /**
   * 入室期限に達したら checkEntry を呼ぶ。this.clock ではなく Node のタイマーを使う（unref でプロセスの終了は妨げない）。
   * 待機用ルームが破棄された後も動き、通知先はいなくても、協力プレイ用ルームの判定（閉じる処理と入室済みの人への通知）は行われる。
   */
  private scheduleEntryCheck(check: PendingEntryCheck, minDelayMs = 0) {
    const delay = Math.max(check.entryEndsAt - Date.now(), minDelayMs);
    setTimeout(() => void this.checkEntry(check), delay).unref();
  }

  /** 判定し、期限切れなら未入室の会社の人のうち待機用ルームに接続中の人へ entryExpired を送る（このファイル冒頭の説明を参照）。 */
  private async checkEntry(check: PendingEntryCheck) {
    const { roomId } = check;
    const result = await this.queryEntryDeadline(roomId, check.entryEndsAt);
    if (result?.status === "pending") {
      // タイマーが期限よりわずかに早かった：確認し直す
      this.scheduleEntryCheck(check, ENTRY_RECHECK_MIN_MS);
      return;
    }
    if (result?.status !== "expired") return;

    const entered = new Set(result.entered);
    const message: EntryExpiredMessage = { roomId };
    const targets = check.members
      .filter((member) => !entered.has(member.company))
      .flatMap((member) => this.clients.getById(member.sessionId) ?? []);
    for (const client of targets) client.send(MATCH_ENTRY_MESSAGE.entryExpired, message);
    console.log(
      `[MatchmakingRoom ${this.roomId}] 入室期限切れ ルーム ${roomId}（入室 ${[...entered].join("・") || "なし"}）→ 待機用ルームから ${targets.length}人に通知`,
    );
  }

  /**
   * 協力プレイ用ルームの checkEntryDeadline を呼ぶ。想定外の失敗は記録して undefined を返す。
   * 対象のルームがもうなければ、全員未入室の期限切れとみなす。だれも入室しないまま席予約が失効すると、
   * Colyseus がルームを先に破棄しているため。ただし、2人とも入室して期限前に退出した場合もルームはなくなるので、
   * その場合は期限切れと誤って扱う（後続で協力プレイ用ルームが判定までルームを残すようにすれば解消する）。
   * 破棄済みのルームを呼ぶと応答待ちの時間切れ（既定2秒）まで待たされるので、先に存在を確かめる。
   */
  private async queryEntryDeadline(roomId: string, entryEndsAt: UnixTimeMs): Promise<EntryDeadlineResult | undefined> {
    const vanished: EntryDeadlineResult = { status: "expired", entered: [] };
    if (!(await matchMaker.getRoomById(roomId))) return vanished;
    try {
      return await matchMaker.remoteRoomCall<CoopGameRoom, "checkEntryDeadline">(roomId, "checkEntryDeadline", [entryEndsAt]);
    } catch (e) {
      if (!(await matchMaker.getRoomById(roomId))) return vanished;
      console.error(`[MatchmakingRoom ${this.roomId}] 入室期限の判定に失敗 ルーム ${roomId}`, e);
      return undefined;
    }
  }

  /** 組の両方が有効か。どちらかが無効になっていたら記録する（後始末は呼び出し側の finally）。 */
  private isPairStillValid(pair: PairMember[]): boolean {
    if (pair.every((m) => this.isStillPairing(m))) return true;
    console.log(`[MatchmakingRoom ${this.roomId}] 組み合わせを中断（取消・切断・期限切れ）`);
    return false;
  }

  /**
   * 組み合わせ処理を始めたときの検索のまま（取消・切断・再検索・期限切れがない）か。
   * 同じオブジェクトが残っていれば、pairing 状態は releasePair まで変わらない。
   */
  private isStillPairing(member: PairMember): boolean {
    return (
      this.searches.get(member.sessionId) === member.search &&
      Date.now() < member.search.endsAt &&
      this.clients.getById(member.sessionId) !== undefined
    );
  }

  /** 組み合わせ時に満室だった検索を待機対象から外し、各自の検索IDを付けて roomsFull を送る。 */
  private endPairAsFull(members: PairMember[]) {
    for (const member of members) {
      this.endSearch(member.sessionId);
      const full: RoomsFullMessage = { searchId: member.search.searchId };
      this.clients.getById(member.sessionId)?.send(MATCHMAKING_MESSAGE.roomsFull, full);
    }
  }

  /** 成立しなかった組の、まだ有効な検索を待機に戻し、次の相手を探す。 */
  private releasePair(pair: PairMember[]) {
    for (const member of pair) {
      if (this.searches.get(member.sessionId) === member.search) member.search.state = "searching";
    }
    this.tryPairing();
  }

  /** 作った協力プレイ用ルームを破棄する（onDispose で枠が戻り、発行済みの席予約も使えなくなる）。 */
  private async disposeRoom(roomId: string) {
    try {
      await matchMaker.getLocalRoomById(roomId)?.disconnect();
    } catch (e) {
      console.error(`[MatchmakingRoom ${this.roomId}] ルーム ${roomId} の破棄に失敗`, e);
    }
  }

  /**
   * 全体に1室分の空きがあるか。RoomCapacity は上限値を公開しないので、確保してすぐに解放して確かめる。
   * 同期処理の中で確保と解放を済ませるので、ほかの申込みと競合せず、枠の計上も残らない（受付時点では確保しない）。
   */
  private hasVacancy(): boolean {
    const probe = this.roomCapacity.tryReserve("standard");
    if (!probe.ok) return false;
    probe.slot.release();
    return true;
  }

  private sendAccepted(client: Client, search: WaitingSearch) {
    const message: SearchAcceptedMessage = {
      searchId: search.searchId,
      endsAt: search.endsAt,
      remainingMs: remainingMs(search.endsAt),
    };
    client.send(MATCHMAKING_MESSAGE.searchAccepted, message);
  }

  onJoin(client: Client) {
    console.log(`[MatchmakingRoom ${this.roomId}] 入室 ${client.sessionId}`);
  }

  onLeave(client: Client, code?: number) {
    // 待機中に接続が切れたら、その接続の検索を待機対象から外す（組み合わせ処理中なら、その組は成立させない）
    this.endSearch(client.sessionId);
    console.log(`[MatchmakingRoom ${this.roomId}] 退出 ${client.sessionId} (code ${code})`);
  }

  onDispose() {
    // 自分が登録したルームのときだけ解除する（作成を拒否されたルームの onDispose では、既存ルームの登録を消さない）。
    // 拒否されたルームは動き出していないので、破棄のログも出さない（作成の連打でログを増やさない）
    if (activeMatchmakingRoomIds.get(this.roomCapacity) === this.roomId) {
      activeMatchmakingRoomIds.delete(this.roomCapacity);
      console.log(`[MatchmakingRoom ${this.roomId}] 破棄`);
    }
  }
}
