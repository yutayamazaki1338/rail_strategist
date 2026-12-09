/**
 * クライアント〜サーバ間のルーム名・メッセージ名と payload の型。
 * - ソロの対戦ルーム（GAME_ROOM・MESSAGE）：docs/12_solo_integration_design.md
 * - 協力プレイのマッチング（MATCHMAKING_ROOM・COOP_GAME_ROOM・MATCHMAKING_MESSAGE）：docs/13_matchmaking_requirements.md
 */

import type { SampleTurnResolution } from "../engine/resolveSampleTurn";
import type { EdgeId, NodeId, TrainId } from "../types/board";
import type { CompanyId, GameState, TurnNumber, UnixTimeMs } from "../types/game";
import type { TrainControl } from "../types/train";

/** 対戦ルームの登録名。 */
export const GAME_ROOM = "game";

/** メッセージ名。 */
export const MESSAGE = {
  /** 初期状態の要求と応答（Colyseus の request/response。クライアントは `room.request` で受け取る）。 */
  initialState: "initialState",
  /** 操作確定の要求と、1ターン解決した結果の応答（request/response）。 */
  commitTurn: "commitTurn",
} as const;

/** `MESSAGE.initialState` の応答。 */
export interface InitialStateMessage {
  /** 今回はソロの検証用盤面をそのまま送る。秘匿フィルタリング（ClientGameView）は後続。 */
  state: GameState;
}

/**
 * `MESSAGE.commitTurn` の要求：1ターン分の自社の操作。
 * 含まれない列車・拠点は前ターンの状態を引き継ぐ（00 5.1章）。
 */
export interface TurnActions {
  /** 操作の対象ターン。現在のターンと一致しなければ拒否される。 */
  turn: TurnNumber;
  /** 盤面上の自社の列車ごとの操作状態。 */
  trains: Record<TrainId, TrainControl>;
  /** 自社の拠点（車両基地・終点車庫）ごとの出庫予約。予約なしは null。 */
  exitReservations: Record<NodeId, EdgeId | null>;
}

/** `MESSAGE.commitTurn` の応答：解決結果。演出用の途中経過（stages）も含む。 */
export type TurnResolvedMessage = SampleTurnResolution;

/**
 * `MESSAGE.commitTurn` を拒否したときの理由（サーバーは `ctx.reject` で返す）。
 * SDK の `room.request` は name が "rejected" の Error で reject し、この値を `error.reason` に入れる。
 */
export interface CommitTurnRejection {
  message: string;
}

// ---------------------------------------------------------------------------
// 協力プレイのマッチング（docs/13 2章・4章）
// ---------------------------------------------------------------------------

/** 待機用ルーム（相手検索）の登録名。待機用ルームは対戦ルームの枠を使わない。 */
export const MATCHMAKING_ROOM = "matchmaking";

/** 協力プレイの対戦ルームの登録名。マッチ成立時に確保したルームへ、各プレイヤーが「運行開始」で入室する。 */
export const COOP_GAME_ROOM = "coopGame";

/**
 * 待機用ルームのメッセージ名。検索の結果はサーバーからの通知（`room.send` / `onMessage`）で届く。
 * クライアントは searchAccepted・searchCancelled・roomsFull・matchFound をメッセージ名で区別する。
 */
export const MATCHMAKING_MESSAGE = {
  /** クライアント → サーバー：検索開始の要求（payload なし）。サーバーは全体の空きを確認してから受け付ける。 */
  startSearch: "startSearch",
  /** クライアント → サーバー：検索取消の要求（{@link CancelSearchRequest}）。 */
  cancelSearch: "cancelSearch",
  /** サーバー → クライアント：検索を受け付けた（{@link SearchAcceptedMessage}）。 */
  searchAccepted: "searchAccepted",
  /** サーバー → クライアント：検索の取消が完了した（{@link SearchCancelledMessage}）。 */
  searchCancelled: "searchCancelled",
  /** サーバー → クライアント：対戦ルームに空きがない（{@link RoomsFullMessage}）。 */
  roomsFull: "roomsFull",
  /** サーバー → クライアント：マッチ成立（{@link MatchFoundMessage}）。 */
  matchFound: "matchFound",
} as const;

/**
 * サーバーが検索ごとに発行する識別子。
 * 取消済みの検索や前回の検索に宛てた通知は、クライアントが searchId の不一致で無視する（13 2章-2）。
 */
export type SearchId = string;

/** `MATCHMAKING_MESSAGE.cancelSearch` の要求。 */
export interface CancelSearchRequest {
  searchId: SearchId;
}

/** `MATCHMAKING_MESSAGE.searchAccepted` の通知：検索を受け付け、待機期限を決めた。 */
export interface SearchAcceptedMessage {
  searchId: SearchId;
  /**
   * サーバーが決めた待機期限（サーバー時刻。PhaseTimerState.endsAt と同じ意味）。
   * クライアントの時計とはずれうるので、画面のカウントダウンには使わず remainingMs を使う。
   */
  endsAt: UnixTimeMs;
  /**
   * 送信時点の残り時間（ms）。画面の残り時間は、受信時刻にこの値を足した時刻までのカウントダウンで表示する
   * （クライアントとサーバーの時計のずれの影響を受けない）。
   */
  remainingMs: number;
}

/** `MATCHMAKING_MESSAGE.searchCancelled` の通知：この検索からマッチは成立しない。 */
export interface SearchCancelledMessage {
  searchId: SearchId;
}

/**
 * `MATCHMAKING_MESSAGE.roomsFull` の通知：対戦ルームに空きがなく、「空きがありません」を表示する（13 4章）。
 * 全体の空きは、検索開始時とルーム割り当て時に確認する。
 */
export interface RoomsFullMessage {
  /** 満室になった検索。検索開始の時点で満室だった場合は、まだ検索がないので null。 */
  searchId: SearchId | null;
}

/** 確保済みの協力用対戦ルームへ入室するための情報。クライアントはこれをそのまま保持し、「運行開始」で使う。 */
export interface CoopRoomEntry {
  /** 確保済みのルーム（`client.joinById(roomId, options)` で入室する）。 */
  roomId: string;
  /** このプレイヤー用の一回限りの入室チケット。ルームは入室時にチケットと担当会社を照合する。 */
  ticket: string;
}

/** `MATCHMAKING_MESSAGE.matchFound` の通知：マッチ成立（13 2章-3）。 */
export interface MatchFoundMessage {
  searchId: SearchId;
  /** 本人の担当会社（もう一方のプレイヤーは相手の会社）。 */
  company: CompanyId;
  /** 「運行開始」を押したときに入室する、確保済みのルーム（13 2章-4）。 */
  entry: CoopRoomEntry;
}

/**
 * `COOP_GAME_ROOM` に `client.joinById(entry.roomId, options)` で入室するときのオプション。
 * 席の予約は一定時間（既定15秒）で失効するため使わず、「運行開始」を押すまで待てるようにチケットで照合する。
 */
export interface CoopJoinOptions {
  ticket: string;
}
