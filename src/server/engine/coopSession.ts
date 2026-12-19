/**
 * 協力プレイ（人間2人）のゲーム進行と確定状態の管理（docs/14 4章・5章、docs/10 ROOM-01〜ROOM-03）。
 *
 * Colyseus に依存しない。時刻はすべて引数で受け取り、実時間の経過には依存しない。
 * タイマーの登録・解除と通知の送信は、このクラスを使うルーム（CoopGameRoom、後続）が担当する。
 *
 * - 第1ターン：両社の Ready（ready）がそろうと、その時刻から各社60秒の操作が始まる。
 * - 第2ターン以降：各社が自分の演出の終了後に開始通知（beginTurn）を送り、サーバーが初回に受理した時刻から
 *   その会社の60秒を数える（再送で延長しない）。相手会社の開始は待たず、会社ごとに独立して操作できる。
 * - 会社別の開始時刻・締切はこのクラスだけが持ち、共有の確定状態（turnState.timer）には入れない（相手の締切を漏らさない）。
 *   各社へ返す同期情報（getSyncInfo）は、その会社自身の操作状態と残り時間だけを含む。
 * - 各社の操作は、確定済みか自社の締切の到達（resolveDue）で閉じる。両社とも閉じた時点で、同じターンに一度だけ解決する。
 *   未提出の会社は変更なし（既存の操作状態を引き継ぐ）として扱う。相手が開始していない間は解決しない
 *   （接続が続いたまま開始通知が届かない場合の打ち切りは未定）。
 * - 最終ターン（TOTAL_TURNS）の解決で finished になる。開始前は status が matching、中断すると aborted になる。
 * - 受理した操作は会社別の未解決データとして保持し、解決の時点まで確定状態には反映しない。
 * - 拒否理由は相手の列車・拠点・経路を推測できない一般的な文言にする。
 */

import { resolveSampleTurn } from "../../shared/engine/resolveSampleTurn";
import type { SampleTurnResolution } from "../../shared/engine/resolveSampleTurn";
import type {
  CoopAbortedMessage,
  CoopAbortReason,
  CoopRejection,
  CoopRejectCode,
  CoopRequestAccepted,
  CoopOperationStatus,
  CoopRevision,
  CoopStateMessage,
  CoopSyncInfo,
  CoopTurnResolvedMessage,
  TurnActions,
} from "../../shared/messages/protocol";
import type {
  CompanyId,
  GamePhase,
  GameState,
  PenaltyValues,
  PerCompany,
  ResolutionSummary,
  TurnNumber,
  UnixTimeMs,
} from "../../shared/types/game";
import { COMPANY_IDS, OPERATION_TIME_LIMIT_SEC } from "../../shared/types/game";
import type { TrainControl } from "../../shared/types/train";
import { applyTurnActions } from "./applyTurnActions";
import { buildClientGameView, buildClientTurnResolution, buildResolutionSummary } from "./clientGameView";

// ---------------------------------------------------------------------------
// 結果・イベントの型
// ---------------------------------------------------------------------------

/** 要求の結果。拒否のときは公開してよい理由だけを返す。 */
export type CoopResult<T> = ({ ok: true } & T) | { ok: false; rejection: CoopRejection };

/** 1ターンの解決結果（サーバー内部用。配信するときは会社別に変換する）。 */
export interface TurnOutcome {
  /** 解決したターン。 */
  turn: TurnNumber;
  /** 解決後の確定状態の revision。 */
  revision: CoopRevision;
  /** 解決したサーバー時刻。 */
  at: UnixTimeMs;
  /** 解決前の確定状態。 */
  prev: GameState;
  resolution: SampleTurnResolution;
}

/** 要求や締切の結果として起きた、全員へ知らせるべき出来事。 */
export type SessionEvent =
  | { type: "resolved"; outcome: TurnOutcome }
  | { type: "aborted"; message: CoopAbortedMessage };

/** ルームが保持する、ターン解決に渡す設定（難易度プリセットの値）。省略した項目は解決処理の既定値を使う。 */
export interface TurnRules {
  /** 減点要因ごとの減点値。 */
  penaltyValues?: PenaltyValues;
  /** 各社が毎ターン引く通常の山札の枚数。 */
  normalDrawsPerTurn?: number;
}

export interface CoopSessionOptions {
  /** ターン解決に渡す設定。セッション作成時に複製して保持するので、あとから呼び出し側が変更しても影響しない。 */
  turnRules?: TurnRules;
  /** ターン解決の関数。既定は resolveSampleTurn（テストで失敗を注入するために差し替えられる）。 */
  resolve?: typeof resolveSampleTurn;
}

const REJECT_MESSAGES: Record<CoopRejectCode, string> = {
  notSynced: "状態の同期が始まっていません",
  notStarted: "ゲームはまだ始まっていません",
  gameOver: "ゲームは終了しています",
  wrongPhase: "現在は受け付けられません",
  staleTurn: "対象のターンが現在のターンと一致しません",
  alreadySubmitted: "このターンの操作はすでに確定しています",
  deadlinePassed: "操作の受付は締め切られました",
  invalidActions: "操作の内容が正しくありません",
};

function reject(code: CoopRejectCode): { ok: false; rejection: CoopRejection } {
  return { ok: false, rejection: { code, message: REJECT_MESSAGES[code] } };
}

// ---------------------------------------------------------------------------
// 操作の実行時検証
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseControl(value: unknown): TrainControl | null {
  if (!isRecord(value)) return null;
  const { motion, selectedEdgeId } = value;
  if (motion !== "go" && motion !== "stop") return null;
  if (selectedEdgeId !== null && typeof selectedEdgeId !== "string") return null;
  return { motion, selectedEdgeId };
}

/** クライアントから届いた値を TurnActions として検証し、余分な項目を除いたコピーを返す。不正なら null。 */
function parseTurnActions(raw: unknown): TurnActions | null {
  if (!isRecord(raw) || !Number.isInteger(raw.turn)) return null;
  if (!isRecord(raw.trains) || !isRecord(raw.exitReservations)) return null;

  const trains: [string, TrainControl][] = [];
  for (const [id, value] of Object.entries(raw.trains)) {
    const control = parseControl(value);
    if (!control) return null;
    trains.push([id, control]);
  }
  const exitReservations: [string, string[]][] = [];
  for (const [id, value] of Object.entries(raw.exitReservations)) {
    if (!Array.isArray(value) || !value.every((edgeId) => typeof edgeId === "string")) return null;
    exitReservations.push([id, [...value]]);
  }
  // fromEntries は "__proto__" なども通常の項目として作る
  return {
    turn: raw.turn as number,
    trains: Object.fromEntries(trains),
    exitReservations: Object.fromEntries(exitReservations),
  };
}

// ---------------------------------------------------------------------------
// セッション
// ---------------------------------------------------------------------------

export class CoopSession {
  private game: GameState;
  private rev: CoopRevision = 1;
  /** 受理済みで、まだ確定状態に反映していない操作（会社別。相手には非公開）。 */
  private pending: PerCompany<TurnActions | null> = { A: null, B: null };
  /** 会社別の、現在のターンの操作の開始時刻と締切（開始通知の初回受理時刻から計る）。未開始は null。相手には非公開。 */
  private own: PerCompany<{ startedAt: UnixTimeMs; endsAt: UnixTimeMs } | null> = { A: null, B: null };
  /** 会社別の、現在のターンで自社の締切に到達して操作を閉じたか。 */
  private timedOut: PerCompany<boolean> = { A: false, B: false };
  /** 会社ごとの、直近の解決結果のうち公開できる部分。 */
  private lastResolution: PerCompany<ResolutionSummary | null> = { A: null, B: null };
  private readonly resolveTurn: typeof resolveSampleTurn;
  private readonly turnRules: TurnRules;

  /** initial は複製して持つ（呼び出し側の状態は変更しない）。status は matching であること。 */
  constructor(initial: GameState, options: CoopSessionOptions = {}) {
    if (initial.status !== "matching") throw new Error("開始前（matching）の状態を渡してください");
    this.game = structuredClone(initial);
    this.resolveTurn = options.resolve ?? resolveSampleTurn;
    this.turnRules = structuredClone(options.turnRules ?? {});
    // 公開する発生予定人数を、解決で実際に引く枚数にそろえる
    if (this.turnRules.normalDrawsPerTurn !== undefined) this.game.normalDrawsPerTurn = this.turnRules.normalDrawsPerTurn;
  }

  /** 確定状態。読み取り専用で、変更しないこと（配信は getStateMessage などで会社別に組み立てる）。 */
  get state(): Readonly<GameState> {
    return this.game;
  }

  /** 確定状態の版。状態が変化したときだけ増える。 */
  get revision(): CoopRevision {
    return this.rev;
  }

  /**
   * 未処理の締切のうち、もっとも近い時刻。操作を開始していて、まだ確定も時間切れ処理もしていない会社の締切が対象
   * （なければ null）。ルームのタイマー登録に使う。片社が締め切られたあとは、残りの会社の締切を返す。
   */
  get deadline(): UnixTimeMs | null {
    if (this.game.status !== "playing") return null;
    const pending = COMPANY_IDS.flatMap((c) => {
      const own = this.own[c];
      return own && !this.game.turnState.submittedByCompany[c] && !this.timedOut[c] ? [own.endsAt] : [];
    });
    return pending.length > 0 ? Math.min(...pending) : null;
  }

  /** 会社の操作が閉じているか（確定済み・時間切れ。締切時刻を過ぎていれば、処理前でも閉じたものとして扱う）。 */
  private isClosed(company: CompanyId, now: UnixTimeMs): boolean {
    const own = this.own[company];
    if (!own) return false;
    return this.game.turnState.submittedByCompany[company] || this.timedOut[company] || now >= own.endsAt;
  }

  /** 両社の操作が閉じているか（解決の条件）。 */
  private allClosed(now: UnixTimeMs): boolean {
    return COMPANY_IDS.every((c) => this.isClosed(c, now));
  }

  /** 会社の操作を始める（開始時刻と、そこから60秒の締切を記録）。共有の局面も操作フェーズにする。 */
  private startOperation(company: CompanyId, now: UnixTimeMs): void {
    this.own[company] = { startedAt: now, endsAt: now + OPERATION_TIME_LIMIT_SEC * 1000 };
    this.enterOperation(now);
  }

  /** ターン単位の未解決の操作と会社別の開始・締切を消す（解決・中断のとき）。 */
  private resetTurnScope(): void {
    this.pending = { A: null, B: null };
    this.own = { A: null, B: null };
    this.timedOut = { A: false, B: false };
  }

  /** 会社自身の、現在のターンの操作状態。 */
  private operationOf(company: CompanyId, now: UnixTimeMs): CoopOperationStatus {
    if (this.game.status === "finished" || this.game.status === "aborted") return "closed";
    if (this.game.status !== "playing" || !this.own[company]) return "notStarted";
    return this.isClosed(company, now) ? "closed" : "operating";
  }

  private get phase(): GamePhase {
    return this.game.turnState.timer.phase;
  }

  /** 両社の入室がそろったときに呼ぶ。matching → playing（第1ターンの Ready 待ち）。変更したら true。 */
  start(now: UnixTimeMs): boolean {
    if (this.game.status !== "matching") return false;
    this.game.status = "playing";
    this.game.turnState.timer = { phase: "ready", startedAt: now, endsAt: null, durationSec: null };
    this.rev += 1;
    return true;
  }

  /** 要求の共通チェック（ゲーム状態・対象ターン・フェーズ）。問題なければ null。 */
  private guard(turn: TurnNumber, phases: readonly GamePhase[]): CoopRejection | null {
    const { status } = this.game;
    if (status === "finished" || status === "aborted") return reject("gameOver").rejection;
    if (status === "matching") return reject("notStarted").rejection;
    if (turn !== this.game.turnState.turn) return reject("staleTurn").rejection;
    if (!phases.includes(this.phase)) return reject("wrongPhase").rejection;
    return null;
  }

  /** 両社の操作が始まったとき（共有の局面だけ）。共有の timer には会社別の締切を入れない。 */
  private enterOperation(now: UnixTimeMs): void {
    if (this.phase === "operation") return;
    this.game.turnState.timer = { phase: "operation", startedAt: now, endsAt: null, durationSec: OPERATION_TIME_LIMIT_SEC };
  }

  /**
   * Ready（第1ターンの開始のみ）。両社がそろったら操作フェーズへ進み、now から各社60秒を締切にする。
   * 第2ターン以降は beginTurn を使うので、ここでは wrongPhase で拒否する。同じ会社の重複は受理するが何も変えない。
   */
  ready(
    company: CompanyId,
    turn: TurnNumber,
    now: UnixTimeMs,
  ): CoopResult<{ accepted: CoopRequestAccepted; changed: boolean }> {
    const rejection = this.guard(turn, ["ready"]);
    if (rejection) return { ok: false, rejection };
    if (turn !== 1) return reject("wrongPhase");

    const { turnState } = this.game;
    const changed = !turnState.readyByCompany[company];
    if (changed) {
      turnState.readyByCompany[company] = true;
      if (COMPANY_IDS.every((c) => turnState.readyByCompany[c])) {
        for (const c of COMPANY_IDS) this.startOperation(c, now);
      }
      this.rev += 1;
    }
    return { ok: true, accepted: { turn, revision: this.rev }, changed };
  }

  /**
   * 操作の開始（第2ターン以降）。各社が自分の演出の終了後に送る。初回の受理時刻から、その会社だけの
   * 60秒を数える。相手会社の開始は待たない。同じ会社の重複・再送は受理するが、開始時刻も締切も変えない。
   * 第1ターンは ready を使うので wrongPhase で拒否する。
   */
  beginTurn(
    company: CompanyId,
    turn: TurnNumber,
    now: UnixTimeMs,
  ): CoopResult<{ accepted: CoopRequestAccepted; changed: boolean }> {
    const rejection = this.guard(turn, ["ready", "operation"]);
    if (rejection) return { ok: false, rejection };
    if (turn === 1) return reject("wrongPhase");

    if (this.own[company]) return { ok: true, accepted: { turn, revision: this.rev }, changed: false };
    this.startOperation(company, now);
    this.rev += 1;
    return { ok: true, accepted: { turn, revision: this.rev }, changed: true };
  }

  /**
   * 操作の確定。検証して受理した操作は未解決のまま保持する。両社の提出がそろったら、その場で一度だけ解決する。
   * 締切以降の提出は拒否する（締切の解決は resolveDue で行う）。
   */
  submit(
    company: CompanyId,
    raw: unknown,
    now: UnixTimeMs,
  ): CoopResult<{ accepted: CoopRequestAccepted; event: SessionEvent | null }> {
    // 対象ターンを読めない壊れたペイロードは、状態・フェーズの確認後に invalidActions として拒否する
    const requested = isRecord(raw) ? raw.turn : undefined;
    const rejection = this.guard(typeof requested === "number" ? requested : this.game.turnState.turn, ["operation"]);
    if (rejection) return { ok: false, rejection };

    const { turnState } = this.game;
    // 自社の操作が始まっていない（開始通知の受理前）ときは受け付けない
    const own = this.own[company];
    if (!own) return reject("wrongPhase");
    if (this.timedOut[company] || now >= own.endsAt) return reject("deadlinePassed");
    if (turnState.submittedByCompany[company]) return reject("alreadySubmitted");

    const actions = parseTurnActions(raw);
    if (!actions) return reject("invalidActions");
    try {
      // 確定状態は変えず、反映できるかだけを確かめる
      applyTurnActions(this.game, actions, company);
    } catch {
      return reject("invalidActions");
    }

    this.pending[company] = actions;
    turnState.submittedByCompany[company] = true;
    this.rev += 1;

    const event = this.allClosed(now) ? this.resolve(now) : null;
    return { ok: true, accepted: { turn: actions.turn, revision: this.rev }, event };
  }

  /**
   * 自社の締切に到達した会社の操作を閉じ、両社とも閉じたらそのターンを一度だけ解決する。
   * 片社だけが閉じたときは解決せず（null）、会社別の状態と revision だけを更新する（呼び出し側は revision の変化で再通知する）。
   * 操作フェーズでない、どの締切にも未到達、または turn を指定して現在のターンと違う（古いタイマー）ときは何もしない。
   */
  resolveDue(now: UnixTimeMs, turn?: TurnNumber): SessionEvent | null {
    if (this.game.status !== "playing" || this.phase !== "operation") return null;
    if (turn !== undefined && turn !== this.game.turnState.turn) return null;
    let closed = false;
    for (const company of COMPANY_IDS) {
      const own = this.own[company];
      if (own && !this.game.turnState.submittedByCompany[company] && !this.timedOut[company] && now >= own.endsAt) {
        this.timedOut[company] = true;
        closed = true;
      }
    }
    if (closed) this.rev += 1;
    return this.allClosed(now) ? this.resolve(now) : null;
  }

  /**
   * 受理済みの操作を A社・B社の順に反映して、1ターンを解決する。
   * すべて成功してから確定状態をまとめて更新し、失敗したら何も更新せずゲームを中断する。
   */
  private resolve(now: UnixTimeMs): SessionEvent {
    const prev = this.game;
    try {
      let applied = prev;
      for (const company of COMPANY_IDS) {
        const actions = this.pending[company];
        if (actions) applied = applyTurnActions(applied, actions, company);
      }
      const resolution = this.resolveTurn(applied, this.turnRules.penaltyValues, now, this.turnRules.normalDrawsPerTurn);
      const summaries: PerCompany<ResolutionSummary> = {
        A: buildResolutionSummary(prev, resolution, "A"),
        B: buildResolutionSummary(prev, resolution, "B"),
      };

      this.game = resolution.state;
      this.resetTurnScope();
      this.lastResolution = summaries;
      this.rev += 1;
      return { type: "resolved", outcome: { turn: prev.turnState.turn, revision: this.rev, at: now, prev, resolution } };
    } catch (e) {
      console.error("[CoopSession] ターンの解決に失敗", e);
      return { type: "aborted", message: this.abort("internalError", now)! };
    }
  }

  /** ゲームを中断する。終了・中断済みなら何もせず null。 */
  abort(reason: CoopAbortReason, now: UnixTimeMs): CoopAbortedMessage | null {
    if (this.game.status === "finished" || this.game.status === "aborted") return null;
    this.game.status = "aborted";
    this.game.endedAt = now;
    this.resetTurnScope();
    this.rev += 1;
    return { gameId: this.game.gameId, turn: this.game.turnState.turn, reason };
  }

  /** 状態通知に添える同期情報。会社自身の操作状態と、操作中のときだけ自社の残り時間を返す（相手の締切は含めない）。 */
  getSyncInfo(company: CompanyId, now: UnixTimeMs): CoopSyncInfo {
    const operation = this.operationOf(company, now);
    const own = this.own[company];
    const remainingMs = operation === "operating" && own ? Math.max(0, own.endsAt - now) : null;
    return { revision: this.rev, serverNow: now, remainingMs, operation };
  }

  /** 閲覧会社別の状態（coopInitialState の応答・coopStateUpdated の通知）。 */
  getStateMessage(company: CompanyId, now: UnixTimeMs): CoopStateMessage {
    return { ...this.getSyncInfo(company, now), view: buildClientGameView(this.game, company, this.lastResolution[company]) };
  }

  /** 閲覧会社別の解決結果（coopTurnResolved の通知）。解決後は次ターンの開始前（終了時は終了済み）なので残り時間は null。 */
  getTurnResolvedMessage(outcome: TurnOutcome, company: CompanyId): CoopTurnResolvedMessage {
    return {
      revision: outcome.revision,
      serverNow: outcome.at,
      remainingMs: null,
      operation: this.operationOf(company, outcome.at),
      resolution: buildClientTurnResolution(outcome.prev, outcome.resolution, company),
    };
  }
}
