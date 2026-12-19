/**
 * 運行画面の表示データの共通化と、担当会社別の操作権（docs/15 4章、docs/14 3章、docs/05 1.3章）。
 *
 * ソロ・Bot 相手は GameState、人同士の協力プレイは ClientGameView を受け取る。どちらも描画に必要な
 * 公開情報だけの BoardViewState に変換する。山札のカード・乱数・相手の内部状態は持たず、補って架空の
 * GameState を作ることもしない。変換は入力を変更せず、結果は入力と参照を共有しない。
 *
 * 操作権は列車の所有会社ではなく現在位置の管轄会社で決める（直通境界は受け取る側）。
 * フェーズ・締切による操作ロックは、ここでは扱わない。
 */

import { getOperatingCompany } from "../../shared/types/train";
import type { BoardNode, FacilityNode } from "../../shared/types/board";
import { isBlock, isExitReservable } from "../../shared/types/board";
import type {
  ClientGameView,
  CompanyId,
  DeckCounts,
  GameState,
  RequestState,
  ResolutionSummary,
} from "../../shared/types/game";
import { DECK_KINDS, DEFAULT_NORMAL_DRAWS_PER_TURN } from "../../shared/types/passenger";
import type { Train } from "../../shared/types/train";

/** 盤面と列車だけを参照する部品（進路の警告・進行矢印・操作の抽出）向けの部分型。 */
export type BoardTrainsView = Pick<GameState, "board" | "trains">;

/** 画面表示用の共通データ（公開情報のみ）。 */
export interface BoardViewState
  extends Pick<
    ClientGameView,
    "gameId" | "viewer" | "status" | "mode" | "participants" | "turnState" | "board" | "trains" | "score" | "countdowns"
  > {
  /** 自社の山札・捨て札の枚数（カードの内容は持たない）。 */
  deckCounts: DeckCounts;
  /** 自社の要請の状態。 */
  request: RequestState;
  /** 直前の自動解決で自社に共有された結果（ソロ・Bot 相手では null）。 */
  lastResolution: ResolutionSummary | null;
  /** 通常の山札から毎ターン発生する予定の人数。 */
  normalDrawsPerTurn: number;
}

/** ソロ・Bot 相手の確定状態から、指定会社の画面表示用データを作る。盤面と列車は従来どおり全体を表示する。 */
export function fromGameState(state: GameState, viewer: CompanyId): BoardViewState {
  const deckCounts = {} as DeckCounts;
  for (const kind of DECK_KINDS) {
    const deck = state.decks[viewer][kind];
    deckCounts[kind] = { drawPile: deck.drawPile.length, discardPile: deck.discardPile.length };
  }
  return structuredClone({
    gameId: state.gameId,
    viewer,
    status: state.status,
    mode: state.mode,
    participants: state.participants,
    turnState: state.turnState,
    board: state.board,
    trains: state.trains,
    deckCounts,
    request: state.requests[viewer],
    score: state.score,
    countdowns: state.countdowns,
    lastResolution: null,
    normalDrawsPerTurn: state.normalDrawsPerTurn ?? DEFAULT_NORMAL_DRAWS_PER_TURN,
  });
}

/** サーバーから受信した公開状態から、画面表示用データを作る。受信した範囲を超えて補わない。 */
export function fromClientGameView(view: ClientGameView): BoardViewState {
  return structuredClone({
    gameId: view.gameId,
    viewer: view.viewer,
    status: view.status,
    mode: view.mode,
    participants: view.participants,
    turnState: view.turnState,
    board: view.board,
    trains: view.trains,
    deckCounts: view.deckCounts,
    request: view.request,
    score: view.score,
    countdowns: view.countdowns,
    lastResolution: view.lastResolution,
    normalDrawsPerTurn: view.normalDrawsPerTurn ?? DEFAULT_NORMAL_DRAWS_PER_TURN,
  });
}

/**
 * company がこの列車を位置の上で操作できるか（ブロック上の操作対象の列車で、管轄が company）。
 * 所有会社は見ない。直通境界では受け取る側が操作する。拠点内の編成は列車ごとには操作せず、出庫予約で扱う。
 */
export function canOperateTrain(view: BoardTrainsView, train: Train, company: CompanyId): boolean {
  return train.placement.where === "block" && getOperatingCompany(view.board, train) === company;
}

/** company がこの拠点の出庫を予約できるか（出庫予約のある拠点で、自社の拠点）。 */
export function canReserveExit(facility: FacilityNode, company: CompanyId): boolean {
  return isExitReservable(facility) && facility.company === company;
}

/** 直通境界ブロックで、viewer 以外が管轄するもの（相手管轄・状態非公開。列車がないことは空きを保証しない）。 */
export function isHiddenBorder(node: BoardNode, viewer: CompanyId): boolean {
  return isBlock(node) && node.location === "border" && node.company !== viewer;
}
