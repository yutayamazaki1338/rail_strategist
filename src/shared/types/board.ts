/**
 * 路線図（盤面）に関する共通型定義。
 *
 * - ノード: 駅 / 分岐ポイント / 車庫 / 直通境界ポイント / 港・積み込み所
 * - エッジ: ノード間の線路区間
 * - 路線: エッジ・ノードをまとめた系統（表示カラー・ルート）
 *
 * フロントエンドの2D描画（座標・カラー）とサーバ側の盤面ロジック（接続・定員・分岐状態）の
 * 双方から参照できるよう、JSON シリアライズ可能なプレーンなデータ構造のみで構成する。
 * 列車そのものの型は train.ts、乗客の山札などは passenger.ts で定義する。
 *
 * 参照: docs/00_gamedesign_abstract.md（4章・5章・7章）, docs/01_requirements..md（FR-04, FR-20, FR-22, FR-30, FR-40）
 */

import type { CompanyId } from "./game";

// ---------------------------------------------------------------------------
// 担当会社
// ---------------------------------------------------------------------------

/**
 * 担当会社（A社 / B社）の識別型。
 * 定義の重複を避けるため game.ts の CompanyId をそのまま再エクスポートする。
 */
export type { CompanyId };

// ---------------------------------------------------------------------------
// 識別子・座標
// ---------------------------------------------------------------------------

/** ノードID（盤面内で一意。例: "A-st-01"）。 */
export type NodeId = string;

/** エッジ（線路区間）ID（盤面内で一意）。 */
export type EdgeId = string;

/** 路線ID（盤面内で一意）。 */
export type LineId = string;

/**
 * 列車ID。列車の詳細型は train.ts で定義する。
 * 車庫の格納編成を参照するためだけにここで文字列として扱う。
 */
export type TrainRef = string;

/** 2D描画用の座標（路線図の論理座標系。ピクセル変換はクライアント側で行う）。 */
export interface Point {
  x: number;
  y: number;
}

// ---------------------------------------------------------------------------
// ノード
// ---------------------------------------------------------------------------

/**
 * ノード種別。
 * - station:  駅（乗客が発生・待機する）
 * - junction: 分岐ポイント
 * - depot:    車庫
 * - through:  直通境界ポイント（相手会社の盤面へ列車を受け渡す）
 * - port:     港 / 積み込み所（貨物列車の目的地）
 */
export type BoardNodeKind = "station" | "junction" | "depot" | "through" | "port";

/** 全ノード共通の項目。 */
interface BoardNodeBase {
  id: NodeId;
  kind: BoardNodeKind;
  /** このノードを管轄する会社。 */
  owner: CompanyId;
  /** 表示名（駅名など）。 */
  name: string;
  /** 2D描画用の座標。 */
  position: Point;
}

/** 駅。 */
export interface StationNode extends BoardNodeBase {
  kind: "station";
  /** 最大旅客待機数（定員上限）。超過分は減点対象（FR-30）。 */
  capacity: number;
  /** 現在の待機乗客数（0〜capacity）。 */
  waitingPassengers: number;
}

/** 分岐ポイントで選択可能な進行方向（1つの出口）。 */
export interface JunctionRoute {
  /** この方向に進むときに通るエッジ。 */
  edgeId: EdgeId;
  /** UI表示用ラベル（例: "左", "港方面"）。 */
  label: string;
}

/** 分岐ポイント。 */
export interface JunctionNode extends BoardNodeBase {
  kind: "junction";
  /** 選択可能な進行方向（2件以上）。 */
  routes: JunctionRoute[];
  /** 現在の切り替え状態（routes のいずれかの edgeId）。 */
  selectedEdgeId: EdgeId;
}

/** 車庫。出し入れは1ターン1編成まで（FR-22）。 */
export interface DepotNode extends BoardNodeBase {
  kind: "depot";
  /** 格納できる最大編成数。 */
  capacity: number;
  /** 現在格納中の列車ID。 */
  storedTrainIds: TrainRef[];
}

/** 直通境界ポイント。相手盤面の対応ポイントと対になる。 */
export interface ThroughNode extends BoardNodeBase {
  kind: "through";
  /** 接続先（相手会社盤面の直通境界ポイント）。 */
  partner: {
    company: CompanyId;
    nodeId: NodeId;
  };
}

/**
 * 港 / 積み込み所の種類。
 * - port:        港（例: A社エリア）
 * - loadingYard: 積み込み所（例: B社山間部）
 * 到着判定の厳密な条件は TBD-02。
 */
export type PortVariant = "port" | "loadingYard";

/** 港 / 積み込み所（貨物列車の目的地、FR-33）。 */
export interface PortNode extends BoardNodeBase {
  kind: "port";
  variant: PortVariant;
}

/** 盤面上のノード（kind で判別できる判別共用体）。 */
export type BoardNode = StationNode | JunctionNode | DepotNode | ThroughNode | PortNode;

/** kind からノード型を引くための対応表。 */
export interface BoardNodeByKind {
  station: StationNode;
  junction: JunctionNode;
  depot: DepotNode;
  through: ThroughNode;
  port: PortNode;
}

// ---------------------------------------------------------------------------
// エッジ・路線
// ---------------------------------------------------------------------------

/**
 * 線路区間（2ノード間の接続）。
 * 向きを持たない（どちらからでも走行できる）ものとし、列車の進行方向は train.ts 側で持つ。
 */
export interface BoardEdge {
  id: EdgeId;
  /** 両端のノード。 */
  nodes: [NodeId, NodeId];
  /** 所属する路線。 */
  lineId: LineId;
  /**
   * 描画用の中間点（曲線・折れ線にしたい場合のみ）。
   * 省略時は両端ノードを直線で結ぶ。
   */
  waypoints?: Point[];
}

/** 路線（系統）。描画カラーとルート（通過順）を持つ。 */
export interface RailLine {
  id: LineId;
  /** 路線名（例: "本線", "港線"）。 */
  name: string;
  /** 描画カラー（CSS カラー文字列。例: "#d94f3d"）。 */
  color: string;
  /** 管轄する会社。 */
  owner: CompanyId;
  /** 路線の通過順に並べたノードID（ルート表示・凡例用）。 */
  route: NodeId[];
}

// ---------------------------------------------------------------------------
// 盤面
// ---------------------------------------------------------------------------

/**
 * 1社分の盤面（路線図）。
 * 互いの盤面は非公開のため、クライアントへは自社分のみを配信する（FR-04）。
 * ID で直接引けるよう Record で保持する。
 */
export interface Board {
  owner: CompanyId;
  nodes: Record<NodeId, BoardNode>;
  edges: Record<EdgeId, BoardEdge>;
  lines: Record<LineId, RailLine>;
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

/** ノードに接続しているエッジを取得する。 */
export function getEdgesOfNode(board: Board, nodeId: NodeId): BoardEdge[] {
  return Object.values(board.edges).filter((e) => e.nodes.includes(nodeId));
}

/** エッジの反対側のノードIDを返す（nodeId がエッジの端でなければ null）。 */
export function getOppositeNodeId(edge: BoardEdge, nodeId: NodeId): NodeId | null {
  if (edge.nodes[0] === nodeId) return edge.nodes[1];
  if (edge.nodes[1] === nodeId) return edge.nodes[0];
  return null;
}

/** 駅の空き待機数（定員 − 現在の待機乗客数。0 未満にはならない）。 */
export function getStationVacancy(station: StationNode): number {
  return Math.max(0, station.capacity - station.waitingPassengers);
}
