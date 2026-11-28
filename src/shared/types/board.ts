/**
 * 路線図（盤面）に関する共通型定義。
 *
 * 盤面はノード（nodes）と有向エッジ（edges）のグラフで表現する（docs/04_board_layout.md 4章）。
 * - 列車の移動可能方向はエッジの向き（from → to）だけで決まり、描画座標や見た目からは判定しない。
 * - 駅本体（乗客の待機）と駅構内の線路ブロック（列車の位置・占有）は別ノードとして分離する。
 * - 座標（position）は 2D 描画専用の情報であり、ゲームロジックでは参照しない。
 *
 * フロントエンドの描画とサーバ側の盤面ロジックの双方から使えるよう、
 * JSON シリアライズ可能なプレーンなデータ構造のみで構成する。
 *
 * 参照: docs/04_board_layout.md, docs/00_gamedesign_abstract.md, docs/01_requirements..md
 */

import type { CompanyId } from "./game";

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

/** 盤面ID（例: "board-A"＝A社担当エリア, "board-B"＝B社担当エリア）。 */
export type BoardId = string;

/** ノードID（盤面内で一意）。 */
export type NodeId = string;

/** エッジID（盤面内で一意）。 */
export type EdgeId = string;

/** 列車ID。列車の詳細（種別など）は train.ts で定義する。 */
export type TrainId = string;

/**
 * 線路種別（1.2章）。
 * - main:     本線
 * - siding:   待避線（同一方向の本線から分岐し、同一方向の本線へ復帰）
 * - reversal: 引き返し線（緑線と青線を接続し進行方向を反転。一方通行）
 * - access:   基地接続線（車両基地・積み込み基地と本線を接続）
 */
export type TrackKind = "main" | "siding" | "reversal" | "access";

// ---------------------------------------------------------------------------
// 進行方向
// ---------------------------------------------------------------------------

/** 盤面上の進行方向（west＝左向き `←` / east＝右向き `→`）。 */
export type TravelDirection = "west" | "east";

/** 各路線の進行方向（1.1章：緑線は右→左、青線は左→右）。 */
export const LINE_DIRECTIONS: Readonly<Record<LineColor, TravelDirection>> = {
  green: "west",
  blue: "east",
};

/** 2D描画用の座標（盤面の論理座標系。ピクセル変換はクライアント側で行う）。 */
export interface Point {
  x: number;
  y: number;
}

// ---------------------------------------------------------------------------
// ノード
// ---------------------------------------------------------------------------

/**
 * ノード種別（1.2章）。
 * - station:     駅（乗客が待機する拠点。列車は載らない）
 * - trackBlock:  線路ブロック（列車の位置・占有を管理する区間）
 * - junction:    分岐ポイント
 * - depot:       車両基地
 * - cargoBase:   積み込み基地（港湾詰め込み基地 / 山岳物資基地）
 * - directPoint: 直通境界ポイント
 */
export type BoardNodeKind =
  | "station"
  | "trackBlock"
  | "junction"
  | "depot"
  | "cargoBase"
  | "directPoint";

/** 全ノード共通の項目（位置・所属情報）。 */
interface BoardNodeBase {
  id: NodeId;
  kind: BoardNodeKind;
  /** 担当会社。 */
  company: CompanyId;
  /** 所属する盤面。 */
  boardId: BoardId;
  /** 2D描画用の座標（ロジックでは使わない）。 */
  position: Point;
  /** 表示用ラベル（駅名・拠点名など。省略可）。 */
  label?: string;
}

/** 駅本体。乗客の待機を管理し、列車の位置は駅構内の線路ブロックで管理する。 */
export interface StationNode extends BoardNodeBase {
  kind: "station";
  /** 駅名（例: "フェントンブリッジ"）。 */
  name: string;
  /** 最大旅客待機数（2 または 4 等）。超過分は減点対象（FR-30）。 */
  capacity: number;
  /** 現在の待機乗客数（0〜capacity）。 */
  waitingPassengers: number;
  /** この駅の構内にある線路ブロック（本線・待避線など）。 */
  trackBlockIds: NodeId[];
}

/** 線路ブロック。列車はこの単位で位置・占有を持つ。 */
export interface TrackBlockNode extends BoardNodeBase {
  kind: "trackBlock";
  /** 線路種別。 */
  trackKind: TrackKind;
  /**
   * 所属する路線。本線・待避線・基地接続線では接続している路線、
   * 緑線と青線をまたぐ引き返し線では null。
   */
  line: LineColor | null;
  /** 駅構内のブロックであれば、その駅本体のID。駅間区間なら null。 */
  stationId: NodeId | null;
}

/** 分岐ポイントで選べる経路（1つの出口）。 */
export interface JunctionRoute {
  /** この経路で進むときに通る出口エッジ（from がこの分岐ポイント）。 */
  edgeId: EdgeId;
  /** UI表示用ラベル（例: "本線", "待避線", "引き返し"）。 */
  label: string;
}

/** 分岐ポイント。到着した列車は selectedEdgeId のエッジへ進む。 */
export interface JunctionNode extends BoardNodeBase {
  kind: "junction";
  /** 接続可能な経路（2件以上）。 */
  routes: JunctionRoute[];
  /** 現在の切り替え状態（routes のいずれかの edgeId）。 */
  selectedEdgeId: EdgeId;
}

/** 車両基地。出庫・入庫は1ターン1編成まで（FR-22）。 */
export interface DepotNode extends BoardNodeBase {
  kind: "depot";
  /** 格納できる最大編成数。 */
  capacity: number;
  /** 現在格納中の列車。 */
  storedTrainIds: TrainId[];
}

/**
 * 積み込み基地の種類。
 * - port:     港湾詰め込み基地（A社）
 * - mountain: 山岳物資基地（B社）
 */
export type CargoBaseVariant = "port" | "mountain";

/** 積み込み基地（貨物列車の出発・到着拠点、FR-33）。 */
export interface CargoBaseNode extends BoardNodeBase {
  kind: "cargoBase";
  variant: CargoBaseVariant;
}

/** 直通境界ポイントの接続先。 */
export interface DirectPointLink {
  boardId: BoardId;
  nodeId: NodeId;
}

/** 直通境界ポイント。隣接盤面と路線ごとに車両を受け渡す接続端。 */
export interface DirectPointNode extends BoardNodeBase {
  kind: "directPoint";
  /** 受け渡しを行う路線。 */
  line: LineColor;
  /** 盤面のどちらの端にあるか。 */
  side: TravelDirection;
  /** 接続先（隣接盤面の対応ポイント）。画面端などで未接続なら null。 */
  link: DirectPointLink | null;
}

/** 盤面上のノード（kind で判別できる判別共用体）。 */
export type BoardNode =
  | StationNode
  | TrackBlockNode
  | JunctionNode
  | DepotNode
  | CargoBaseNode
  | DirectPointNode;

/** kind からノード型を引くための対応表。 */
export interface BoardNodeByKind {
  station: StationNode;
  trackBlock: TrackBlockNode;
  junction: JunctionNode;
  depot: DepotNode;
  cargoBase: CargoBaseNode;
  directPoint: DirectPointNode;
}

// ---------------------------------------------------------------------------
// エッジ（有向）
// ---------------------------------------------------------------------------

/** 全エッジ共通の項目。列車は from → to の向きにのみ進める。 */
interface BoardEdgeBase {
  id: EdgeId;
  /** 進入元ノード。 */
  from: NodeId;
  /** 進入先ノード。 */
  to: NodeId;
  trackKind: TrackKind;
  /** 描画用の中間点（折れ線にしたい場合のみ。ロジックでは使わない）。 */
  waypoints?: Point[];
}

/** 本線・待避線・基地接続線のエッジ。1つの路線に属する。 */
export interface LineEdge extends BoardEdgeBase {
  trackKind: "main" | "siding" | "access";
  line: LineColor;
}

/**
 * 引き返し線のエッジ。接続元路線 → 接続先路線の一方通行（1.3章）。
 * 逆方向は通行できないため、逆向きのエッジは作らない。
 */
export interface ReversalEdge extends BoardEdgeBase {
  trackKind: "reversal";
  /** 接続元路線（例: フェントンブリッジでは green）。 */
  fromLine: LineColor;
  /** 接続先路線（例: フェントンブリッジでは blue）。 */
  toLine: LineColor;
}

/** 盤面上のエッジ（trackKind で判別できる判別共用体）。 */
export type BoardEdge = LineEdge | ReversalEdge;

// ---------------------------------------------------------------------------
// 盤面
// ---------------------------------------------------------------------------

/**
 * 1盤面分の路線図グラフ。
 * 互いの盤面は非公開のため、クライアントへは自社分のみを配信する（FR-04）。
 */
export interface Board {
  id: BoardId;
  /** 担当会社。 */
  company: CompanyId;
  /** 表示名（例: "盤面2"）。 */
  name: string;
  nodes: Record<NodeId, BoardNode>;
  edges: Record<EdgeId, BoardEdge>;
}

// ---------------------------------------------------------------------------
// 列車の位置・状態
// ---------------------------------------------------------------------------

/** 列車の進行 / 停止状態（次ターンに進むか止まるか、FR-20）。 */
export type TrainMotion = "go" | "stop";

/** 列車の現在位置（線路ブロック単位）。 */
export interface TrainPosition {
  boardId: BoardId;
  /** 列車が載っている線路ブロック（TrackBlockNode の id）。 */
  blockId: NodeId;
}

/**
 * 盤面上の列車の状態。
 * 列車の種別（A社/B社/王宮/貨物）などは train.ts の型と組み合わせて使う。
 */
export interface TrainOnBoard {
  trainId: TrainId;
  position: TrainPosition;
  /** 進行方向（描画用。移動先の判定はエッジの向きで行う）。 */
  direction: TravelDirection;
  /** 進行 / 停止。 */
  motion: TrainMotion;
}

// ---------------------------------------------------------------------------
// ヘルパー
// ---------------------------------------------------------------------------

/** ノードが指定 kind かを判定する型ガード。 */
export function isNodeKind<K extends BoardNodeKind>(
  node: BoardNode,
  kind: K,
): node is BoardNodeByKind[K] {
  return node.kind === kind;
}

/** 盤面から指定 kind のノードを一覧で取得する。 */
export function getNodesByKind<K extends BoardNodeKind>(
  board: Board,
  kind: K,
): BoardNodeByKind[K][] {
  return Object.values(board.nodes).filter((n): n is BoardNodeByKind[K] =>
    isNodeKind(n, kind),
  );
}

/** ノードから出ていくエッジ（from がそのノード）を取得する。 */
export function getOutgoingEdges(board: Board, nodeId: NodeId): BoardEdge[] {
  return Object.values(board.edges).filter((e) => e.from === nodeId);
}

/** ノードへ入ってくるエッジ（to がそのノード）を取得する。 */
export function getIncomingEdges(board: Board, nodeId: NodeId): BoardEdge[] {
  return Object.values(board.edges).filter((e) => e.to === nodeId);
}

/**
 * 現在の分岐状態を反映した、実際に進める出口エッジを取得する。
 * 分岐ポイントでは選択中のエッジのみ、それ以外は出ていくエッジすべてを返す。
 */
export function getActiveOutgoingEdges(board: Board, nodeId: NodeId): BoardEdge[] {
  const node = board.nodes[nodeId];
  const outgoing = getOutgoingEdges(board, nodeId);
  if (node && isNodeKind(node, "junction")) {
    return outgoing.filter((e) => e.id === node.selectedEdgeId);
  }
  return outgoing;
}

/** 駅の空き待機数（最大旅客待機数 − 現在待機乗客数。0 未満にはならない）。 */
export function getStationVacancy(station: StationNode): number {
  return Math.max(0, station.capacity - station.waitingPassengers);
}
