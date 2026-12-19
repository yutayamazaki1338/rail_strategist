/**
 * 練習盤面（rail-strategist-practice-boards-v1）を検証し、ゲーム本体の GameState に変換する（docs/20 4章）。
 * ステージ1・2で使う範囲（中間駅・駅間と駅の本線ブロック・同一路線の接続・普通列車・普通列車の出現イベント）に対応し、
 * 盤面ID・マスID・列車ID・進路ID・東西方向・選択中の進路は書き出された値を保つ。
 * 山札は空。初期待機客は色ごとの人数にし、出現イベントは盤面ごとに別に持つ（docs/24 3章）。変換した状態は既存の盤面表示・列車操作・ローカルのターン解決で扱える。
 */

import type { AdvanceEdge, Board, LineColor, SectionBlock, Station, StationBlock } from "../../shared/types/board";
import { LINE_DIRECTIONS } from "../../shared/types/board";
import { computeSpawnCountdowns } from "../../shared/engine/specialTrains";
import type { GameState } from "../../shared/types/game";
import { createEmptyRequestState, createEmptyScoreState } from "../../shared/types/game";
import { createEmptyCompanyDecks, createEmptyPassengerCounts, PASSENGER_COLORS } from "../../shared/types/passenger";
import type { LocalTrain } from "../../shared/types/train";
import type { StoryError } from "./storyScript";

export const PRACTICE_BOARDS_FORMAT = "rail-strategist-practice-boards-v1";

/** 練習では終了判定に達しないターン数。 */
const PRACTICE_TOTAL_TURNS = 999;

/** 指定ターン数の解決後に普通列車を出現させるイベント。 */
export interface PracticeSpawnEvent {
  id: string;
  /** 解決を完了したターン数。 */
  afterTurns: number;
  /** 出現する列車。使うときは structuredClone して渡す。 */
  train: LocalTrain;
}

export interface PracticeBoards {
  /** 盤面ID → 初期配置の状態。使うときは structuredClone して渡す。 */
  boards: Record<string, GameState>;
  /** 盤面ID → 出現イベント。 */
  events: Record<string, PracticeSpawnEvent[]>;
  errors: StoryError[];
}

type Obj = Record<string, unknown>;

function fail(reason: string): never {
  throw new Error(reason);
}

function obj(value: unknown, what: string): Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Obj)
    : fail(`${what} がオブジェクトではありません`);
}

function str(value: unknown, what: string): string {
  return typeof value === "string" && value !== "" ? value : fail(`${what} が文字列ではありません`);
}

function num(value: unknown, what: string): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fail(`${what} が数値ではありません`);
}

function list(value: unknown, what: string): unknown[] {
  return Array.isArray(value) ? value : fail(`${what} が配列ではありません`);
}

/** オブジェクトの項目を [ID, 中身] で返す。中身の id はキーと一致していること。 */
function entries(value: unknown, what: string): [string, Obj][] {
  return Object.entries(obj(value, what)).map(([id, item]) => {
    const o = obj(item, `${what}.${id}`);
    if (o.id !== id) fail(`${what}.${id} の id がキーと一致しません`);
    return [id, o];
  });
}

interface RawBlock {
  id: string;
  label: string;
  col: number;
  row: number;
  line: LineColor;
  stationId: string | null;
}

function readBlock(id: string, raw: Obj): RawBlock {
  const what = `マス ${id}`;
  const line = raw.line === "green" || raw.line === "blue" ? raw.line : fail(`${what} の line が不正です`);
  if (raw.direction !== LINE_DIRECTIONS[line]) fail(`${what} の direction が路線の進行方向と一致しません`);
  if (raw.capacity !== 1) fail(`${what} の capacity は 1 だけに対応しています`);
  if (raw.kind !== "interstation" && raw.kind !== "station_main") fail(`${what} の kind に対応していません：${String(raw.kind)}`);
  return {
    id,
    label: str(raw.label, `${what} の label`),
    col: num(raw.col, `${what} の col`),
    row: num(raw.row, `${what} の row`),
    line,
    stationId: raw.kind === "station_main" ? str(raw.stationId, `${what} の stationId`) : null,
  };
}

/** 初期列車と出現する列車に共通の、位置と指示を読む。 */
function readTrain(trainId: string, raw: Obj, blockId: string, board: Board): LocalTrain {
  const what = `列車 ${trainId}`;
  if (!board.nodes[blockId]) fail(`${what} のマスがありません：${blockId}`);
  if (typeof raw.isRunning !== "boolean") fail(`${what} の isRunning が真偽値ではありません`);
  const selected = raw.selectedEdgeId ?? null;
  const selectedEdgeId = selected === null ? null : str(selected, `${what} の selectedEdgeId`);
  if (selectedEdgeId !== null && board.edges[selectedEdgeId]?.from !== blockId) {
    fail(`${what} の進路が現在のマスから出ていません：${selectedEdgeId}`);
  }
  return {
    id: trainId,
    kind: "local",
    owner: "A",
    placement: { where: "block", blockId },
    control: { motion: raw.isRunning ? "go" : "stop", selectedEdgeId },
    yellowPassengers: 0,
  };
}

/** turnEvents を読む。対応するのは A社の普通列車を出現させる spawn_train だけ。 */
function readEvents(raw: unknown, board: Board, initialTrainIds: string[]): PracticeSpawnEvent[] {
  const eventIds = new Set<string>();
  const trainIds = new Set(initialTrainIds);
  return list(raw, "turnEvents").map((item) => {
    const e = obj(item, "turnEvents の項目");
    const id = str(e.id, "イベントの id");
    const what = `イベント ${id}`;
    if (eventIds.has(id)) fail(`イベントIDが重複しています：${id}`);
    eventIds.add(id);
    if (e.type !== "spawn_train") fail(`${what} の type に対応していません：${String(e.type)}`);
    const afterTurns = num(e.afterTurns, `${what} の afterTurns`);
    if (!Number.isInteger(afterTurns) || afterTurns < 1) fail(`${what} の afterTurns は正の整数にしてください`);
    const trainId = str(e.trainId, `${what} の trainId`);
    if (trainIds.has(trainId)) fail(`列車IDが重複しています：${trainId}`);
    trainIds.add(trainId);
    if (e.kind !== "local" || e.owner !== "A") fail(`${what} は A社の普通列車だけに対応しています`);
    const blockId = str(e.blockId, `${what} の blockId`);
    const node = board.nodes[blockId];
    if (!node || node.kind !== "block") fail(`${what} のマスがありません：${blockId}`);
    if (e.direction !== LINE_DIRECTIONS[node.line]) fail(`${what} の direction が路線の進行方向と一致しません`);
    return { id, afterTurns, train: readTrain(trainId, e, blockId, board) };
  });
}

function createPracticeGameState(id: string, raw: Obj): { state: GameState; events: PracticeSpawnEvent[] } {
  const network = obj(raw.network, "network");
  const initial = obj(raw.initialState, "initialState");
  if (list(raw.depots, "depots").length > 0) fail("車両基地のある練習盤面には対応していません");

  const blocks = entries(network.blocks, "network.blocks").map(([blockId, b]) => readBlock(blockId, b));
  const board: Board = { nodes: {}, edges: {}, stations: {} };

  for (const [stationId, s] of entries(initial.stations, "initialState.stations")) {
    if (s.kind !== "intermediate") fail(`駅 ${stationId} の kind は intermediate だけに対応しています`);
    const waiting = createEmptyPassengerCounts();
    for (const value of list(s.waitingPassengers, `駅 ${stationId} の waitingPassengers`)) {
      const color = PASSENGER_COLORS.find((c) => c === value) ?? fail(`駅 ${stationId} の乗客の色が不正です：${String(value)}`);
      waiting[color] += 1;
    }
    const station: Station = {
      id: stationId,
      name: str(s.name, `駅 ${stationId} の name`),
      company: "A",
      structure: "intermediate",
      capacity: num(s.capacity, `駅 ${stationId} の capacity`),
      waiting,
      blockIds: blocks.filter((b) => b.stationId === stationId).map((b) => b.id),
      reversal: null,
    };
    board.stations[stationId] = station;
  }

  const stationBlocks = blocks.filter((b) => b.stationId !== null);
  for (const b of blocks) {
    const common = { id: b.id, kind: "block" as const, company: "A" as const, line: b.line, label: b.label, position: { x: b.col, y: b.row } };
    if (b.stationId !== null) {
      if (!board.stations[b.stationId]) fail(`マス ${b.id} の駅がありません：${b.stationId}`);
      const node: StationBlock = { ...common, location: "station", stationId: b.stationId, track: "main" };
      board.nodes[b.id] = node;
      continue;
    }
    // 駅間ブロック：同じ路線の駅のうち、西側・東側で最も近い駅と、その区間内の西からの順番を求める
    const stops = stationBlocks.filter((s) => s.line === b.line).sort((x, y) => x.col - y.col);
    const west = [...stops].reverse().find((s) => s.col < b.col);
    const east = stops.find((s) => s.col > b.col);
    const nearest = west ?? east ?? fail(`マス ${b.id} の路線に駅がありません`);
    const before = blocks.filter(
      (o) => o.line === b.line && o.stationId === null && o.col < b.col && (!west || o.col > west.col),
    ).length;
    const node: SectionBlock = {
      ...common,
      location: "section",
      between: [(west ?? nearest).stationId!, (east ?? nearest).stationId!],
      index: before === 0 ? 1 : 2,
    };
    board.nodes[b.id] = node;
  }

  for (const [edgeId, e] of entries(network.edges, "network.edges")) {
    if (e.kind !== "main") fail(`接続 ${edgeId} の kind は main だけに対応しています`);
    const from = str(e.fromBlockId, `接続 ${edgeId} の fromBlockId`);
    const to = str(e.toBlockId, `接続 ${edgeId} の toBlockId`);
    const origin = board.nodes[from];
    const target = board.nodes[to];
    if (!origin || !target || origin.kind !== "block" || target.kind !== "block") {
      fail(`接続 ${edgeId} の参照先のマスがありません：${from} → ${to}`);
    }
    if (origin.line !== target.line) fail(`接続 ${edgeId} が別の路線を結んでいます`);
    const edge: AdvanceEdge = { id: edgeId, kind: "advance", from, to, line: origin.line };
    board.edges[edgeId] = edge;
  }

  const trains: Record<string, LocalTrain> = {};
  const occupied = new Set<string>();
  for (const [trainId, t] of entries(initial.trains, "initialState.trains")) {
    const blockId = str(t.currentBlockId, `列車 ${trainId} の currentBlockId`);
    const train = readTrain(trainId, t, blockId, board);
    if (occupied.has(blockId)) fail(`マス ${blockId} に複数の列車があります`);
    occupied.add(blockId);
    if (list(t.passengers, `列車 ${trainId} の passengers`).length > 0) fail("列車の初期乗客には対応していません");
    trains[trainId] = train;
  }
  for (const trainId of list(initial.trainOrder, "initialState.trainOrder")) {
    if (!trains[String(trainId)]) fail(`trainOrder の列車がありません：${String(trainId)}`);
  }

  const events = readEvents(raw.turnEvents, board, Object.keys(trains));
  const state: GameState = {
    gameId: id,
    status: "playing",
    mode: "solo",
    difficulty: "easy",
    participants: {
      A: { company: "A", kind: "human", account: "guest", userId: null, displayName: "プレイヤー" },
      B: { company: "B", kind: "bot", account: null, userId: null, displayName: "簡易Bot" },
    },
    turnState: {
      turn: 1,
      totalTurns: PRACTICE_TOTAL_TURNS,
      timer: { phase: "operation", startedAt: 0, endsAt: null, durationSec: null },
      readyByCompany: { A: false, B: false },
      submittedByCompany: { A: false, B: false },
    },
    board,
    trains,
    decks: { A: createEmptyCompanyDecks(), B: createEmptyCompanyDecks() },
    rngState: 0,
    requests: { A: createEmptyRequestState(), B: createEmptyRequestState() },
    score: createEmptyScoreState(),
    countdowns: computeSpawnCountdowns({ freight: [], royal: [] }, 1),
    turnLogs: [],
    startedAt: 0,
    endedAt: null,
  };
  return { state, events };
}

export function parsePracticeBoards(source: string, file: string): PracticeBoards {
  const result: PracticeBoards = { boards: {}, events: {}, errors: [] };
  const report = (e: unknown, prefix: string) =>
    result.errors.push({ file, line: 0, reason: `${prefix}${e instanceof Error ? e.message : String(e)}` });

  let raw: [string, Obj][];
  try {
    const root = obj(JSON.parse(source.replace(/^\uFEFF/, "")), "ファイル全体");
    if (root.format !== PRACTICE_BOARDS_FORMAT) fail(`対応していない形式です：${String(root.format)}`);
    raw = entries(root.boards, "boards");
  } catch (e) {
    report(e, "");
    return result;
  }
  for (const [id, board] of raw) {
    try {
      const { state, events } = createPracticeGameState(id, board);
      result.boards[id] = state;
      result.events[id] = events;
    } catch (e) {
      report(e, `盤面 ${id}：`);
    }
  }
  return result;
}
