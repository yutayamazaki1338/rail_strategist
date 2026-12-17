/**
 * クライアント〜サーバ間のルーム名・メッセージ名と payload の型。
 * - ソロの対戦ルーム（GAME_ROOM・MESSAGE）：docs/12_solo_integration_design.md
 * - 協力プレイのマッチング（MATCHMAKING_ROOM・COOP_GAME_ROOM・COOP_BOT_GAME_ROOM・MATCHMAKING_MESSAGE・MATCH_ENTRY_MESSAGE）：
 *   docs/13_matchmaking_requirements.md
 * - 協力プレイのゲーム状態同期（COOP_MESSAGE）：docs/14_coop_sync_design.md 5章
 */

import type { SeatReservation } from "@colyseus/sdk";
import type { SampleTurnResolution } from "../engine/resolveSampleTurn";
import type { EdgeId, NodeId, StationId, TrainId } from "../types/board";
import type {
  ClientGameView,
  CompanyId,
  GameId,
  GameState,
  ParticipantKind,
  PenaltyEvent,
  TurnNumber,
  UnixTimeMs,
} from "../types/game";
import type { DrawReason, PassengerCollection, PassengerColor, YellowHandover } from "../types/passenger";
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
  /**
   * 自社の拠点（車両基地・終点車庫）ごとの出庫予約（予約する出庫エッジの一覧）。予約なしは空配列。
   * 車両基地は緑線・青線に各1件まで、終点車庫は1件まで。同じ方向の重複はサーバーが拒否する。
   */
  exitReservations: Record<NodeId, EdgeId[]>;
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

/** 人同士の協力プレイの対戦ルームの登録名。マッチ成立時に渡した席予約で、各プレイヤーが「運行開始」を押して入室する。 */
export const COOP_GAME_ROOM = "coopGame";

/** Bot 相手の協力プレイの対戦ルームの登録名。60秒で人の相手が見つからなかったとき、サーバーが確保して案内する（13 3章）。 */
export const COOP_BOT_GAME_ROOM = "coopBotGame";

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
  /** サーバー → クライアント：マッチ成立（人同士、または Bot 相手。{@link MatchFoundMessage}）。 */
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

/** `MATCHMAKING_MESSAGE.matchFound` の通知：マッチ成立（13 2章-3）。 */
export interface MatchFoundMessage {
  searchId: SearchId;
  /** 相手の種類。省略時は人同士（"human"）。Bot 相手の案内では "bot"（13 3章）。 */
  opponent?: ParticipantKind;
  /** 本人の担当会社。相手（opponent）は他方の会社を担当する。 */
  company: CompanyId;
  /**
   * 確保済みの協力プレイ用ルームへの、このプレイヤー用の席予約（Colyseus 標準）。
   * 「運行開始」を押したら、そのまま `client.consumeSeatReservation(entry)` に渡して入室する（13 2章-4）。
   * 席予約の失効は、入室期限（entryEndsAt）まで有効になるようサーバー側で設定する。
   */
  entry: SeatReservation;
  /**
   * サーバーが決めた入室期限（サーバー時刻）。相手検索の期限（SearchAcceptedMessage.endsAt）とは別のもの。
   * 期限までに、このマッチで必要な人間（人同士なら2人、Bot 相手なら本人1人）が入室手続きに進まなければ、
   * マッチは取り消される（`MATCH_ENTRY_MESSAGE.entryExpired` で通知）。
   * クライアントの時計とはずれうるので、画面のカウントダウンには entryRemainingMs を使う。
   */
  entryEndsAt: UnixTimeMs;
  /** 送信時点の、入室期限までの残り時間（ms）。受信時刻にこの値を足した時刻までをカウントダウンする。 */
  entryRemainingMs: number;
}

/**
 * マッチ成立後の入室に関する通知名。送り元は2通りあり、名前とデータ型は同じ。
 * - 待機用ルーム（MATCHMAKING_ROOM）から：まだ入室していない人へ
 * - 協力プレイ用ルーム（COOP_GAME_ROOM・COOP_BOT_GAME_ROOM）から：すでに入室した人へ
 */
export const MATCH_ENTRY_MESSAGE = {
  /** サーバー → クライアント：入室期限切れでマッチを取り消した（{@link EntryExpiredMessage}）。 */
  entryExpired: "entryExpired",
} as const;

/**
 * `MATCH_ENTRY_MESSAGE.entryExpired` の通知：入室期限（MatchFoundMessage.entryEndsAt）切れでマッチを取り消した。
 * 受け取った画面は次を表示し、どちらにも「タイトルへ戻る」を出す（13 2章-5）。
 * - 未入室の人：本人の入室期限切れとして「入室期限が切れました」
 * - 入室済みの人：相手のタイムアウトによるマッチ終了として「相手がタイムアウトしたため、マッチは終了しました」
 */
export interface EntryExpiredMessage {
  /**
   * 期限が切れた協力プレイ用ルーム。受け取った側は、自分の現在のマッチの roomId
   * （待機画面では MatchFoundMessage.entry.roomId、入室後は入室したルームの roomId）と一致するときだけ
   * 期限切れとして扱い、一致しなければ（以前のマッチ宛ての通知なので）無視する。
   */
  roomId: SeatReservation["roomId"];
}

// ---------------------------------------------------------------------------
// 協力プレイのゲーム状態同期（docs/14 5章）
// ---------------------------------------------------------------------------

/**
 * 協力プレイ用ルームのゲーム同期メッセージ名。ソロ用の `MESSAGE` とは別の名前を使い、同じルーム名でも
 * 従来のBot枠には同期機能を適用しない。クライアントへ送る状態は、受信者ごとに組み立てた
 * `ClientGameView`（server/engine/clientGameView.ts）に限り、`GameState` は送らない。
 */
export const COOP_MESSAGE = {
  /** C→S request/response：要求なし。認証済みの本人に現在の状態を返す（{@link CoopStateMessage}）。同期の開始を兼ねる。 */
  initialState: "coopInitialState",
  /**
   * C→S request/response：Ready（{@link CoopReadyRequest} → {@link CoopRequestAccepted}）。
   * 第1ターンの開始にだけ使い、両社のReadyがそろうと第1ターンの操作が始まる。第2ターン以降は使えない。
   */
  ready: "coopReady",
  /**
   * C→S request/response：次ターン以降（第2〜最終ターン）の操作開始（{@link CoopBeginTurnRequest} → {@link CoopRequestAccepted}）。
   * クライアントが自分の演出の終了後に自動で送る（ボタン操作ではない）。サーバーが初回に受理した時刻から、
   * その会社の操作時間（60秒）を数える。相手会社の開始は待たず、再送しても締切は延びない。
   */
  beginTurn: "coopBeginTurn",
  /** C→S request/response：操作確定（{@link CoopCommitTurnRequest} → {@link CoopRequestAccepted}）。 */
  commitTurn: "coopCommitTurn",
  /** S→C 通知：閲覧会社別の状態・Ready・提出状況・フェーズ・締切（{@link CoopStateMessage}）。 */
  stateUpdated: "coopStateUpdated",
  /** S→C 通知：1ターンの解決結果（{@link CoopTurnResolvedMessage}）。 */
  turnResolved: "coopTurnResolved",
  /** S→C 通知：ゲームの中断（{@link CoopAbortedMessage}）。 */
  aborted: "coopAborted",
} as const;

/** ルーム内で単調増加する確定状態の版。状態が変化したときだけ増え、同じ確定更新は両者に同じ値で通知する。 */
export type CoopRevision = number;

/**
 * 受信した会社自身の、現在のターンの操作状態（相手会社の状態・締切は含めない）。
 * - notStarted: 操作の開始前（第1ターンのReady待ち、または第2ターン以降の開始通知の受付前）。操作・提出はできない。
 * - operating:  操作中。受付済みの開始時刻から自社の操作時間が進んでいる。
 * - closed:     自社の操作は終了（確定済み、または時間切れ）。相手会社の確定・時間切れを待っている。
 */
export type CoopOperationStatus = "notStarted" | "operating" | "closed";

/** 状態を伴う応答・通知に共通の同期情報。会社別の値は、受信した会社自身のものだけを載せる。 */
export interface CoopSyncInfo {
  revision: CoopRevision;
  /** 送信時点のサーバー時刻。 */
  serverNow: UnixTimeMs;
  /**
   * 受信した会社自身の操作の残り時間（ms）。操作中（operation が operating）以外は null。
   * 相手会社の残り時間・締切は含めない。画面のカウントダウンはクライアントの時計とのずれを避けるため、
   * 受信時刻にこの値を足した時刻までで表示する。締切はサーバーが開始通知の受理時刻から決め、クライアントの時刻は使わない。
   */
  remainingMs: number | null;
  /** 受信した会社自身の、現在のターンの操作状態（開始前・操作中・締切済みを区別する）。 */
  operation: CoopOperationStatus;
}

/** `COOP_MESSAGE.initialState` の応答と `COOP_MESSAGE.stateUpdated` の通知：受信者の担当会社向けの状態。 */
export interface CoopStateMessage extends CoopSyncInfo {
  view: ClientGameView;
}

/** `COOP_MESSAGE.ready` の要求（第1ターンのみ）。対象ターンが現在のターンと一致しなければ拒否される。 */
export interface CoopReadyRequest {
  turn: TurnNumber;
}

/**
 * `COOP_MESSAGE.beginTurn` の要求（第2ターン以降の操作開始）。対象ターンが現在のターンと一致しなければ拒否される。
 * 会社はサーバーが席予約の認証情報から決め、開始時刻・締切はサーバーの受理時刻で決める（要求には含めない）。
 */
export interface CoopBeginTurnRequest {
  turn: TurnNumber;
}

/** `COOP_MESSAGE.commitTurn` の要求。会社は申告せず、サーバーが席予約の認証情報から決める。 */
export type CoopCommitTurnRequest = TurnActions;

/** `COOP_MESSAGE.ready`・`COOP_MESSAGE.beginTurn`・`COOP_MESSAGE.commitTurn` を受理したときの応答。同じ会社の重複Ready・重複開始も受理として返す。 */
export interface CoopRequestAccepted {
  turn: TurnNumber;
  revision: CoopRevision;
}

/**
 * 拒否理由の公開コード。相手の列車・拠点・経路の存在を推測できない粒度にする。
 * 型・操作対象・経路・他社の操作などの不正は、区別せず invalidActions とする。
 */
export type CoopRejectCode =
  | "notSynced" // 同期開始（initialState の要求）前
  | "notStarted" // 両社の入室がそろう前
  | "gameOver" // 終了・中断後
  | "wrongPhase" // 対象のフェーズ以外
  | "staleTurn" // 対象ターンが現在と一致しない
  | "alreadySubmitted" // 操作の二重提出
  | "deadlinePassed" // 自社の操作の締切以降
  | "invalidActions"; // 操作内容の不正

/**
 * `COOP_MESSAGE.ready`・`COOP_MESSAGE.beginTurn`・`COOP_MESSAGE.commitTurn` を拒否したときの内容（サーバーは `ctx.reject` で返し、
 * SDK の `room.request` は name が "rejected" の Error の `error.reason` に入れる）。
 */
export interface CoopRejection {
  code: CoopRejectCode;
  /** 表示用の一般化した文言。 */
  message: string;
}

/** カードを特定できない形にした乗客発生イベント（山札の内容は非公開）。 */
export interface ClientSpawnEvent {
  turn: TurnNumber;
  company: CompanyId;
  stationId: StationId;
  color: PassengerColor;
  count: number;
  reason: DrawReason;
  added: number;
  overflowed: number;
}

/** 閲覧会社に公開できる解決イベント（自社の回収・発生・減点と、受け取った列車・黄色の乗客）。 */
export interface ClientResolutionEvents {
  penaltyEvents: PenaltyEvent[];
  collections: PassengerCollection[];
  spawns: ClientSpawnEvent[];
  handoversReceived: YellowHandover[];
  trainsReceived: TrainId[];
}

/** 閲覧会社向けの解決結果（確定状態・演出用の途中経過・イベント）。文字列ログや生の状態は含めない。 */
export interface ClientTurnResolution {
  /** 解決したターン（解決前のターン）。 */
  turn: TurnNumber;
  viewer: CompanyId;
  /** 解決後の確定状態。lastResolution に今回の結果を持つ。 */
  state: ClientGameView;
  stages: { afterMove: ClientGameView; afterCollect: ClientGameView };
  events: ClientResolutionEvents;
}

/** `COOP_MESSAGE.turnResolved` の通知。解決対象ターンと、確定更新の revision を持つ。 */
export interface CoopTurnResolvedMessage extends CoopSyncInfo {
  resolution: ClientTurnResolution;
}

/** 中断理由の公開コード（内部例外の詳細は含めない）。 */
export type CoopAbortReason = "participantLeft" | "internalError";

/** `COOP_MESSAGE.aborted` の通知。内部例外や相手の個人情報は含めない。 */
export interface CoopAbortedMessage {
  gameId: GameId;
  turn: TurnNumber;
  reason: CoopAbortReason;
}
