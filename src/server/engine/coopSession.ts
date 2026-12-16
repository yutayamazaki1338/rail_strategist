/**
 * 協力プレイ（人間2人）のゲーム進行と確定状態の管理（docs/14 4章・5章、docs/10 ROOM-01〜ROOM-03）。
 *
 * Colyseus に依存しない。時刻はすべて引数で受け取り、実時間の経過には依存しない。
 * タイマーの登録・解除と通知の送信は、このクラスを使うルーム（CoopGameRoom、後続）が担当する。
 *
 * - フェーズ：ready（両社の Ready 待ち）→ operation（サーバー時刻から60秒）→ 解決 → 次ターンの ready。
 *   25ターン目の解決で finished になる。開始前は status が matching、中断すると aborted になる。
 * - 受理した操作は会社別の未解決データとして保持し、解決の時点まで確定状態には反映しない。
 * - 解決は、両社の提出がそろった時点か、締切（resolveDue）の到達で、同じターンに一度だけ行う。
 *   未提出の会社は変更なし（既存の操作状態を引き継ぐ）として扱う。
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
  }

  /** 確定状態。読み取り専用で、変更しないこと（配信は getStateMessage などで会社別に組み立てる）。 */
  get state(): Readonly<GameState> {
    return this.game;
  }

  /** 確定状態の版。状態が変化したときだけ増える。 */
  get revision(): CoopRevision {
    return this.rev;
  }

  /** 操作フェーズの締切時刻（操作フェーズ以外は null）。ルームのタイマー登録に使う。 */
  get deadline(): UnixTimeMs | null {
    const { timer } = this.game.turnState;
    return timer.phase === "operation" ? timer.endsAt : null;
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
  private guard(turn: TurnNumber, phase: GamePhase): CoopRejection | null {
    const { status } = this.game;
    if (status === "finished" || status === "aborted") return reject("gameOver").rejection;
    if (status === "matching") return reject("notStarted").rejection;
    if (turn !== this.game.turnState.turn) return reject("staleTurn").rejection;
    if (this.phase !== phase) return reject("wrongPhase").rejection;
    return null;
  }

  /** Ready。両社がそろったら操作フェーズへ進み、now から60秒を締切にする。同じ会社の重複は受理するが何も変えない。 */
  ready(
    company: CompanyId,
    turn: TurnNumber,
    now: UnixTimeMs,
  ): CoopResult<{ accepted: CoopRequestAccepted; changed: boolean }> {
    const rejection = this.guard(turn, "ready");
    if (rejection) return { ok: false, rejection };

    const { turnState } = this.game;
    const changed = !turnState.readyByCompany[company];
    if (changed) {
      turnState.readyByCompany[company] = true;
      if (COMPANY_IDS.every((c) => turnState.readyByCompany[c])) {
        const durationSec = OPERATION_TIME_LIMIT_SEC;
        turnState.timer = { phase: "operation", startedAt: now, endsAt: now + durationSec * 1000, durationSec };
      }
      this.rev += 1;
    }
    return { ok: true, accepted: { turn, revision: this.rev }, changed };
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
    const rejection = this.guard(typeof requested === "number" ? requested : this.game.turnState.turn, "operation");
    if (rejection) return { ok: false, rejection };

    const { turnState } = this.game;
    if (turnState.timer.endsAt !== null && now >= turnState.timer.endsAt) return reject("deadlinePassed");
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

    const event = COMPANY_IDS.every((c) => turnState.submittedByCompany[c]) ? this.resolve(now) : null;
    return { ok: true, accepted: { turn: actions.turn, revision: this.rev }, event };
  }

  /**
   * 締切に到達していれば、そのターンを一度だけ解決する。操作フェーズでない、締切前、
   * または turn を指定して現在のターンと違う（古いタイマー）ときは何もしない（null）。
   */
  resolveDue(now: UnixTimeMs, turn?: TurnNumber): SessionEvent | null {
    if (this.game.status !== "playing" || this.phase !== "operation") return null;
    if (turn !== undefined && turn !== this.game.turnState.turn) return null;
    const { endsAt } = this.game.turnState.timer;
    if (endsAt === null || now < endsAt) return null;
    return this.resolve(now);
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
      this.pending = { A: null, B: null };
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
    this.pending = { A: null, B: null };
    this.rev += 1;
    return { gameId: this.game.gameId, turn: this.game.turnState.turn, reason };
  }

  /** 状態通知に添える同期情報。残り時間は操作フェーズのみ。 */
  getSyncInfo(now: UnixTimeMs): CoopSyncInfo {
    const endsAt = this.deadline;
    return { revision: this.rev, serverNow: now, remainingMs: endsAt === null ? null : Math.max(0, endsAt - now) };
  }

  /** 閲覧会社別の状態（coopInitialState の応答・coopStateUpdated の通知）。 */
  getStateMessage(company: CompanyId, now: UnixTimeMs): CoopStateMessage {
    return { ...this.getSyncInfo(now), view: buildClientGameView(this.game, company, this.lastResolution[company]) };
  }

  /** 閲覧会社別の解決結果（coopTurnResolved の通知）。解決後は操作フェーズではないので残り時間は null。 */
  getTurnResolvedMessage(outcome: TurnOutcome, company: CompanyId): CoopTurnResolvedMessage {
    return {
      revision: outcome.revision,
      serverNow: outcome.at,
      remainingMs: null,
      resolution: buildClientTurnResolution(outcome.prev, outcome.resolution, company),
    };
  }
}
