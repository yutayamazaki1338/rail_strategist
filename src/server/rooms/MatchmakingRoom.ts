/**
 * 協力プレイの待機用ルーム（相手検索。docs/13_matchmaking_requirements.md 2章・4章、docs/03 工程2）。
 *
 * 検索開始の受付とキャンセルを扱う。
 * - `MATCHMAKING_MESSAGE.startSearch` を受け付ける。全体に空きがなければ `roomsFull`（searchId: null）を返す。
 * - 空きがあれば、サーバーで検索IDと待機期限（{@link MATCH_WAIT_LIMIT_MS}）を決めて、申込者に `searchAccepted` を返す。
 *   同じ接続から重ねて要求されても、二重登録も期限の延長もしない。
 * - `MATCHMAKING_MESSAGE.cancelSearch` は、送信者の現在の検索と searchId が一致したときだけ取り消し、
 *   `searchCancelled` を返す（13 2章-2）。取消後の startSearch は、新しい検索IDと期限で受け付ける。
 * - 待機用ルームは対戦ルームの枠を使わない。検索受付の時点でも協力プレイ用ルームの枠は確保しない（空きの確認だけ）。
 * - 待機中の検索はこのルームが持つ。組み合わせの相手が見えるよう、待機用ルームは1サーバーに同時に1室だけにする。
 *   joinOrCreate は既存の1室に集まり（maxClients は既定の上限なし）、2室目の作成（create）は onCreate で拒否する。
 *   破棄されたら、次の作成を受け付ける。複数プロセスに分ける構成は対象外。
 *
 * 2人の組み合わせ、席予約の発行、60秒満了時の Bot への切り替えは後続。
 */

import { type Client, ErrorCode, Room, ServerError } from "@colyseus/core";
import type {
  CancelSearchRequest,
  RoomsFullMessage,
  SearchAcceptedMessage,
  SearchCancelledMessage,
  SearchId,
} from "../../shared/messages/protocol";
import { MATCHMAKING_MESSAGE } from "../../shared/messages/protocol";
import type { UnixTimeMs } from "../../shared/types/game";
import type { RoomCapacity } from "./roomCapacity";

/** 相手検索の待機時間（ms。FR-03、13 2章-1）。 */
export const MATCH_WAIT_LIMIT_MS = 60_000;

/** 待機中の検索（1接続につき1件）。 */
interface WaitingSearch {
  searchId: SearchId;
  /** 待機期限（サーバー時刻）。重複要求でも変えない。 */
  endsAt: UnixTimeMs;
}

/**
 * サーバーごとに、稼働中の待機用ルームの roomId。1サーバー1室に保つために使う。
 * サーバーの識別には、createGameServer ごとに1つ作られ同じサーバーのルームで共有される roomCapacity を使う
 * （キーとして使うだけで、枠は確保しないので対戦ルームの枠数には計上しない）。
 */
const activeMatchmakingRoomIds = new WeakMap<RoomCapacity, string>();

export abstract class MatchmakingRoom extends Room {
  /** このサーバーの対戦ルームで共有する枠管理（gameServer.ts の派生クラスが渡す）。空きの確認だけに使う。 */
  protected abstract readonly roomCapacity: RoomCapacity;

  /** 待機中の検索（sessionId → 検索）。 */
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
    const search: WaitingSearch = { searchId: crypto.randomUUID(), endsAt: Date.now() + MATCH_WAIT_LIMIT_MS };
    this.searches.set(client.sessionId, search);
    console.log(`[MatchmakingRoom ${this.roomId}] 検索受付 ${client.sessionId}（${search.searchId}）`);
    this.sendAccepted(client, search);
  }

  /**
   * 検索は接続ごとに持つので、古い searchId や別の接続の searchId では取り消せない。
   * 一致しない要求には何も返さず、ログも出さない（連続で送られてもログを増やさない）。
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
   * 検索を待機対象から外す（取消・切断。後続の組み合わせ・期限切れもここを通す）。
   * 検索に付く後始末（期限のタイマーや確保した枠の解放など）は、後続でここにまとめる。通知は呼び出し側で行う。
   */
  private endSearch(sessionId: string): WaitingSearch | undefined {
    const search = this.searches.get(sessionId);
    this.searches.delete(sessionId);
    return search;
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
      remainingMs: Math.max(0, search.endsAt - Date.now()),
    };
    client.send(MATCHMAKING_MESSAGE.searchAccepted, message);
  }

  onJoin(client: Client) {
    console.log(`[MatchmakingRoom ${this.roomId}] 入室 ${client.sessionId}`);
  }

  onLeave(client: Client, code?: number) {
    // 待機中に接続が切れたら、その接続の検索を待機対象から外す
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
