/**
 * A社チュートリアル規模のサンプル初期状態（モックデータ）。
 *
 * サーバ通信・画面遷移・秘匿フィルタリング（A社/B社視点の出し分け）は扱わず、
 * 盤面上の列車移動・移動先選択・状態更新・乗客回収を検証するためのデータ。
 *
 * 対象区間は docs/04_board_layout.md の A社エリアのうち、
 * フェントンブリッジ〜ウィスターブルヒース〜ベクスリーフォード（旧A社・盤面2）。
 * - 引き返し線 2本（フェントンブリッジ 緑→青 / ベクスリーフォード 青→緑）で循環できる
 * - A社車両基地（フェントンブリッジ〜ウィスターブルヒース間のウィスターブルヒース側）
 * - 主要駅の待避線
 * 区間外（フリントン・ベイ側・B社側・直通境界）は含めないため、
 * フェントンブリッジの緑線・ベクスリーフォードの青線は引き返し線のみが出口となる。
 *
 * 座標（position）は描画確認用の仮の論理座標であり、ロジックでは参照しない。
 * 引き返し線が接続する番線の組み合わせは未確定（TBD-05）のため、
 * 接続元の本線・待避線から接続先の本線・待避線へのすべての組み合わせを仮に接続する。
 */

import type {
  AdvanceEdge,
  Board,
  BoardEdge,
  BoardNode,
  DepotNode,
  EntryEdge,
  ExitEdge,
  LineColor,
  NodeId,
  Point,
  ReversalEdge,
  SectionBlock,
  Station,
  StationBlock,
  StationId,
  StationTrack,
  TrainId,
} from "../../shared/types/board";
import type { GameState, UnixTimeMs } from "../../shared/types/game";
import {
  OPERATION_TIME_LIMIT_SEC,
  TOTAL_TURNS,
  createEmptyRequestState,
  createEmptyScoreState,
} from "../../shared/types/game";
import type { DeckCardSpec, DeckComposition, DeckSet, PassengerCounts } from "../../shared/types/passenger";
import {
  createCardsFromSpecs,
  createEmptyCompanyDecks,
  createEmptyPassengerCounts,
  filterSpecsByCompany,
} from "../../shared/types/passenger";
import type { LocalTrain, Train } from "../../shared/types/train";
import { createDefaultControl } from "../../shared/types/train";

// ---------------------------------------------------------------------------
// ID
// ---------------------------------------------------------------------------

/** 駅ID。 */
export const STATION_IDS = {
  fentonbridge: "A-ST-FENTON",
  wisterbullHeath: "A-ST-WISTER",
  bexleyford: "A-ST-BEXLEY",
} as const satisfies Record<string, StationId>;

/** ブロック・拠点のID。 */
export const NODE_IDS = {
  // フェントンブリッジ（主要駅）
  fentonGreenMain: "A-FEN-G-MAIN",
  fentonGreenSiding: "A-FEN-G-SIDING",
  fentonBlueMain: "A-FEN-B-MAIN",
  fentonBlueSiding: "A-FEN-B-SIDING",
  // フェントンブリッジ〜ウィスターブルヒース間
  fwGreen1: "A-FW-G1",
  fwGreen2: "A-FW-G2",
  fwBlue1: "A-FW-B1",
  fwBlue2: "A-FW-B2",
  // ウィスターブルヒース（中間駅）
  wisterGreen: "A-WIS-G",
  wisterBlue: "A-WIS-B",
  // ウィスターブルヒース〜ベクスリーフォード間
  wbGreen1: "A-WB-G1",
  wbGreen2: "A-WB-G2",
  wbBlue1: "A-WB-B1",
  wbBlue2: "A-WB-B2",
  // ベクスリーフォード（主要駅）
  bexleyGreenMain: "A-BEX-G-MAIN",
  bexleyGreenSiding: "A-BEX-G-SIDING",
  bexleyBlueMain: "A-BEX-B-MAIN",
  bexleyBlueSiding: "A-BEX-B-SIDING",
  // A社車両基地
  depot: "A-DEPOT",
} as const satisfies Record<string, NodeId>;

/** 列車ID。 */
export const TRAIN_IDS = {
  /** 駅間ブロックで進行中の普通列車。 */
  running: "A-T1",
  /** ウィスターブルヒースで停止中（乗客回収テスト用）の普通列車。 */
  stoppedAtStation: "A-T2",
  /** ベクスリーフォードの待避線で黄色の乗客を保持して停止中の普通列車。 */
  holdingYellow: "A-T3",
  /** 車両基地の在庫編成。 */
  inDepot: "A-T4",
} as const satisfies Record<string, TrainId>;

/** ゲームID。 */
export const SAMPLE_GAME_ID = "sample-tutorial-A";

/** サンプルの開始時刻（テストで値が変わらないよう固定値）。 */
export const SAMPLE_STARTED_AT: UnixTimeMs = Date.UTC(2026, 0, 1, 0, 0, 0);

// ---------------------------------------------------------------------------
// 描画用の仮座標
// ---------------------------------------------------------------------------

/** 西から東への列（x）。 */
const COL = { fenton: 0, fw1: 1, fw2: 2, wister: 3, wb1: 4, wb2: 5, bexley: 6 } as const;

/** 番線ごとの行（y）。緑線を上、青線を下に描く。 */
const ROW = { greenSiding: 0, greenMain: 1, blueMain: 2, blueSiding: 3, facility: 4 } as const;

function pos(x: number, y: number): Point {
  return { x, y };
}

function stationRow(line: LineColor, track: StationTrack): number {
  if (line === "green") return track === "main" ? ROW.greenMain : ROW.greenSiding;
  return track === "main" ? ROW.blueMain : ROW.blueSiding;
}

function lineRow(line: LineColor): number {
  return line === "green" ? ROW.greenMain : ROW.blueMain;
}

// ---------------------------------------------------------------------------
// 盤面
// ---------------------------------------------------------------------------

function stationBlock(
  id: NodeId,
  stationId: StationId,
  line: LineColor,
  track: StationTrack,
  x: number,
): StationBlock {
  return {
    id,
    kind: "block",
    location: "station",
    company: "A",
    line,
    stationId,
    track,
    position: pos(x, stationRow(line, track)),
  };
}

function sectionBlock(
  id: NodeId,
  line: LineColor,
  west: StationId,
  east: StationId,
  index: 1 | 2,
  x: number,
): SectionBlock {
  return {
    id,
    kind: "block",
    location: "section",
    company: "A",
    line,
    between: [west, east],
    index,
    position: pos(x, lineRow(line)),
  };
}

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

function waiting(partial: Partial<PassengerCounts>): PassengerCounts {
  return { ...createEmptyPassengerCounts(), ...partial };
}

/**
 * チュートリアル盤面を生成する（呼び出しごとに新しいオブジェクト）。
 * 待機乗客はマップ全体で合計2名（ウィスターブルヒース 緑1名、ベクスリーフォード 黄1名）。
 */
export function createSampleBoard(): Board {
  const S = STATION_IDS;
  const N = NODE_IDS;

  const stations: Station[] = [
    {
      id: S.fentonbridge,
      name: "フェントンブリッジ",
      company: "A",
      structure: "major",
      capacity: 4,
      waiting: waiting({}),
      blockIds: [N.fentonGreenMain, N.fentonGreenSiding, N.fentonBlueMain, N.fentonBlueSiding],
      reversal: { fromLine: "green", toLine: "blue" },
      position: pos(COL.fenton, ROW.facility),
    },
    {
      id: S.wisterbullHeath,
      name: "ウィスターブルヒース",
      company: "A",
      structure: "intermediate",
      capacity: 2,
      waiting: waiting({ green: 1 }),
      blockIds: [N.wisterGreen, N.wisterBlue],
      reversal: null,
      position: pos(COL.wister, ROW.facility),
    },
    {
      id: S.bexleyford,
      name: "ベクスリーフォード",
      company: "A",
      structure: "major",
      capacity: 4,
      waiting: waiting({ yellow: 1 }),
      blockIds: [N.bexleyGreenMain, N.bexleyGreenSiding, N.bexleyBlueMain, N.bexleyBlueSiding],
      reversal: { fromLine: "blue", toLine: "green" },
      position: pos(COL.bexley, ROW.facility),
    },
  ];

  const depot: DepotNode = {
    id: N.depot,
    kind: "facility",
    facilityKind: "depot",
    company: "A",
    name: "A社車両基地",
    entriesThisTurn: 0,
    exitsThisTurn: 0,
    storedTrainIds: [TRAIN_IDS.inDepot],
    position: pos(COL.fw2 + 0.5, ROW.facility),
  };

  const nodes: BoardNode[] = [
    // フェントンブリッジ
    stationBlock(N.fentonGreenMain, S.fentonbridge, "green", "main", COL.fenton),
    stationBlock(N.fentonGreenSiding, S.fentonbridge, "green", "siding", COL.fenton),
    stationBlock(N.fentonBlueMain, S.fentonbridge, "blue", "main", COL.fenton),
    stationBlock(N.fentonBlueSiding, S.fentonbridge, "blue", "siding", COL.fenton),
    // フェントンブリッジ〜ウィスターブルヒース
    sectionBlock(N.fwGreen1, "green", S.fentonbridge, S.wisterbullHeath, 1, COL.fw1),
    sectionBlock(N.fwGreen2, "green", S.fentonbridge, S.wisterbullHeath, 2, COL.fw2),
    sectionBlock(N.fwBlue1, "blue", S.fentonbridge, S.wisterbullHeath, 1, COL.fw1),
    sectionBlock(N.fwBlue2, "blue", S.fentonbridge, S.wisterbullHeath, 2, COL.fw2),
    // ウィスターブルヒース
    stationBlock(N.wisterGreen, S.wisterbullHeath, "green", "main", COL.wister),
    stationBlock(N.wisterBlue, S.wisterbullHeath, "blue", "main", COL.wister),
    // ウィスターブルヒース〜ベクスリーフォード
    sectionBlock(N.wbGreen1, "green", S.wisterbullHeath, S.bexleyford, 1, COL.wb1),
    sectionBlock(N.wbGreen2, "green", S.wisterbullHeath, S.bexleyford, 2, COL.wb2),
    sectionBlock(N.wbBlue1, "blue", S.wisterbullHeath, S.bexleyford, 1, COL.wb1),
    sectionBlock(N.wbBlue2, "blue", S.wisterbullHeath, S.bexleyford, 2, COL.wb2),
    // ベクスリーフォード
    stationBlock(N.bexleyGreenMain, S.bexleyford, "green", "main", COL.bexley),
    stationBlock(N.bexleyGreenSiding, S.bexleyford, "green", "siding", COL.bexley),
    stationBlock(N.bexleyBlueMain, S.bexleyford, "blue", "main", COL.bexley),
    stationBlock(N.bexleyBlueSiding, S.bexleyford, "blue", "siding", COL.bexley),
    // 車両基地
    depot,
  ];

  const edges: BoardEdge[] = [
    // 青線（→ 西から東）
    advance(N.fentonBlueMain, N.fwBlue1, "blue"),
    advance(N.fentonBlueSiding, N.fwBlue1, "blue"),
    advance(N.fwBlue1, N.fwBlue2, "blue"),
    advance(N.fwBlue2, N.wisterBlue, "blue"),
    advance(N.wisterBlue, N.wbBlue1, "blue"),
    advance(N.wbBlue1, N.wbBlue2, "blue"),
    advance(N.wbBlue2, N.bexleyBlueMain, "blue"),
    advance(N.wbBlue2, N.bexleyBlueSiding, "blue"),
    // 緑線（← 東から西）
    advance(N.bexleyGreenMain, N.wbGreen2, "green"),
    advance(N.bexleyGreenSiding, N.wbGreen2, "green"),
    advance(N.wbGreen2, N.wbGreen1, "green"),
    advance(N.wbGreen1, N.wisterGreen, "green"),
    advance(N.wisterGreen, N.fwGreen2, "green"),
    advance(N.fwGreen2, N.fwGreen1, "green"),
    advance(N.fwGreen1, N.fentonGreenMain, "green"),
    advance(N.fwGreen1, N.fentonGreenSiding, "green"),
    // 引き返し線：フェントンブリッジ 緑→青（番線の組み合わせは TBD-05 のため全組み合わせ）
    reversal(N.fentonGreenMain, N.fentonBlueMain, S.fentonbridge, "green", "blue"),
    reversal(N.fentonGreenMain, N.fentonBlueSiding, S.fentonbridge, "green", "blue"),
    reversal(N.fentonGreenSiding, N.fentonBlueMain, S.fentonbridge, "green", "blue"),
    reversal(N.fentonGreenSiding, N.fentonBlueSiding, S.fentonbridge, "green", "blue"),
    // 引き返し線：ベクスリーフォード 青→緑
    reversal(N.bexleyBlueMain, N.bexleyGreenMain, S.bexleyford, "blue", "green"),
    reversal(N.bexleyBlueMain, N.bexleyGreenSiding, S.bexleyford, "blue", "green"),
    reversal(N.bexleyBlueSiding, N.bexleyGreenMain, S.bexleyford, "blue", "green"),
    reversal(N.bexleyBlueSiding, N.bexleyGreenSiding, S.bexleyford, "blue", "green"),
    // A社車両基地（04 3.5章：入庫元 緑=ウィスターブルヒース / 青=駅間B2、出庫先 緑=駅間G2 / 青=ウィスターブルヒース）
    entry(N.wisterGreen, N.depot, "green"),
    entry(N.fwBlue2, N.depot, "blue"),
    exit(N.depot, N.fwGreen2, "green"),
    exit(N.depot, N.wisterBlue, "blue"),
  ];

  return {
    nodes: Object.fromEntries(nodes.map((n) => [n.id, n])),
    edges: Object.fromEntries(edges.map((e) => [e.id, e])),
    stations: Object.fromEntries(stations.map((s) => [s.id, s])),
  };
}

// ---------------------------------------------------------------------------
// 列車
// ---------------------------------------------------------------------------

function localTrain(id: TrainId, placement: LocalTrain["placement"], overrides: Partial<LocalTrain> = {}): LocalTrain {
  return {
    id,
    kind: "local",
    owner: "A",
    placement,
    control: createDefaultControl(),
    yellowPassengers: 0,
    ...overrides,
  };
}

/** 初期配置の列車を生成する（4編成）。 */
export function createSampleTrains(): Train[] {
  const N = NODE_IDS;
  return [
    // 駅間ブロック（青線 B1）で進行中。次の解決で駅間B2へ進む。
    localTrain(TRAIN_IDS.running, { where: "block", blockId: N.fwBlue1 }, {
      control: { motion: "go", selectedEdgeId: null },
    }),
    // ウィスターブルヒース（緑線）で停止中。停止を続けると緑の乗客1名を回収できる。
    localTrain(TRAIN_IDS.stoppedAtStation, { where: "block", blockId: N.wisterGreen }),
    // ベクスリーフォード青線の待避線で停止中。黄色の乗客を2名保持している。
    localTrain(TRAIN_IDS.holdingYellow, { where: "block", blockId: N.bexleyBlueSiding }, {
      yellowPassengers: 2,
    }),
    // 車両基地の在庫編成（DepotNode.storedTrainIds と一致）。
    localTrain(TRAIN_IDS.inDepot, { where: "facility", facilityId: N.depot }),
  ];
}

// ---------------------------------------------------------------------------
// 山札
// ---------------------------------------------------------------------------

/** 駅1つ分のカード表（07 2.2章の行）。 */
function stationCardSpecs(
  stationId: StationId,
  normalPerDirection: number,
): DeckCardSpec[] {
  return [
    { deck: "normal", stationId, color: "green", copies: normalPerDirection },
    { deck: "normal", stationId, color: "blue", copies: normalPerDirection },
    { deck: "blue", stationId, color: "green", copies: 1 },
    { deck: "green", stationId, color: "blue", copies: 1 },
    { deck: "yellow", stationId, color: "yellow", copies: 1 },
  ];
}

/**
 * チュートリアル区間3駅分のカード表（07 2.2章のうち該当駅の行）。
 * 主要駅は白枠が各方向2枚、中間駅は各方向1枚。
 */
export const tutorialDeckComposition: DeckComposition = [
  ...stationCardSpecs(STATION_IDS.fentonbridge, 2),
  ...stationCardSpecs(STATION_IDS.wisterbullHeath, 1),
  ...stationCardSpecs(STATION_IDS.bexleyford, 2),
];

/**
 * 山札を生成する。A社はカード表から作り（シャッフル前の並び）、B社は空とする。
 * シャッフルは乱数を使うため、必要に応じて呼び出し側で行う。
 */
export function createSampleDecks(board: Board): DeckSet {
  const decks: DeckSet = { A: createEmptyCompanyDecks(), B: createEmptyCompanyDecks() };
  const cards = createCardsFromSpecs(filterSpecsByCompany(board, "A", tutorialDeckComposition), "A-CARD");
  for (const kind of ["normal", "green", "blue", "yellow"] as const) {
    decks.A[kind].drawPile = cards[kind];
  }
  return decks;
}

// ---------------------------------------------------------------------------
// ゲーム状態
// ---------------------------------------------------------------------------

/**
 * サンプルの初期ゲーム状態を生成する（呼び出しごとに新しいオブジェクト）。
 * 1ターン目・Ready待ち・減点0・要請未使用。ソロプレイ（B社は簡易Bot）とする。
 */
export function createInitialSampleBoardState(now: UnixTimeMs = SAMPLE_STARTED_AT): GameState {
  const board = createSampleBoard();
  const trains = createSampleTrains();
  return {
    gameId: SAMPLE_GAME_ID,
    status: "playing",
    mode: "solo",
    difficulty: "easy",
    participants: {
      A: { company: "A", kind: "human", account: "guest", userId: null, displayName: "プレイヤー" },
      B: { company: "B", kind: "bot", account: null, userId: null, displayName: "簡易Bot" },
    },
    turnState: {
      turn: 1,
      totalTurns: TOTAL_TURNS,
      timer: { phase: "ready", startedAt: now, endsAt: null, durationSec: null },
      readyByCompany: { A: false, B: false },
      submittedByCompany: { A: false, B: false },
    },
    board,
    trains: Object.fromEntries(trains.map((t) => [t.id, t])),
    decks: createSampleDecks(board),
    requests: { A: createEmptyRequestState(), B: createEmptyRequestState() },
    score: createEmptyScoreState(),
    countdowns: [
      { kind: "freight", nextTurn: null },
      { kind: "royal", nextTurn: null },
    ],
    turnLogs: [],
    startedAt: now,
    endedAt: null,
  };
}

/** 操作フェーズへ入るときに使う制限時間（秒）。サンプルでは既定値を使う。 */
export const SAMPLE_OPERATION_TIME_LIMIT_SEC = OPERATION_TIME_LIMIT_SEC;

/** サンプルの初期状態。テストやリセットで書き換える場合は cloneSampleBoardState を使う。 */
export const sampleBoardState: GameState = createInitialSampleBoardState();

/** 状態をディープコピーする（初期状態を壊さずに試すため）。 */
export function cloneSampleBoardState(state: GameState = sampleBoardState): GameState {
  return structuredClone(state);
}
