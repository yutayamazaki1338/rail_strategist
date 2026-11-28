/**
 * 列車に関する共通型定義。
 *
 * - 列車種別（普通 / 貨物 / 王宮）と所有区分（A社 / B社 / 特別車両）
 * - 現在位置（線路ブロック単位）・所属路線・進行方向・運行状態
 * - 乗車中の乗客数、貨物列車の積み込み・目的地状態
 *
 * 盤面側の型（盤面ID・ノードID・路線カラー・進行方向・位置）は board.ts から import し、
 * ここでは再定義しない。移動可能方向の判定は board.ts のエッジ（有向グラフ）で行い、
 * ここで持つ進行方向・路線は列車の状態（描画・自動解決の入力）として扱う。
 *
 * 参照: docs/04_board_layout.md, docs/00_gamedesign_abstract.md（5章・6章）,
 *       docs/01_requirements..md（FR-20〜FR-22, FR-32, FR-33）
 */

import type {
  BoardId,
  CompanyId,
  LineColor,
  NodeId,
  TrainId,
  TrainMotion,
  TrainOnBoard,
  TrainPosition,
  TravelDirection,
} from "./board";

// ---------------------------------------------------------------------------
// 種別・所有区分
// ---------------------------------------------------------------------------

/**
 * 列車種別。
 * - local:   普通列車（乗客を運ぶ。プレイヤーが進行/停止・分岐を操作）
 * - freight: 貨物列車（積み込み基地間で物資を運ぶ。プレイヤーが操作）
 * - royal:   王宮列車（システムが自動制御。プレイヤーは停止できない、FR-21）
 */
export type TrainKind = "local" | "freight" | "royal";

/** すべての列車種別（ループ・初期化用）。 */
export const TRAIN_KINDS: readonly TrainKind[] = ["local", "freight", "royal"] as const;

/**
 * 所有区分。
 * - "A" / "B": 各社の車両
 * - "special": 特別車両（王宮列車など、どちらの会社にも属さずシステムが管理する車両）
 */
export type TrainOwner = CompanyId | "special";

// ---------------------------------------------------------------------------
// 位置・運行状態
// ---------------------------------------------------------------------------

/**
 * 運行状態。
 * - go:      線路上で、次ターンに進行する
 * - stop:    線路上で、次ターンは停止する
 * - inDepot: 車両基地で待機中（線路上にいない）
 *
 * go / stop は board.ts の TrainMotion と同じ値を使う。
 */
export type TrainStatus = TrainMotion | "inDepot";

/** 線路上にいる列車の配置。 */
export interface TrainOnTrack {
  status: TrainMotion;
  /** 現在位置（線路ブロック単位）。 */
  position: TrainPosition;
  /**
   * 所属路線（今走っている、または引き返し線を抜けた後に入る路線）。
   * 引き返し線を通過すると接続先路線（ReversalEdge.toLine）に切り替わる。
   */
  line: LineColor;
  /** 進行方向。通常は LINE_DIRECTIONS[line] と一致する。 */
  direction: TravelDirection;
}

/** 車両基地で待機中の列車の配置。 */
export interface TrainInDepot {
  status: "inDepot";
  boardId: BoardId;
  /** 待機している車両基地（DepotNode の id）。 */
  depotId: NodeId;
}

/** 列車の配置（status で判別できる判別共用体）。 */
export type TrainPlacement = TrainOnTrack | TrainInDepot;

// ---------------------------------------------------------------------------
// 列車本体
// ---------------------------------------------------------------------------

/** 全列車共通の項目。 */
interface TrainBase {
  id: TrainId;
  kind: TrainKind;
  owner: TrainOwner;
  placement: TrainPlacement;
}

/** 普通列車。 */
export interface LocalTrain extends TrainBase {
  kind: "local";
  owner: CompanyId;
  /** 乗車定員。 */
  passengerCapacity: number;
  /** 乗車中の乗客数（0〜passengerCapacity）。 */
  passengers: number;
}

/**
 * 貨物の状態。
 * - empty:     未積載（積み込み基地へ向かう途中など）
 * - loaded:    積載済み（目的地へ輸送中）
 * - delivered: 目的地へ到着済み（終了時の未到着減点の対象外、FR-33）
 * 到着判定の厳密な条件は TBD-02。
 */
export type CargoStatus = "empty" | "loaded" | "delivered";

/** 貨物列車の目的地（積み込み基地）。 */
export interface FreightDestination {
  boardId: BoardId;
  /** 目的地の積み込み基地（CargoBaseNode の id）。 */
  cargoBaseId: NodeId;
}

/** 貨物列車。 */
export interface FreightTrain extends TrainBase {
  kind: "freight";
  cargo: CargoStatus;
  destination: FreightDestination;
}

/** 王宮列車（特別車両）。運行はシステムの自動制御。 */
export interface RoyalTrain extends TrainBase {
  kind: "royal";
  owner: "special";
}

/** 列車（kind で判別できる判別共用体）。 */
export type Train = LocalTrain | FreightTrain | RoyalTrain;

/** kind から列車型を引くための対応表。 */
export interface TrainByKind {
  local: LocalTrain;
  freight: FreightTrain;
  royal: RoyalTrain;
}

// ---------------------------------------------------------------------------
// ヘルパー
// ---------------------------------------------------------------------------

/** 列車が指定 kind かを判定する型ガード。 */
export function isTrainKind<K extends TrainKind>(train: Train, kind: K): train is TrainByKind[K] {
  return train.kind === kind;
}

/** 列車が線路上にいるか（車両基地で待機中でないか）を判定する。 */
export function isOnTrack(
  train: Train,
): train is Train & { placement: TrainOnTrack } {
  return train.placement.status !== "inDepot";
}

/** プレイヤーが操作できる列車か（王宮列車は対象外、FR-21）。 */
export function isPlayerControllable(train: Train): boolean {
  return train.kind !== "royal";
}

/**
 * 盤面描画用の TrainOnBoard（board.ts）に変換する。
 * 車両基地で待機中の列車は線路上にいないため null を返す。
 */
export function toTrainOnBoard(train: Train): TrainOnBoard | null {
  const p = train.placement;
  if (p.status === "inDepot") return null;
  return {
    trainId: train.id,
    position: p.position,
    direction: p.direction,
    motion: p.status,
  };
}

/** 普通列車の空き座席数（0 未満にはならない）。 */
export function getTrainVacancy(train: LocalTrain): number {
  return Math.max(0, train.passengerCapacity - train.passengers);
}
