/**
 * A社・B社の全盤面（10駅・66ブロック・特殊拠点6か所・引き返し線4本）の生成。
 *
 * docs/04_board_layout.md の3〜4章の表を宣言的なデータ（COMPANIES）として写し、
 * docs/06_board_data_model.md 7.1章の規則でノード・エッジ・駅を組み立てる。
 * チュートリアル規模の盤面（shared/fixtures/sampleBoardState.ts）とは独立しており、互いに import しない。
 * 重なる ID（A社のフェントンブリッジ〜ベクスリーフォード区間）は同じ規則で付け、一致を fullBoard.test.ts で検証する。
 *
 * 列車・待機乗客・拠点の格納編成は空にする（正式な初期配置は対象外）。
 * position は描画用の仮の論理座標で、ロジックでは参照しない。
 */

import type {
  AdvanceEdge,
  Board,
  BoardEdge,
  BoardNode,
  CargoBaseNode,
  CargoBaseVariant,
  CompanyId,
  DepotNode,
  EntryEdge,
  ExitEdge,
  LineColor,
  NodeId,
  Point,
  ReversalDirection,
  ReversalEdge,
  SectionBlock,
  Station,
  StationBlock,
  StationId,
  StationStructure,
  StationTrack,
  TerminalGarageNode,
} from "../types/board";
import { TERMINAL_GARAGE_CAPACITY, createEmptyExitReservation } from "../types/board";
import { createEmptyPassengerCounts } from "../types/passenger";

// ---------------------------------------------------------------------------
// 盤面の構成（04 3〜4章）
// ---------------------------------------------------------------------------

type FacilitySide = "west" | "east";

interface StationSpec {
  /** 駅IDの末尾（`{社}-ST-{code}`）。 */
  code: string;
  /** ブロックIDに使う駅コード。 */
  blockCode: string;
  name: string;
  structure: StationStructure;
  /** 引き返し線の向き（設置駅のみ）。 */
  reversal: ReversalDirection | null;
}

/** 駅間に接続する特殊拠点。side は駅間のどちら側の駅に寄せて接続するか（04 3.3章・4.3章の「接続位置」）。 */
type SectionFacilitySpec =
  | { kind: "depot"; side: FacilitySide }
  | { kind: "cargoBase"; variant: CargoBaseVariant; side: FacilitySide };

interface SectionSpec {
  /** ブロックIDに使う区間コード。 */
  code: string;
  facility: SectionFacilitySpec | null;
}

interface CompanySpec {
  company: CompanyId;
  /** 西から東への駅の並び。 */
  stations: StationSpec[];
  /** 隣接する駅の間（stations.length - 1 個）。 */
  sections: SectionSpec[];
  /** 終点車庫の位置（west＝西端の駅、east＝東端の駅）。 */
  garageSide: FacilitySide;
}

const GREEN_TO_BLUE: ReversalDirection = { fromLine: "green", toLine: "blue" };
const BLUE_TO_GREEN: ReversalDirection = { fromLine: "blue", toLine: "green" };

const COMPANIES: readonly CompanySpec[] = [
  {
    company: "A",
    garageSide: "west",
    stations: [
      { code: "FLINT", blockCode: "FLI", name: "フリントン・ベイ", structure: "major", reversal: null },
      { code: "ASH", blockCode: "ASH", name: "アッシュベリー・コモン", structure: "intermediate", reversal: null },
      { code: "FENTON", blockCode: "FEN", name: "フェントンブリッジ", structure: "major", reversal: GREEN_TO_BLUE },
      { code: "WISTER", blockCode: "WIS", name: "ウィスターブルヒース", structure: "intermediate", reversal: null },
      { code: "BEXLEY", blockCode: "BEX", name: "ベクスリーフォード", structure: "major", reversal: BLUE_TO_GREEN },
    ],
    sections: [
      { code: "FA", facility: { kind: "cargoBase", variant: "port", side: "east" } },
      { code: "AF", facility: null },
      { code: "FW", facility: { kind: "depot", side: "east" } },
      { code: "WB", facility: null },
    ],
  },
  {
    company: "B",
    garageSide: "east",
    stations: [
      { code: "LARK", blockCode: "LAR", name: "ラークシャー", structure: "major", reversal: GREEN_TO_BLUE },
      { code: "GREY", blockCode: "GRE", name: "グレイストンヒル", structure: "intermediate", reversal: null },
      { code: "ELMS", blockCode: "ELM", name: "エルムスウォース・バレー", structure: "major", reversal: BLUE_TO_GREEN },
      { code: "THOMAS", blockCode: "THO", name: "トーマスフィールド・クロス", structure: "intermediate", reversal: null },
      { code: "RAVEN", blockCode: "RAV", name: "レイブンズゲート", structure: "major", reversal: null },
    ],
    sections: [
      { code: "LG", facility: null },
      { code: "GE", facility: { kind: "depot", side: "west" } },
      { code: "ET", facility: null },
      { code: "TR", facility: { kind: "cargoBase", variant: "mountain", side: "west" } },
    ],
  },
];

/** 駅の最大旅客待機数（04 3.2章・4.2章）。 */
const STATION_CAPACITY: Record<StationStructure, number> = { major: 4, intermediate: 2 };

// ---------------------------------------------------------------------------
// ID・座標
// ---------------------------------------------------------------------------

function lineCode(line: LineColor): "G" | "B" {
  return line === "green" ? "G" : "B";
}

function stationId(company: CompanyId, spec: StationSpec): StationId {
  return `${company}-ST-${spec.code}`;
}

/** 駅構内ブロックのID。中間駅は番線の接尾辞を付けない。 */
function stationBlockId(company: CompanyId, spec: StationSpec, line: LineColor, track: StationTrack): NodeId {
  const base = `${company}-${spec.blockCode}-${lineCode(line)}`;
  return spec.structure === "intermediate" ? base : `${base}-${track === "main" ? "MAIN" : "SIDING"}`;
}

/** 指定した路線の駅構内ブロック（主要駅は本線・待避線、中間駅は本線のみ）。 */
function stationBlockIds(company: CompanyId, spec: StationSpec, line: LineColor): NodeId[] {
  const tracks: StationTrack[] = spec.structure === "major" ? ["main", "siding"] : ["main"];
  return tracks.map((track) => stationBlockId(company, spec, line, track));
}

function sectionBlockId(company: CompanyId, section: SectionSpec, line: LineColor, index: 1 | 2): NodeId {
  return `${company}-${section.code}-${lineCode(line)}${index}`;
}

const BORDER_IDS: Record<LineColor, NodeId> = { green: "X-BORDER-G", blue: "X-BORDER-B" };

/** 番線ごとの行（y）。緑線を上、青線を下に描く。終点車庫は緑線と青線の間に置く。 */
const ROW = { greenSiding: 0, greenMain: 1, blueMain: 2, blueSiding: 3, facility: 4, garage: 1.5 } as const;

function stationRow(line: LineColor, track: StationTrack): number {
  if (line === "green") return track === "main" ? ROW.greenMain : ROW.greenSiding;
  return track === "main" ? ROW.blueMain : ROW.blueSiding;
}

function lineRow(line: LineColor): number {
  return line === "green" ? ROW.greenMain : ROW.blueMain;
}

function pos(x: number, y: number): Point {
  return { x, y };
}

// ---------------------------------------------------------------------------
// エッジ
// ---------------------------------------------------------------------------

function advance(from: NodeId, to: NodeId, line: LineColor): AdvanceEdge {
  return { id: `E-ADV-${from}-${to}`, kind: "advance", from, to, line };
}

function reversal(
  from: NodeId,
  to: NodeId,
  stationId: StationId,
  fromLine: LineColor,
  toLine: LineColor,
): ReversalEdge {
  return { id: `E-REV-${from}-${to}`, kind: "reversal", from, to, stationId, fromLine, toLine };
}

function entry(from: NodeId, to: NodeId, line: LineColor): EntryEdge {
  return { id: `E-IN-${from}-${to}`, kind: "entry", from, to, line };
}

function exit(from: NodeId, to: NodeId, line: LineColor): ExitEdge {
  return { id: `E-OUT-${from}-${to}`, kind: "exit", from, to, line };
}

/** 同じ位置（駅構内・駅間・境界）にある、路線ごとのブロック。 */
type Stop = Record<LineColor, NodeId[]>;

function toRecord<T extends { id: string }>(items: T[], label: string): Record<string, T> {
  const record: Record<string, T> = {};
  for (const item of items) {
    if (item.id in record) throw new Error(`${label} の ID が重複しています: ${item.id}`);
    record[item.id] = item;
  }
  return record;
}

// ---------------------------------------------------------------------------
// 生成
// ---------------------------------------------------------------------------

/**
 * 全盤面を生成する（呼び出しごとに新しいオブジェクト）。
 * ノード72（ブロック66＋特殊拠点6）、駅10、エッジ100（advance 72 / reversal 4 / entry 12 / exit 12）。
 */
export function createFullBoard(): Board {
  const nodes: BoardNode[] = [];
  const edges: BoardEdge[] = [];
  const stations: Station[] = [];
  /** 西から東への停止位置の並び。移動エッジはこの並びの隣どうしから作る。 */
  const stops: Stop[] = [];
  /** 次に使う列（西端の終点車庫の分として 0 を空けておく）。 */
  let col = 1;

  COMPANIES.forEach((spec, companyIndex) => {
    const { company } = spec;

    spec.stations.forEach((st, i) => {
      const stId = stationId(company, st);
      const x = col++;
      const blockIds: NodeId[] = [];
      const stop: Stop = { green: [], blue: [] };

      for (const line of ["green", "blue"] as const) {
        for (const track of st.structure === "major" ? (["main", "siding"] as const) : (["main"] as const)) {
          const block: StationBlock = {
            id: stationBlockId(company, st, line, track),
            kind: "block",
            location: "station",
            company,
            line,
            stationId: stId,
            track,
            position: pos(x, stationRow(line, track)),
          };
          nodes.push(block);
          stop[line].push(block.id);
        }
      }
      // 構内ブロックの並びは 緑本線・緑待避線・青本線・青待避線（中間駅は緑・青）
      blockIds.push(...stop.green, ...stop.blue);
      stops.push(stop);

      stations.push({
        id: stId,
        name: st.name,
        company,
        structure: st.structure,
        capacity: STATION_CAPACITY[st.structure],
        waiting: createEmptyPassengerCounts(),
        blockIds,
        reversal: st.reversal,
        position: pos(x, ROW.facility),
      });

      // 引き返し線：接続元路線の待避線から接続先路線の待避線へのみ（04 1.7章）
      if (st.reversal) {
        const { fromLine, toLine } = st.reversal;
        edges.push(
          reversal(
            stationBlockId(company, st, fromLine, "siding"),
            stationBlockId(company, st, toLine, "siding"),
            stId,
            fromLine,
            toLine,
          ),
        );
      }

      if (i === spec.stations.length - 1) return;

      // 次の駅までの駅間（各線2ブロック）
      const section = spec.sections[i]!;
      const next = spec.stations[i + 1]!;
      const between: [StationId, StationId] = [stId, stationId(company, next)];
      const sectionCols: Record<1 | 2, number> = { 1: col, 2: col + 1 };
      for (const index of [1, 2] as const) {
        const sx = col++;
        const sectionStop: Stop = { green: [], blue: [] };
        for (const line of ["green", "blue"] as const) {
          const block: SectionBlock = {
            id: sectionBlockId(company, section, line, index),
            kind: "block",
            location: "section",
            company,
            line,
            between,
            index,
            position: pos(sx, lineRow(line)),
          };
          nodes.push(block);
          sectionStop[line].push(block.id);
        }
        stops.push(sectionStop);
      }

      if (section.facility) {
        addSectionFacility(spec, section, section.facility, st, next, sectionCols);
      }
    });

    // 会社間の直通境界（各線1ブロック。二重に生成しない）
    if (companyIndex < COMPANIES.length - 1) {
      const x = col++;
      const stop: Stop = { green: [], blue: [] };
      for (const line of ["green", "blue"] as const) {
        // 青線は A→B、緑線は B→A。操作権は列車を受け取る側（04 6.3章）
        const fromCompany: CompanyId = line === "blue" ? "A" : "B";
        const toCompany: CompanyId = line === "blue" ? "B" : "A";
        nodes.push({
          id: BORDER_IDS[line],
          kind: "block",
          location: "border",
          company: toCompany,
          line,
          fromCompany,
          toCompany,
          position: pos(x, lineRow(line)),
        });
        stop[line].push(BORDER_IDS[line]);
      }
      stops.push(stop);
    }
  });

  /** 会社の終点車庫の x 座標（西端は 0、東端は最後の停止位置の次の列）。 */
  const garageX = (side: FacilitySide) => (side === "west" ? 0 : col);

  for (const spec of COMPANIES) {
    addGarage(spec, garageX(spec.garageSide));
  }

  // 青線（→ 西から東）
  for (let i = 0; i < stops.length - 1; i++) {
    for (const from of stops[i]!.blue) {
      for (const to of stops[i + 1]!.blue) edges.push(advance(from, to, "blue"));
    }
  }
  // 緑線（← 東から西）
  for (let i = stops.length - 1; i > 0; i--) {
    for (const from of stops[i]!.green) {
      for (const to of stops[i - 1]!.green) edges.push(advance(from, to, "green"));
    }
  }

  const board: Board = {
    nodes: toRecord(nodes, "ノード"),
    edges: toRecord(edges, "エッジ"),
    stations: toRecord(stations, "駅"),
  };
  for (const edge of edges) {
    if (!(edge.from in board.nodes) || !(edge.to in board.nodes)) {
      throw new Error(`エッジの端点がノードにありません: ${edge.id}`);
    }
  }
  return board;

  // -------------------------------------------------------------------------

  /** 駅間に接続する車両基地・積み込み基地と、その入出庫エッジを追加する（04 3.4・3.5・4.4・4.5章）。 */
  function addSectionFacility(
    spec: CompanySpec,
    section: SectionSpec,
    facility: SectionFacilitySpec,
    west: StationSpec,
    east: StationSpec,
    sectionCols: Record<1 | 2, number>,
  ) {
    const { company } = spec;
    const id = `${company}-${facility.kind === "depot" ? "DEPOT" : "CARGO"}`;
    const position = pos(
      facility.side === "east" ? sectionCols[2] + 0.5 : sectionCols[1] - 0.5,
      ROW.facility,
    );
    const common = { id, kind: "facility" as const, company, entriesThisTurn: 0, exitsThisTurn: 0, position };
    const node: DepotNode | CargoBaseNode =
      facility.kind === "depot"
        ? { ...common, facilityKind: "depot", name: `${company}社車両基地`, storedTrainIds: [], exitReservation: createEmptyExitReservation() }
        : {
            ...common,
            facilityKind: "cargoBase",
            variant: facility.variant,
            name: facility.variant === "port" ? "港湾詰め込み基地" : "山岳物資基地",
            pendingFreightIds: [],
          };
    nodes.push(node);

    // 接続側の駅へ寄せて接続する。緑線は西行き・青線は東行きのため、
    // 東寄り：入庫 緑＝東の駅 / 青＝駅間B2、出庫 緑＝駅間G2 / 青＝東の駅
    // 西寄り：入庫 緑＝駅間G1 / 青＝西の駅、出庫 緑＝西の駅 / 青＝駅間B1
    if (facility.side === "east") {
      for (const from of stationBlockIds(company, east, "green")) edges.push(entry(from, id, "green"));
      edges.push(entry(sectionBlockId(company, section, "blue", 2), id, "blue"));
      edges.push(exit(id, sectionBlockId(company, section, "green", 2), "green"));
      for (const to of stationBlockIds(company, east, "blue")) edges.push(exit(id, to, "blue"));
    } else {
      edges.push(entry(sectionBlockId(company, section, "green", 1), id, "green"));
      for (const from of stationBlockIds(company, west, "blue")) edges.push(entry(from, id, "blue"));
      for (const to of stationBlockIds(company, west, "green")) edges.push(exit(id, to, "green"));
      edges.push(exit(id, sectionBlockId(company, section, "blue", 1), "blue"));
    }
  }

  /** 路線終端の終点車庫と、終端駅の本線・待避線との入出庫エッジを追加する（04 2.2章・3.6章・4.6章）。 */
  function addGarage(spec: CompanySpec, x: number) {
    const { company } = spec;
    const id = `${company}-GARAGE`;
    const garage: TerminalGarageNode = {
      id,
      kind: "facility",
      facilityKind: "terminalGarage",
      company,
      name: `${company}社終点車庫`,
      entriesThisTurn: 0,
      exitsThisTurn: 0,
      storedTrainIds: [],
      exitReservation: createEmptyExitReservation(),
      capacity: TERMINAL_GARAGE_CAPACITY,
      position: pos(x, ROW.garage),
    };
    nodes.push(garage);

    // 西端は緑線（西行き）から入庫して青線へ出庫、東端は青線（東行き）から入庫して緑線へ出庫する
    const terminal = spec.garageSide === "west" ? spec.stations[0]! : spec.stations[spec.stations.length - 1]!;
    const inLine: LineColor = spec.garageSide === "west" ? "green" : "blue";
    const outLine: LineColor = inLine === "green" ? "blue" : "green";
    for (const from of stationBlockIds(company, terminal, inLine)) edges.push(entry(from, id, inLine));
    for (const to of stationBlockIds(company, terminal, outLine)) edges.push(exit(id, to, outLine));
  }
}
