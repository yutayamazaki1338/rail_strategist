/**
 * 列車に関する共通型定義。
 *
 * - 列車種別（普通 / 貨物 / 王宮）は共通の TrainBase を継承する形で定義する。
 *   移動処理の順序はすべての種別で共通（種別による優先順位はない。05_turn_rules.md 3.2章）。
 * - 列車の位置はブロック（1編成占有）または特殊拠点（複数編成）で表す。
 *   所属路線・進行方向は位置のブロックから求め、列車側には重複して持たない。
 * - 操作状態（進行 / 停止と移動先）は切り替えない限り前ターンの状態を引き継ぐ（05_turn_rules.md 1.2章）。
 * - 列車を操作できるのは、列車がいるブロック・拠点を操作する会社
 *   （直通境界ブロックでは受け取る側の会社）。列車の所有区分とは無関係。
 *
 * 盤面側の型は board.ts から import し、ここでは再定義しない。
 *
 * 参照: docs/04_board_layout.md, docs/05_turn_rules.md, docs/06_board_data_model.md,
 *       docs/00_gamedesign_abstract.md（5章・6章）,
 *       docs/01_requirements..md（FR-20〜FR-24, FR-31〜FR-33）
 */

import type {
  Board,
  BlockNode,
  CompanyId,
  EdgeId,
  FacilityNode,
  LineColor,
  NodeId,
  TrainId,
  TravelDirection,
} from "./board";
import { LINE_DIRECTIONS, isBlock, isFacility } from "./board";
import type { TurnNumber } from "./game";

// ---------------------------------------------------------------------------
// 種別・所有区分
// ---------------------------------------------------------------------------

/**
 * 列車種別。
 * - local:   普通列車（乗客を運ぶ。プレイヤーが操作）
 * - freight: 貨物列車（積み込み基地間で貨物を運ぶ。プレイヤーが操作）
 * - royal:   王宮列車（システムが自動制御。プレイヤーは操作できない、FR-21）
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
// 位置
// ---------------------------------------------------------------------------

/** ブロック上にいる。 */
export interface TrainOnBlock {
  where: "block";
  /** 占有しているブロック（BlockNode の id）。 */
  blockId: NodeId;
}

/**
 * 特殊拠点内にいる（車両基地・終点車庫の格納編成、積み込み基地の出庫待ち貨物列車）。
 * 拠点側の storedTrainIds / pendingFreightIds と一致させる。
 */
export interface TrainInFacility {
  where: "facility";
  /** 拠点（FacilityNode の id）。 */
  facilityId: NodeId;
}

/** 盤面から外れた（輸送完了した貨物列車、車両基地へ入庫して消えた王宮列車など）。 */
export interface TrainOffBoard {
  where: "offBoard";
}

/** 列車の位置（where で判別できる判別共用体）。 */
export type TrainPlacement = TrainOnBlock | TrainInFacility | TrainOffBoard;

// ---------------------------------------------------------------------------
// 操作状態
// ---------------------------------------------------------------------------

/** 進行 / 停止。 */
export type TrainMotion = "go" | "stop";

/**
 * 盤面（ブロック）上の列車の操作状態。プレイヤーが切り替えない限り前ターンの値を引き継ぐ。
 *
 * - motion が "stop" ならその場にとどまる。
 * - motion が "go" なら、現在位置から出ていくエッジのうち selectedEdgeId のエッジで移動する。
 *   selectedEdgeId が null の場合は既定の移動先を使う（通常の分岐では本線、05_turn_rules.md 1.2章）。
 * - selectedEdgeId は現在位置に対するエッジなので、移動して位置が変わったら null に戻す。
 * - 盤面に出た時点（ゲーム開始・出庫・発生）で進行に初期化する（createDefaultControl）。
 * - 閉塞で移動できなかったら停止に切り替える（05 3.4章）。
 * - 拠点内の編成はこの値を使わない。出庫は拠点側の出庫予約（DepotNode / TerminalGarageNode の
 *   exitReservation）で行い、格納中は createStoredControl（停止）にしておく。
 */
export interface TrainControl {
  motion: TrainMotion;
  /** 次ターンに通るエッジ（現在位置から出ていくもの）。未選択なら null。 */
  selectedEdgeId: EdgeId | null;
}

// ---------------------------------------------------------------------------
// 列車本体（TrainBase を継承）
// ---------------------------------------------------------------------------

/** 全列車共通の項目。 */
export interface TrainBase {
  id: TrainId;
  kind: TrainKind;
  owner: TrainOwner;
  placement: TrainPlacement;
  control: TrainControl;
}

/**
 * 普通列車。乗客を回収できる唯一の種別。
 * 列車は基本的に乗客を乗せるデータを持たず、乗車定員・降車もない。
 * 緑・青の乗客は回収した時点で消化されるため保持せず、黄色の乗客のみ人数を保持する
 * （07_passenger_and_deck_rules.md 1.2章・5章）。
 */
export interface LocalTrain extends TrainBase {
  kind: "local";
  owner: CompanyId;
  /**
   * 保持している黄色の乗客数。
   * 直通境界ブロックで受け渡されると、乗客発生の段階で 0 に戻す。
   * ゲーム終了時に残っている人数は1名ごとに減点（FR-34）。
   */
  yellowPassengers: number;
}

/**
 * 貨物列車。積み込み基地で発生し、シナリオで指定された目的地の積み込み基地へ届ける（05_turn_rules.md 2.3章）。
 * 港湾詰め込み基地・山岳物資基地のどちらも発生元・目的地になり得る。
 * 到着判定の厳密な条件は TBD-02。
 */
export interface FreightTrain extends TrainBase {
  kind: "freight";
  /** 発生元の積み込み基地（CargoBaseNode の id）。 */
  originId: NodeId;
  /** 目的地の積み込み基地（CargoBaseNode の id）。 */
  destinationId: NodeId;
  /** 発生したターン。 */
  spawnedTurn: TurnNumber;
  /** 目的地へ到着したターン。未到着なら null（ゲーム終了時に未到着なら減点、FR-33）。 */
  deliveredTurn: TurnNumber | null;
}

/** 王宮列車（特別車両）。運行はシステムの自動制御で、control.motion は常に "go"。 */
export interface RoyalTrain extends TrainBase {
  kind: "royal";
  owner: "special";
  /** 向かう車両基地（DepotNode の id）。到着すると盤面から消える。未指定なら既定の移動先で進む。 */
  destinationId?: NodeId;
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

/** 列車がブロック上にいるか。 */
export function isOnBlock(train: Train): train is Train & { placement: TrainOnBlock } {
  return train.placement.where === "block";
}

/** 列車が特殊拠点内にいるか。 */
export function isInFacility(train: Train): train is Train & { placement: TrainInFacility } {
  return train.placement.where === "facility";
}

/** プレイヤーが操作できる種別か（王宮列車は対象外、FR-21）。 */
export function isPlayerControllable(train: Train): boolean {
  return train.kind !== "royal";
}

/** 列車がいるブロック。ブロック上にいなければ null。 */
export function getTrainBlock(board: Board, train: Train): BlockNode | null {
  if (train.placement.where !== "block") return null;
  const node = board.nodes[train.placement.blockId];
  return node && isBlock(node) ? node : null;
}

/** 列車がいる特殊拠点。拠点内にいなければ null。 */
export function getTrainFacility(board: Board, train: Train): FacilityNode | null {
  if (train.placement.where !== "facility") return null;
  const node = board.nodes[train.placement.facilityId];
  return node && isFacility(node) ? node : null;
}

/** 列車の所属路線（いるブロックの路線）。ブロック上にいなければ null。 */
export function getTrainLine(board: Board, train: Train): LineColor | null {
  return getTrainBlock(board, train)?.line ?? null;
}

/** 列車の進行方向（所属路線の向き）。ブロック上にいなければ null。 */
export function getTrainDirection(board: Board, train: Train): TravelDirection | null {
  const line = getTrainLine(board, train);
  return line ? LINE_DIRECTIONS[line] : null;
}

/**
 * この列車を操作できる会社（いるブロック・拠点の操作会社。直通境界ブロックでは受け取る側）。
 * 王宮列車・盤面外の列車は null。
 */
export function getOperatingCompany(board: Board, train: Train): CompanyId | null {
  if (!isPlayerControllable(train)) return null;
  return (getTrainBlock(board, train) ?? getTrainFacility(board, train))?.company ?? null;
}

/** 盤面に出た時点の操作状態（進行・既定の移動先）を生成する（05_turn_rules.md 1.2章）。 */
export function createDefaultControl(): TrainControl {
  return { motion: "go", selectedEdgeId: null };
}

/** 拠点内に格納中の編成の操作状態（停止。出庫は拠点側の予約で行う）を生成する。 */
export function createStoredControl(): TrainControl {
  return { motion: "stop", selectedEdgeId: null };
}
