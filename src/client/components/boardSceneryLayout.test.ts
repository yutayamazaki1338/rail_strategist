import { describe, expect, it } from "vitest";
import boardsSource from "../../../docs/assets/story/stage-01/ステージ1_99.boards.json?raw";
import { buildClientBoard } from "../../server/engine/clientGameView";
import { createFullBoard } from "../../shared/board/fullBoard";
import { createSampleBoard } from "../../shared/fixtures/sampleBoardState";
import type { Board } from "../../shared/types/board";
import { parsePracticeBoards } from "../story/practiceBoard";
import type { BoardLayout, Rect } from "./boardLayout";
import { LAYOUT, computeBoardLayout } from "./boardLayout";
import type { SceneryPart } from "./boardSceneryLayout";
import { computeSceneryLayout } from "./boardSceneryLayout";
import { MAX_SCENERY_COUNT, SCENERY_DEFINITION, type SceneryContext } from "./boardSceneryProfiles";

const PRACTICE: SceneryContext = { stageId: "stage-01", boardId: "practice-mxsih5gk" };
const full = createFullBoard();
const story = parsePracticeBoards(boardsSource, "boards.json").boards["practice-mxsih5gk"]!.board;

const boards: [string, Board, SceneryContext | undefined][] = [
  ["全盤面", full, undefined],
  ["A社公開", buildClientBoard(full, "A"), undefined],
  ["B社公開", buildClientBoard(full, "B"), undefined],
  ["サンプル", createSampleBoard(), undefined],
  ["ストーリー", story, PRACTICE],
  ["別名のない練習盤面", story, undefined],
];

const inside = (a: Rect, b: Rect) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;

/** 駅に割り当てた横の範囲（隣の駅との中点から）。 */
function stationRange(layout: BoardLayout, id: string): [number, number] {
  const sorted = Object.values(layout.stations).sort((a, b) => a.cx - b.cx);
  const i = sorted.findIndex((s) => s.id === id);
  return [
    i > 0 ? (sorted[i - 1]!.cx + sorted[i]!.cx) / 2 : 0,
    i < sorted.length - 1 ? (sorted[i]!.cx + sorted[i + 1]!.cx) / 2 : layout.width,
  ];
}

const kindsOf = (parts: SceneryPart[], stationId: string) =>
  new Set(parts.filter((p) => p.stationId === stationId).map((p) => p.kind));

describe.each(boards)("景観の配置：%s", (_name, board, context) => {
  const layout = computeBoardLayout(board);
  const parts = computeSceneryLayout(board, layout, context);

  it("全部品が装飾帯の中の、自分の駅の範囲に収まる", () => {
    expect(parts.length).toBeGreaterThan(0);
    for (const part of parts) {
      for (const n of [part.x, part.y, part.w, part.h]) expect(Number.isFinite(n), part.id).toBe(true);
      expect(part.w, part.id).toBeGreaterThan(0);
      expect(part.h, part.id).toBeGreaterThan(0);
      const { top, bottom } = layout.scenery;
      expect(inside(part, top) || inside(part, bottom), part.id).toBe(true);
      const [left, right] = stationRange(layout, part.stationId);
      expect(part.x, part.id).toBeGreaterThanOrEqual(left);
      expect(part.x + part.w, part.id).toBeLessThanOrEqual(right);
    }
  });

  it("表示中の駅だけに、上限以下の数を、重複しないIDで置く", () => {
    expect(new Set(parts.map((p) => p.id)).size).toBe(parts.length);
    for (const part of parts) expect(Object.keys(board.stations)).toContain(part.stationId);
    for (const id of Object.keys(board.stations)) {
      const own = parts.filter((p) => p.stationId === id);
      for (const kind of kindsOf(parts, id)) {
        const count = own.filter((p) => p.kind === kind && !p.id.includes(":mark")).length;
        expect(count, `${id} ${kind}`).toBeLessThanOrEqual(MAX_SCENERY_COUNT);
      }
    }
  });

  it("同じ入力・挿入順の違う盤面・乗客の増減で結果が変わらない", () => {
    expect(computeSceneryLayout(board, layout, context)).toEqual(parts);
    const reversed = <T>(record: Record<string, T>) => Object.fromEntries(Object.entries(record).reverse());
    const other: Board = { nodes: reversed(board.nodes), edges: reversed(board.edges), stations: reversed(board.stations) };
    for (const station of Object.values(other.stations)) {
      other.stations[station.id] = { ...station, waiting: { green: 1, blue: 1, yellow: 1 } };
    }
    expect(computeSceneryLayout(other, computeBoardLayout(other), context)).toEqual(parts);
  });
});

describe("駅別の代表要素", () => {
  it("全盤面の10駅すべてに、定義した目印と部品が現れる", () => {
    for (const board of [full, buildClientBoard(full, "A"), buildClientBoard(full, "B")]) {
      const parts = computeSceneryLayout(board, computeBoardLayout(board));
      for (const id of Object.keys(board.stations)) {
        const profile = SCENERY_DEFINITION.definition.stations[id]!;
        const expected = [...profile.landmarks.map((l) => l.type), ...Object.keys(profile.counts)];
        const kinds = kindsOf(parts, id);
        for (const kind of expected) expect(kinds, `${id} ${kind}`).toContain(kind);
      }
    }
  });

  it("練習盤面の中央駅は、文脈があるときだけアッシュベリー・コモンの景観になる", () => {
    const layout = computeBoardLayout(story);
    expect(kindsOf(computeSceneryLayout(story, layout, PRACTICE), "central-station")).toContain("meadow");
    const generic = computeSceneryLayout(story, layout);
    expect(kindsOf(generic, "central-station")).toEqual(new Set(["tree"]));
  });
});

describe("駅がない・狭い盤面", () => {
  it("駅がなければ何も置かない", () => {
    const board: Board = { ...story, stations: {} };
    expect(computeSceneryLayout(board, computeBoardLayout(board))).toEqual([]);
  });

  it("駅が同じ位置に重なる、または帯が狭くても、不正な値を出さない", () => {
    const layout = computeBoardLayout(full);
    const stations = Object.fromEntries(Object.values(layout.stations).map((s) => [s.id, { ...s, cx: LAYOUT.padX }]));
    const crowded = computeSceneryLayout(full, { ...layout, stations });
    const narrow = computeSceneryLayout(full, {
      ...layout,
      width: 40,
      scenery: { top: { x: 0, y: 0, w: 40, h: 10 }, bottom: { x: 0, y: 100, w: 40, h: 10 } },
    });
    for (const part of [...crowded, ...narrow]) {
      expect([part.x, part.y, part.w, part.h].every(Number.isFinite), part.id).toBe(true);
      expect(part.w).toBeGreaterThan(0);
      expect(part.h).toBeGreaterThan(0);
    }
  });
});
