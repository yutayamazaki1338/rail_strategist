/**
 * Colyseus 接続ラッパー（docs/03_file_structure.md、docs/12_solo_integration_design.md）。
 * 画面からは入室・初期状態の受信・操作確定・退出だけを使い、SDK の詳細を隠す。
 * 協力プレイの待機用ルーム（docs/13）と、マッチ後の協力プレイ用ルームへの入室も同様に包む。
 */

import { Client, ErrorCode, ServerError } from "@colyseus/sdk";
import { collectTurnActions, getSoloPlayerCompany } from "../../shared/engine/turnActions";
import type {
  CancelSearchRequest,
  CommitTurnRejection,
  EntryExpiredMessage,
  InitialStateMessage,
  MatchFoundMessage,
  RoomsFullMessage,
  SearchAcceptedMessage,
  SearchCancelledMessage,
  SearchId,
  TurnActions,
  TurnResolvedMessage,
} from "../../shared/messages/protocol";
import {
  GAME_ROOM,
  MATCH_ENTRY_MESSAGE,
  MATCHMAKING_MESSAGE,
  MATCHMAKING_ROOM,
  MESSAGE,
} from "../../shared/messages/protocol";
import type { GameState } from "../../shared/types/game";

/** 入室中の対戦。退出には leave を呼ぶ。 */
export interface RoomSession {
  initialState: GameState;
  /**
   * 画面の下書きから自社の操作を取り出して送り、サーバーが1ターン解決した結果を受け取る。
   * 拒否・切断・タイムアウトのときは、画面に出せるメッセージを持つ Error で reject する。
   */
  commitTurn(draft: GameState): Promise<TurnResolvedMessage>;
  leave(): Promise<unknown>;
}

/** 接続先。開発時（Vite :5173）はローカルのサーバー、本番は配信元と同じ。 */
function serverUrl(): string {
  return import.meta.env.DEV ? "http://localhost:2567" : window.location.origin;
}

/** request の失敗を、画面に出せるメッセージの Error にする。 */
function toDisplayError(error: unknown): Error {
  if (error instanceof Error && error.name === "rejected") {
    const reason = (error as Error & { reason?: CommitTurnRejection }).reason;
    return new Error(`操作が受け付けられませんでした：${reason?.message ?? "理由不明"}`);
  }
  return new Error(`サーバーと通信できませんでした：${error instanceof Error ? error.message : String(error)}`);
}

/**
 * ソロの対戦ルームを新しく作って入室し、初期状態を受け取る。
 * 初期状態は request/response で受け取る（切断・タイムアウトで reject される）。
 */
export async function joinSoloRoom(url: string = serverUrl()): Promise<RoomSession> {
  const room = await new Client(url).create(GAME_ROOM);
  try {
    const { state } = await room.request<undefined, InitialStateMessage>(MESSAGE.initialState);
    const company = getSoloPlayerCompany(state);
    return {
      initialState: state,
      commitTurn: (draft) =>
        room
          .request<TurnActions, TurnResolvedMessage>(MESSAGE.commitTurn, collectTurnActions(draft, company))
          .catch((e: unknown) => Promise.reject(toDisplayError(e))),
      leave: () => room.leave(),
    };
  } catch (error) {
    await room.leave().catch(() => {});
    throw error;
  }
}

/** 待機用ルームからの通知を受け取る処理（画面が渡す）。 */
export interface MatchmakingHandlers {
  /** 検索を受け付けた（検索ID・待機期限）。 */
  onSearchAccepted(message: SearchAcceptedMessage): void;
  /** マッチ成立（人同士、または opponent: "bot" の Bot 案内）。 */
  onMatchFound(message: MatchFoundMessage): void;
  /** 対戦ルームに空きがない（検索開始時は searchId: null）。 */
  onRoomsFull(message: RoomsFullMessage): void;
  /** 検索の取消が完了した（Bot 案内中なら案内も取り下げられた）。任意。 */
  onSearchCancelled?(message: SearchCancelledMessage): void;
  /** マッチ後、入室しないまま入室期限が切れた（roomId の照合は呼び出し元が行う）。任意。 */
  onEntryExpired?(message: EntryExpiredMessage): void;
  /** leave() を呼んでいないのに待機接続が切れた（サーバー停止・回線断など）。任意。 */
  onDisconnected?(code: number): void;
}

/** 待機用ルームへの接続。 */
export interface MatchmakingSession {
  /** 相手検索を始める。 */
  startSearch(): void;
  /** 検索を取り消す（Bot 案内中も可）。送るだけなので、取消通知を待たずに leave() してよい。 */
  cancelSearch(searchId: SearchId): void;
  /** 待機接続を終える。 */
  leave(): Promise<unknown>;
}

/**
 * 協力プレイの待機用ルームに接続する（同じサーバーの待機用ルームは1室なので joinOrCreate で集まる）。
 * 通知の受信処理は、このセッションを返す前（＝startSearch を送れるようになる前）に登録する。
 */
export async function joinMatchmakingRoom(
  handlers: MatchmakingHandlers,
  url: string = serverUrl(),
): Promise<MatchmakingSession> {
  const room = await new Client(url).joinOrCreate(MATCHMAKING_ROOM);
  room.onMessage<SearchAcceptedMessage>(MATCHMAKING_MESSAGE.searchAccepted, (m) => handlers.onSearchAccepted(m));
  room.onMessage<MatchFoundMessage>(MATCHMAKING_MESSAGE.matchFound, (m) => handlers.onMatchFound(m));
  room.onMessage<RoomsFullMessage>(MATCHMAKING_MESSAGE.roomsFull, (m) => handlers.onRoomsFull(m));
  room.onMessage<SearchCancelledMessage>(MATCHMAKING_MESSAGE.searchCancelled, (m) => handlers.onSearchCancelled?.(m));
  room.onMessage<EntryExpiredMessage>(MATCH_ENTRY_MESSAGE.entryExpired, (m) => handlers.onEntryExpired?.(m));

  // 自分の leave() かを自前で記録する。サーバー停止時の切断も既定では CONSENTED（4000）で届くため、close code では区別できない
  let leaving = false;
  room.onLeave((code) => {
    if (!leaving) handlers.onDisconnected?.(code);
  });
  return {
    startSearch: () => room.send(MATCHMAKING_MESSAGE.startSearch),
    cancelSearch: (searchId) => room.send(MATCHMAKING_MESSAGE.cancelSearch, { searchId } satisfies CancelSearchRequest),
    leave: () => {
      leaving = true;
      return room.leave();
    },
  };
}

/** 席予約が失効していて入室できなかった（入室期限切れ・取り下げ済み・使用済み）。画面は instanceof でほかの通信エラーと区別する。 */
export class SeatReservationExpiredError extends Error {
  override readonly name = "SeatReservationExpiredError";
}

/** 入室中の協力プレイ用ルーム。 */
export interface CoopRoomSession {
  roomId: string;
  leave(): Promise<unknown>;
}

/** 協力プレイ用ルームからの通知を受け取る処理（画面が渡す）。 */
export interface CoopRoomHandlers {
  /** 入室後、相手がそろわないまま入室期限が切れた（ルームはこのあとサーバーが閉じる）。任意。 */
  onEntryExpired?(message: EntryExpiredMessage): void;
}

/**
 * マッチ成立で受け取った席予約で、協力プレイ用ルーム（人同士・Bot 相手）に入室する。
 * 通知の受信処理は、入室直後・セッションを返す前に登録する。
 * 席予約が失効していたら SeatReservationExpiredError、それ以外の失敗は画面に出せるメッセージの Error で reject する。
 * 待機用接続（joinMatchmakingRoom）は閉じない。閉じるタイミングは呼び出し元が決める。
 */
export async function joinCoopRoom(
  entry: MatchFoundMessage["entry"],
  handlers: CoopRoomHandlers = {},
  url: string = serverUrl(),
): Promise<CoopRoomSession> {
  try {
    const room = await new Client(url).consumeSeatReservation(entry);
    room.onMessage<EntryExpiredMessage>(MATCH_ENTRY_MESSAGE.entryExpired, (m) => handlers.onEntryExpired?.(m));
    return { roomId: room.roomId, leave: () => room.leave() };
  } catch (error) {
    // 失効・ルーム破棄済み・使用済みの席予約は、どれもサーバーが MATCHMAKE_EXPIRED で拒否する
    if (error instanceof ServerError && error.code === ErrorCode.MATCHMAKE_EXPIRED) {
      throw new SeatReservationExpiredError("席の予約が無効になったため、入室できませんでした", { cause: error });
    }
    throw toDisplayError(error);
  }
}
