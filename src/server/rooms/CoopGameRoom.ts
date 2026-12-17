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
 *
 * ゲーム状態の同期（docs/14 4章〜6章、docs/03 工程6）と初期配置（docs/16）は、人同士のルーム（requiredHumans 2）だけに適用する。
 * - ルームごとに、固定プリセット（config/presets/normal.json）から初期状態を作り、CoopSession（確定状態の唯一の保持者）に持たせる。
 *   両社の入室がそろったら開始する。GameState は外へ出さず、受信者ごとに組み立てた状態（COOP_MESSAGE）を、`coopInitialState` で同期を開始したクライアントへだけ送る。
 * - 担当会社は席予約時の認証データ（auth）だけで決める。クライアントが会社を申告する手段はない。
 * - 操作の締切（会社ごとに、第1ターンは両社のReady、第2ターン以降は各社の開始通知（coopBeginTurn）の受理から60秒）は
 *   room clock のタイマーで処理する。未処理の最も近い締切を1つだけ予約し、片社の締切後は残りの締切を予約し直す。
 *   解決・中断・破棄で必ず解除する。
 * - ゲーム開始後に一方が退出したら、再接続や Bot 引き継ぎはせずに中断（coopAborted）してルームを閉じる。
 * Bot 相手のルームは同期を行わず、同期メッセージの要求は拒否する。
 */

import { type Client, type Delayed, ErrorCode, type MessageContext, Room, ServerError } from "@colyseus/core";
import { createPresetGameState } from "../../shared/engine/createPresetGameState";
import type {
  CoopAbortedMessage,
  CoopRejection,
  EntryExpiredMessage,
} from "../../shared/messages/protocol";
import { COOP_MESSAGE, MATCH_ENTRY_MESSAGE } from "../../shared/messages/protocol";
import type { CompanyId, DifficultyPreset, UnixTimeMs } from "../../shared/types/game";
import { COMPANY_IDS } from "../../shared/types/game";
import type { SessionEvent } from "../engine/coopSession";
import { CoopSession } from "../engine/coopSession";
import { loadPreset } from "../engine/loadPreset";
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

/** ルームの状態が理由の拒否（ゲーム進行側の拒否理由は CoopSession が返す）。 */
const NOT_STARTED: CoopRejection = { code: "notStarted", message: "ゲームはまだ始まっていません" };
const NOT_SYNCED: CoopRejection = { code: "notSynced", message: "状態の同期が始まっていません" };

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

  /** ゲームの進行と確定状態（人同士のルームだけ。Bot 相手のルームは持たない）。 */
  private session?: CoopSession;

  /** `coopInitialState` を要求して同期を開始したクライアント（sessionId）。状態の通知はここにだけ送る。 */
  private readonly synced = new Set<string>();

  /** 未処理の最も近い締切のタイマー（常に1つ）。解決・中断・破棄で解除する。 */
  private deadlineTimer?: Delayed;

  messages = {
    // ハンドラの戻り値が request への応答になる。拒否は ctx.reject で返す
    [COOP_MESSAGE.initialState]: (client: Client, _payload: unknown, ctx: MessageContext) =>
      this.onInitialStateRequest(client, ctx),
    [COOP_MESSAGE.ready]: (client: Client, payload: unknown, ctx: MessageContext) =>
      this.onReadyRequest(client, payload, ctx),
    [COOP_MESSAGE.beginTurn]: (client: Client, payload: unknown, ctx: MessageContext) =>
      this.onBeginTurnRequest(client, payload, ctx),
    [COOP_MESSAGE.commitTurn]: (client: Client, payload: unknown, ctx: MessageContext) =>
      this.onCommitTurnRequest(client, payload, ctx),
  };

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
   * 枠を確保したあとの初期化：人同士のルームでは、難易度プリセットからルームごとの初期ゲーム状態を作り、種はサーバーが選ぶ。
   * プリセットの検証に失敗したら例外を投げ、ルームの作成を拒否する（枠は onCreate が戻す）。
   * 派生クラスで差し替えられる（初期化失敗時に枠が戻ることの確認に使う）。
   */
  protected initialize(): void {
    if (this.requiredHumans !== 2) return;
    const preset = this.loadGamePreset();
    this.session = new CoopSession(
      createPresetGameState(preset, {
        gameId: this.roomId,
        now: Date.now(),
        seed: crypto.getRandomValues(new Uint32Array(1))[0]!,
        mode: "multi",
      }),
      { turnRules: { penaltyValues: preset.penaltyValues, normalDrawsPerTurn: preset.deck.normalDrawsPerTurn } },
    );
  }

  /** このルームのゲーム設定（固定プリセット）。ルーム作成時に一度だけ読み、以後は読み直さない。派生クラスで差し替えられる。 */
  protected loadGamePreset(): DifficultyPreset {
    return loadPreset();
  }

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

    // 両社の入室がそろったらゲームを始め、すでに同期を始めている人へ知らせる
    const entered = new Set([company, ...this.clients.filter((c) => c !== client).map(companyOf).filter(isCompanyId)]);
    if (this.session && entered.size >= this.requiredHumans && this.session.start(Date.now())) {
      console.log(`[CoopGameRoom ${this.roomId}] 両社が入室したためゲームを開始`);
      this.sendStateUpdates();
    }
  }

  // -------------------------------------------------------------------------
  // 通信メッセージ（docs/14 5章）
  // -------------------------------------------------------------------------

  /** 要求を送った会社とセッションを返す。ゲームの同期がないルーム・未同期の人は拒否理由を返す。 */
  private resolveRequest(
    client: Client,
    requireSynced: boolean,
  ): { session: CoopSession; company: CompanyId } | CoopRejection {
    const company = companyOf(client);
    if (!this.session || !isCompanyId(company)) return NOT_STARTED;
    if (requireSynced && !this.synced.has(client.sessionId)) return NOT_SYNCED;
    return { session: this.session, company };
  }

  /** 同期を開始し、本人の担当会社向けの現在の状態を返す。要求を繰り返しても状態は変わらない。 */
  private onInitialStateRequest(client: Client, ctx: MessageContext) {
    const request = this.resolveRequest(client, false);
    if ("code" in request) return ctx.reject(request);
    this.synced.add(client.sessionId);
    return request.session.getStateMessage(request.company, Date.now());
  }

  private onReadyRequest(client: Client, payload: unknown, ctx: MessageContext) {
    const request = this.resolveRequest(client, true);
    if ("code" in request) return ctx.reject(request);
    const turn = typeof payload === "object" && payload !== null ? (payload as { turn?: unknown }).turn : undefined;
    const result = request.session.ready(request.company, typeof turn === "number" ? turn : Number.NaN, Date.now());
    if (!result.ok) return ctx.reject(result.rejection);
    if (result.changed) {
      this.armDeadlineTimer();
      this.sendStateUpdates();
    }
    return result.accepted;
  }

  /** 第2ターン以降の操作開始。会社は席予約から決め、開始時刻と締切はサーバーの受理時刻で決める。再送は何も変えない。 */
  private onBeginTurnRequest(client: Client, payload: unknown, ctx: MessageContext) {
    const request = this.resolveRequest(client, true);
    if ("code" in request) return ctx.reject(request);
    const turn = typeof payload === "object" && payload !== null ? (payload as { turn?: unknown }).turn : undefined;
    const result = request.session.beginTurn(request.company, typeof turn === "number" ? turn : Number.NaN, Date.now());
    if (!result.ok) return ctx.reject(result.rejection);
    if (result.changed) {
      this.armDeadlineTimer();
      this.sendStateUpdates();
    }
    return result.accepted;
  }

  private onCommitTurnRequest(client: Client, payload: unknown, ctx: MessageContext) {
    const request = this.resolveRequest(client, true);
    if ("code" in request) return ctx.reject(request);
    const result = request.session.submit(request.company, payload, Date.now());
    if (!result.ok) return ctx.reject(result.rejection);
    if (result.event) this.handleEvent(result.event);
    else {
      // 提出した会社の締切は処理済みになったので、残りの締切に予約を合わせる
      this.armDeadlineTimer();
      this.sendStateUpdates();
    }
    return result.accepted;
  }

  /** 同期を開始した各クライアントへ、その人の担当会社向けの状態を送る（全体への一斉送信はしない）。 */
  private sendStateUpdates() {
    const { session } = this;
    if (!session) return;
    const now = Date.now();
    for (const client of this.clients) {
      const company = companyOf(client);
      if (isCompanyId(company) && this.synced.has(client.sessionId)) {
        client.send(COOP_MESSAGE.stateUpdated, session.getStateMessage(company, now));
      }
    }
  }

  /** ターンの解決結果、またはゲームの中断を、同期を開始した各クライアントへ配信する。 */
  private handleEvent(event: SessionEvent) {
    if (event.type === "aborted") {
      this.notifyAborted(event.message);
      return;
    }
    this.clearDeadlineTimer();
    const { session } = this;
    if (!session) return;
    console.log(`[CoopGameRoom ${this.roomId}] ターン${event.outcome.turn}を解決`);
    for (const client of this.clients) {
      const company = companyOf(client);
      if (isCompanyId(company) && this.synced.has(client.sessionId)) {
        client.send(COOP_MESSAGE.turnResolved, session.getTurnResolvedMessage(event.outcome, company));
      }
    }
  }

  /** 中断を通知し、タイマーを解除してルームを閉じる（枠は onDispose で戻る）。 */
  private notifyAborted(message: CoopAbortedMessage) {
    this.clearDeadlineTimer();
    for (const client of this.clients) {
      if (this.synced.has(client.sessionId)) client.send(COOP_MESSAGE.aborted, message);
    }
    console.log(`[CoopGameRoom ${this.roomId}] ゲームを中断（${message.reason}）してルームを閉じる`);
    this.disconnect().catch((e) => console.error(`[CoopGameRoom ${this.roomId}] ルームを閉じられない`, e));
  }

  // -------------------------------------------------------------------------
  // 操作の締切（会社別）
  // -------------------------------------------------------------------------

  /**
   * 未処理の締切のうち、もっとも近いものにタイマーを合わせる（既存のタイマーは解除して張り直す）。
   * 未処理の締切がなければ（操作が始まっていない・全社が確定済み・解決後）タイマーは残さない。
   */
  private armDeadlineTimer() {
    const { session } = this;
    this.clearDeadlineTimer();
    const deadline = session?.deadline ?? null;
    if (!session || deadline === null) return;
    const turn = session.state.turnState.turn;
    this.deadlineTimer = this.clock.setTimeout(() => this.onDeadline(turn), Math.max(0, deadline - Date.now()));
  }

  private clearDeadlineTimer() {
    this.deadlineTimer?.clear();
    this.deadlineTimer = undefined;
  }

  /**
   * 締切のタイマーの発火。対象ターンを指定するので、古いタイマーは何もしない。両社が閉じていれば解決し、
   * 片社だけ時間切れのときは、その会社へ状態を通知して、残りの会社の締切に予約し直す。
   * タイマーが締切より早く発火した場合も同じターンなら張り直す。
   * タイマーの例外はサーバーを止めてしまうので、ここで受けて中断にする。
   */
  private onDeadline(turn: number) {
    this.deadlineTimer = undefined;
    const { session } = this;
    if (!session) return;
    try {
      const revision = session.revision;
      const event = session.resolveDue(Date.now(), turn);
      if (event) this.handleEvent(event);
      else if (session.state.turnState.turn === turn) {
        if (session.revision !== revision) this.sendStateUpdates();
        this.armDeadlineTimer();
      }
    } catch (e) {
      console.error(`[CoopGameRoom ${this.roomId}] 締切の処理に失敗`, e);
      const message = session.abort("internalError", Date.now());
      if (message) this.notifyAborted(message);
    }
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
    // ゲーム開始後（両社が入室済み）の退出は、入室期限切れではなくゲームの中断として扱う
    if (this.session && this.session.state.status !== "matching") return { status: "continued" };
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
    this.synced.delete(client.sessionId);
    // ゲーム中の退出・切断は、再接続や Bot 引き継ぎをせずに中断する（開始前・終了後・中断済みは何もしない）
    if (this.session?.state.status === "playing") {
      const message = this.session.abort("participantLeft", Date.now());
      if (message) this.notifyAborted(message);
    }
  }

  onDispose() {
    this.clearDeadlineTimer();
    this.synced.clear();
    this.slot?.release();
    console.log(`[CoopGameRoom ${this.roomId}] 破棄`);
  }
}
