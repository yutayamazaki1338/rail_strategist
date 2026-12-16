/**
 * 路線図（盤面）に関する共通型定義。
 *
 * docs/06_board_data_model.md に準拠し、盤面をノード（nodes）と有向エッジ（edges）のグラフで表現する。
 * - ノードは「ブロック」（列車が停止・占有できる最小単位。最大1編成）と
 *   「特殊拠点」（車両基地 / 積み込み基地 / 終点車庫。複数編成を扱う）の2系統。
 * - 駅は旅客管理の単位であり、移動ノードにはしない（stations に別管理し、駅構内ブロックと対応づける）。
 * - 分岐ポイント・分岐器・引き返し線・基地接続線・合流箇所はノードにしない。
 *   引き返し線と基地への出入りはエッジとして表す。
 * - 移動可能方向はエッジの向き（from → to）だけで判定し、描画座標や見た目からは判定しない。
 * - A社・B社の盤面と会社間の直通境界ブロックは1つのグラフにまとめる（境界ブロックを二重に作らない）。
 *   相手盤面の秘匿（FR-04）は配信時のフィルタリングで行う。
 *
 * 列車（種別・位置・操作状態）は train.ts で定義する。
 * フロントエンドの描画とサーバ側の盤面ロジックの双方から使えるよう、
 * JSON シリアライズ可能なプレーンなデータ構造のみで構成する。
 *
 * 参照: docs/04_board_layout.md（マップ）, docs/05_turn_rules.md（ルール）, docs/06_board_data_model.md（データ構造）,
 *       docs/00_gamedesign_abstract.md, docs/01_requirements..md
 * 章番号のみの参照は docs/04_board_layout.md の章を指す。
 */

import type { CompanyId } from "./game";
import type { PassengerCounts } from "./passenger";
import { getTotalPassengers } from "./passenger";
import type { TrainKind } from "./train";

// ---------------------------------------------------------------------------
// 基本の識別型
// ---------------------------------------------------------------------------

/**
 * 担当会社（'A' | 'B'）。
 * 定義の重複を避けるため game.ts の CompanyId を再エクスポートする。
 */
export type { CompanyId };

/** 路線カラー（緑路線 / 青路線）。 */
export type LineColor = "green" | "blue";

/** すべての路線カラー（ループ・初期化用）。 */
export const LINE_COLORS: readonly LineColor[] = ["green", "blue"] as const;

/** ノードID（ブロック・特殊拠点。盤面全体で一意）。 */
export type NodeId = string;

/** エッジID（盤面全体で一意）。 */
export type EdgeId = string;

/** 駅ID（盤面全体で一意）。 */
export type StationId = string;

/** 列車ID。列車の詳細（種別・位置・操作状態）は train.ts で定義する。 */
export type TrainId = string;

// ---------------------------------------------------------------------------
// 進行方向
// ---------------------------------------------------------------------------

/** 盤面上の進行方向（west＝左向き `←` / east＝右向き `→`）。 */
export type TravelDirection = "west" | "east";

/** 各路線の進行方向（1.2章：緑線は右→左、青線は左→右）。 */
export const LINE_DIRECTIONS: Readonly<Record<LineColor, TravelDirection>> = {
  green: "west",
  blue: "east",
};

/**
 * 各社から相手会社へ向かう路線（04 6.3章）。A社は西側なので東行きの青線、B社は東側なので西行きの緑線。
 * 直通境界ブロック（BorderBlock）の fromCompany と line の対応と一致する。
 */
export const OUTBOUND_LINE_BY_COMPANY: Readonly<Record<CompanyId, LineColor>> = { A: "blue", B: "green" };

/**
 * 2D描画用の座標（盤面の論理座標系。ピクセル変換はクライアント側で行う）。
 * 座標は 04_board_layout.md の対象外のため任意項目とし、ロジックでは参照しない。
 */
export interface Point {
  x: number;
  y: number;
}

// ---------------------------------------------------------------------------
// ゲームルール上の固定値（05_turn_rules.md 2章）
// ---------------------------------------------------------------------------

/** 1ブロックを占有できる最大編成数（1.3章）。 */
export const BLOCK_CAPACITY = 1;

/** 各特殊拠点の1ターンあたり入庫上限（拠点単位。05_turn_rules.md 2.1章）。 */
export const FACILITY_ENTRY_LIMIT_PER_TURN = 1;

/**
 * 拠点の種別ごとの1ターンあたり出庫上限（docs/17 3章）。
 * 車両基地は緑線・青線へ各1編成ずつの計2編成、終点車庫・積み込み基地は1編成まで。
 */
export const FACILITY_EXIT_LIMIT_PER_TURN: Readonly<Record<FacilityKind, number>> = {
  depot: 2,
  terminalGarage: 1,
  cargoBase: 1,
};

/** 終点車庫の最大格納編成数（05_turn_rules.md 2.4章）。 */
export const TERMINAL_GARAGE_CAPACITY = 3;

// ---------------------------------------------------------------------------
// 駅（旅客管理。移動ノードではない）
// ---------------------------------------------------------------------------

/**
 * 駅構造（1.4章）。
 * - major:        主要駅（2面4線。各方向に本線・待避線の2ブロック、計4ブロック）
 * - intermediate: 中間駅（2線。各方向に本線の1ブロック、計2ブロック）
 */
export type StationStructure = "major" | "intermediate";

/** 引き返し線の向き（接続元路線 → 接続先路線。1.7章）。 */
export interface ReversalDirection {
  fromLine: LineColor;
  toLine: LineColor;
}

/** 駅。旅客の待機を管理し、列車の位置は駅構内ブロックで管理する。 */
export interface Station {
  id: StationId;
  /** 駅名（例: "フェントンブリッジ"）。 */
  name: string;
  /** 管轄する会社。 */
  company: CompanyId;
  structure: StationStructure;
  /** 最大旅客待機数（2 または 4 等）。ブロック数とは別の属性（1.4章）。超過分は減点対象（FR-30）。 */
  capacity: number;
  /**
   * 現在の待機乗客数（色ごと）。色に関係なく合計で capacity まで待機できる
   * （色ごとの上限はない。07_passenger_and_deck_rules.md 3章）。
   */
  waiting: PassengerCounts;
  /** この駅の構内ブロック（StationBlock の id）。 */
  blockIds: NodeId[];
  /**
   * 引き返し線の向き（設置駅のみ。なければ null）。表示・検証用の情報で、
   * 実際の移動可否は ReversalEdge で判定する。
   */
  reversal: ReversalDirection | null;
  /** 2D描画用の座標（任意）。 */
  position?: Point;
}

// ---------------------------------------------------------------------------
// ノード：ブロック（1編成占有）
// ---------------------------------------------------------------------------

/**
 * ブロックの所在。
 * - station: 駅構内（番線ごと）
 * - section: 自社内の駅間（各線2ブロック）
 * - border:  会社間の直通境界（各線1ブロック）
 */
export type BlockLocation = "station" | "section" | "border";

/** 駅構内ブロックの番線種別（本線 / 待避線）。 */
export type StationTrack = "main" | "siding";

/** 全ブロック共通の項目。 */
interface BlockNodeBase {
  id: NodeId;
  kind: "block";
  location: BlockLocation;
  /**
   * このブロック上の列車を操作する会社。
   * 通常は管轄会社、直通境界ブロックでは列車を受け取る側の会社（05_turn_rules.md 1.3章）。
   */
  company: CompanyId;
  /** 所属する路線。 */
  line: LineColor;
  /** 表示用ラベル（任意）。 */
  label?: string;
  /** 2D描画用の座標（任意）。 */
  position?: Point;
}

/** 駅構内ブロック（本線・待避線の番線ごと）。 */
export interface StationBlock extends BlockNodeBase {
  location: "station";
  stationId: StationId;
  track: StationTrack;
}

/** 駅間ブロック。 */
export interface SectionBlock extends BlockNodeBase {
  location: "section";
  /** 両端の駅（西側, 東側）。 */
  between: [west: StationId, east: StationId];
  /** 西から東への位置順（1 または 2。1.5章の G1/G2・B1/B2）。 */
  index: 1 | 2;
}

/** 会社間の直通境界ブロック。 */
export interface BorderBlock extends BlockNodeBase {
  location: "border";
  /** 列車を送り出す側の会社。 */
  fromCompany: CompanyId;
  /** 列車を受け取る側の会社（company と同じ。このブロック上の列車を操作する）。 */
  toCompany: CompanyId;
}

/** ブロック（location で判別できる判別共用体）。 */
export type BlockNode = StationBlock | SectionBlock | BorderBlock;

// ---------------------------------------------------------------------------
// ノード：特殊拠点（複数編成を扱う）
// ---------------------------------------------------------------------------

/**
 * 特殊拠点の種別（2.1章）。
 * - depot:          車両基地（保有編成の在庫。収容上限なし）
 * - cargoBase:      積み込み基地（貨物列車の発生・受入。在庫・収容数は管理しない）
 * - terminalGarage: 終点車庫（路線終端での留置。最大3編成）
 */
export type FacilityKind = "depot" | "cargoBase" | "terminalGarage";

/**
 * 積み込み基地の種類。
 * どちらも貨物列車の発生元・目的地になり得る（シナリオで指定、05_turn_rules.md 2.3章）。
 * - port:     港湾詰め込み基地（A社）
 * - mountain: 山岳物資基地（B社）
 */
export type CargoBaseVariant = "port" | "mountain";

/** 全特殊拠点共通の項目（06_board_data_model.md 3章）。 */
interface FacilityNodeBase {
  id: NodeId;
  kind: "facility";
  facilityKind: FacilityKind;
  /** 所属会社。 */
  company: CompanyId;
  /** 表示名（例: "A社車両基地"）。 */
  name: string;
  /** 当該ターンの入庫編成数（0〜FACILITY_ENTRY_LIMIT_PER_TURN）。ターン開始時に 0 へ戻す。 */
  entriesThisTurn: number;
  /** 当該ターンの出庫編成数（0〜getFacilityExitLimit）。ターン開始時に 0 へ戻す。 */
  exitsThisTurn: number;
  /** 2D描画用の座標（任意）。 */
  position?: Point;
}

/**
 * 拠点の出庫予約。方向（出庫先ブロックの路線）ごとに1件まで持つ（docs/17 3章）。
 * 車両基地は緑線・青線に各1件（計2件）、終点車庫は出庫できる方向の1件。
 */
export type ExitReservation = Record<LineColor, EdgeId | null>;

/** 予約なしの出庫予約。 */
export function createEmptyExitReservation(): ExitReservation {
  return { green: null, blue: null };
}

/** 出庫予約の中身（予約中のエッジ）を緑線・青線の順に並べる。 */
export function listExitReservation(reservation: ExitReservation): EdgeId[] {
  return LINE_COLORS.flatMap((line) => (reservation[line] === null ? [] : [reservation[line]]));
}

/**
 * 出庫予約（車両基地・終点車庫）。プレイヤーが拠点ごとに出庫先を方向ごとに予約する（05_turn_rules.md 2.1章）。
 * - 予約先は、この拠点から出ていく exit エッジ。指示時に占有されているブロックも予約できる。
 * - 出庫する編成は格納順（storedTrainIds の先頭＝先に入庫した編成）。
 * - 出庫先が空かず出庫できなければ、閉塞の減点を加えて予約を解除する（05 3.4章）。
 */
interface ExitReservable {
  /** 格納中の編成（先頭が先に入庫した編成で、次に出庫する）。 */
  storedTrainIds: TrainId[];
  /** 方向（緑線・青線）ごとの予約中の出庫エッジ。予約なしの方向は null。 */
  exitReservation: ExitReservation;
}

/** 車両基地。保有編成の在庫を管理し、収容上限は設けない（05_turn_rules.md 2.2章）。貨物列車は入庫できない。 */
export interface DepotNode extends FacilityNodeBase, ExitReservable {
  facilityKind: "depot";
}

/**
 * 積み込み基地。貨物列車のプールとして扱い、編成在庫・収容数は管理しない（05_turn_rules.md 2.3章）。
 * 貨物列車のみ利用でき、普通列車・王宮列車は入庫も出庫もできない。
 * 発生元からの出庫はシステムが自動で行う（出庫予約なし。出庫先は TBD-02）。
 */
export interface CargoBaseNode extends FacilityNodeBase {
  facilityKind: "cargoBase";
  variant: CargoBaseVariant;
  /** 発生済みで出庫待ちの貨物列車（貨物列車のプール）。 */
  pendingFreightIds: TrainId[];
}

/** 終点車庫。最大3編成まで格納できる（05_turn_rules.md 2.4章）。貨物列車は入庫できない。 */
export interface TerminalGarageNode extends FacilityNodeBase, ExitReservable {
  facilityKind: "terminalGarage";
  /** 最大格納編成数（通常は TERMINAL_GARAGE_CAPACITY）。 */
  capacity: number;
}

/** 特殊拠点（facilityKind で判別できる判別共用体）。 */
export type FacilityNode = DepotNode | CargoBaseNode | TerminalGarageNode;

/** プレイヤーが出庫先を予約する拠点（車両基地・終点車庫）。 */
export type ExitReservableFacility = DepotNode | TerminalGarageNode;

/** 盤面上のノード（kind で判別：ブロック / 特殊拠点）。 */
export type BoardNode = BlockNode | FacilityNode;

// ---------------------------------------------------------------------------
// エッジ（有向。1ターンで移動可能な経路）
// ---------------------------------------------------------------------------

/**
 * エッジ種別。
 * - advance:  同じ路線上の隣接ブロックへの移動（本線・待避線・駅間・直通境界）
 * - reversal: 引き返し線による反対路線のブロックへの移動（一方通行、1.7章）
 * - entry:    ブロックから特殊拠点への入庫
 * - exit:     特殊拠点からブロックへの出庫
 */
export type EdgeKind = "advance" | "reversal" | "entry" | "exit";

/** 全エッジ共通の項目。列車は from → to の向きにのみ進める。 */
interface BoardEdgeBase {
  id: EdgeId;
  kind: EdgeKind;
  /** 移動元ノード。 */
  from: NodeId;
  /** 移動先ノード。 */
  to: NodeId;
  /** 描画用の中間点（任意。ロジックでは使わない）。 */
  waypoints?: Point[];
}

/** 同じ路線上の隣接ブロックへの移動。 */
export interface AdvanceEdge extends BoardEdgeBase {
  kind: "advance";
  line: LineColor;
}

/**
 * 引き返し線。接続元路線のブロック → 接続先路線のブロック。
 * 独立したブロックや逆方向のエッジは作らない（06_board_data_model.md 4章）。
 */
export interface ReversalEdge extends BoardEdgeBase {
  kind: "reversal";
  /** 設置駅。 */
  stationId: StationId;
  fromLine: LineColor;
  toLine: LineColor;
}

/** 特殊拠点への入庫（from がブロック、to が特殊拠点）。 */
export interface EntryEdge extends BoardEdgeBase {
  kind: "entry";
  /** 入庫元ブロックの路線。 */
  line: LineColor;
}

/** 特殊拠点からの出庫（from が特殊拠点、to がブロック）。 */
export interface ExitEdge extends BoardEdgeBase {
  kind: "exit";
  /** 出庫先ブロックの路線。 */
  line: LineColor;
}

/** 盤面上のエッジ（kind で判別できる判別共用体）。 */
export type BoardEdge = AdvanceEdge | ReversalEdge | EntryEdge | ExitEdge;

// ---------------------------------------------------------------------------
// 盤面
// ---------------------------------------------------------------------------

/**
 * 盤面全体（A社・B社・会社間境界）のグラフ。
 * クライアントへ配信する際は、相手会社の未公開情報をフィルタリングする（FR-04）。
 */
export interface Board {
  nodes: Record<NodeId, BoardNode>;
  edges: Record<EdgeId, BoardEdge>;
  stations: Record<StationId, Station>;
}

/**
 * 出庫予約のエッジの一覧（通信・下書きの形）から、方向ごとの出庫予約を作る。
 * エッジの路線で方向を決める。盤面にないエッジ・出庫エッジでないものは無視する（検証は applyTurnActions）。
 */
export function buildExitReservation(board: Board, edgeIds: readonly EdgeId[]): ExitReservation {
  const reservation = createEmptyExitReservation();
  for (const id of edgeIds) {
    const edge = board.edges[id];
    if (edge?.kind === "exit") reservation[edge.line] = edge.id;
  }
  return reservation;
}

// ---------------------------------------------------------------------------
// ヘルパー
// ---------------------------------------------------------------------------

/** ノードがブロックか。 */
export function isBlock(node: BoardNode): node is BlockNode {
  return node.kind === "block";
}

/** ノードが特殊拠点か。 */
export function isFacility(node: BoardNode): node is FacilityNode {
  return node.kind === "facility";
}

/** ノードから出ていくエッジ（from がそのノード）を取得する。 */
export function getOutgoingEdges(board: Board, nodeId: NodeId): BoardEdge[] {
  return Object.values(board.edges).filter((e) => e.from === nodeId);
}

/** ノードへ入ってくるエッジ（to がそのノード）を取得する。 */
export function getIncomingEdges(board: Board, nodeId: NodeId): BoardEdge[] {
  return Object.values(board.edges).filter((e) => e.to === nodeId);
}

/** 指定会社が操作するブロック（直通境界ブロックは受け取る側の会社に含まれる）。 */
export function getBlocksOperatedBy(board: Board, company: CompanyId): BlockNode[] {
  return Object.values(board.nodes).filter(
    (n): n is BlockNode => isBlock(n) && n.company === company,
  );
}

/** 駅の空き待機数（最大旅客待機数 − 色を問わない現在待機乗客数の合計。0 未満にはならない）。 */
export function getStationVacancy(station: Station): number {
  return Math.max(0, station.capacity - getTotalPassengers(station.waiting));
}

/** 貨物専用の拠点か（積み込み基地は通常列車が進入できない、05_turn_rules.md 2.3章）。 */
export function isFreightOnlyFacility(facility: FacilityNode): boolean {
  return facility.facilityKind === "cargoBase";
}

/**
 * 車両種別として拠点へ入庫できるか（05_turn_rules.md 2.2〜2.4章）。
 * - 積み込み基地：貨物列車のみ
 * - 車両基地・終点車庫：貨物列車は不可
 * 入出庫上限・収容上限は canEnterFacility で別に判定する。
 */
export function canTrainKindEnterFacility(facility: FacilityNode, kind: TrainKind): boolean {
  return isFreightOnlyFacility(facility) ? kind === "freight" : kind !== "freight";
}

/** プレイヤーが出庫先を予約する拠点か（車両基地・終点車庫。積み込み基地は自動出庫）。 */
export function isExitReservable(facility: FacilityNode): facility is ExitReservableFacility {
  return facility.facilityKind !== "cargoBase";
}

/** 次に出庫する編成（格納順の先頭）。格納中の編成がなければ null。 */
export function getNextExitTrainId(facility: FacilityNode): TrainId | null {
  const ids = facility.facilityKind === "cargoBase" ? facility.pendingFreightIds : facility.storedTrainIds;
  return ids[0] ?? null;
}

/**
 * 拠点の最大収容編成数。
 * 上限なし（車両基地）・管理対象外（積み込み基地）の場合は null。
 */
export function getFacilityCapacity(facility: FacilityNode): number | null {
  return facility.facilityKind === "terminalGarage" ? facility.capacity : null;
}

/** 拠点に格納中の編成数（積み込み基地は出庫待ちの貨物列車数）。 */
export function getFacilityTrainCount(facility: FacilityNode): number {
  return facility.facilityKind === "cargoBase"
    ? facility.pendingFreightIds.length
    : facility.storedTrainIds.length;
}

/**
 * このターンにさらに1編成入庫できるか（拠点単位の入庫上限と収容上限のみを判定）。
 * 車両種別による進入制限は isFreightOnlyFacility と組み合わせて判定する。
 */
export function canEnterFacility(facility: FacilityNode): boolean {
  if (facility.entriesThisTurn >= FACILITY_ENTRY_LIMIT_PER_TURN) return false;
  const capacity = getFacilityCapacity(facility);
  return capacity === null || getFacilityTrainCount(facility) < capacity;
}

/** このターンにさらに1編成出庫できるか（拠点単位の出庫上限と、出庫できる編成の有無を判定）。 */
export function canExitFacility(facility: FacilityNode): boolean {
  return (
    facility.exitsThisTurn < getFacilityExitLimit(facility) && getFacilityTrainCount(facility) > 0
  );
}

/** 拠点が1ターンに出庫できる編成数の上限（車両基地2・終点車庫1・積み込み基地1）。 */
export function getFacilityExitLimit(facility: FacilityNode): number {
  return FACILITY_EXIT_LIMIT_PER_TURN[facility.facilityKind];
}
