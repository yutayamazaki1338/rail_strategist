/**
 * 盤面の SVG 描画の回帰検証（docs/21 5章）。
 * 静的な HTML に描いて、意味のある属性・クラス・ラベル・個数を確認する。クリックや実際の重なりは実ブラウザで確認する。
 */

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import boardsSource from "../../../docs/assets/story/stage-01/ステージ1_99.boards.json?raw";
import { getIntendedEdge } from "../../shared/engine/resolveSampleTurn";
import { isBlock, isFacility } from "../../shared/types/board";
import type { BlockNode, FacilityNode } from "../../shared/types/board";
import type { Train } from "../../shared/types/train";
import { createFullBoardPreviewState } from "../mocks/fullBoardPreviewState";
import { parsePracticeBoards } from "../story/practiceBoard";
import { computeBoardLayout } from "./boardLayout";
import { BlockShape, FacilityShape } from "./BoardNodes";
import { BoardRails } from "./BoardRails";
import { RouteArrows } from "./BoardRouteArrows";
import { BoardScenery } from "./BoardScenery";
import { BoardStations } from "./BoardStations";
import { BoardCanvas, FxMarker } from "./BoardCanvas";
import { TopBar } from "./BoardTopBar";
import { fromGameState } from "./boardView";
import { TrainToken } from "./BoardTrains";
import type { ResolutionFx } from "./resolutionFx";

const state = createFullBoardPreviewState();
const { board } = state;
const layout = computeBoardLayout(board);
const story = parsePracticeBoards(boardsSource, "boards.json").boards["practice-mxsih5gk"]!.board;
const noop = () => {};

const svg = (node: ReactNode) => renderToStaticMarkup(<svg>{node}</svg>);
const count = (html: string, pattern: RegExp) => html.match(pattern)?.length ?? 0;
/** class 属性にその名前（完全一致）を持つ要素の数。 */
const withClass = (html: string, name: string) =>
  [...html.matchAll(/class="([^"]*)"/g)].filter((m) => m[1]!.split(" ").includes(name)).length;

const block = (id: string) => board.nodes[id] as BlockNode;
const blockHtml = (id: string, occupied: boolean, hidden?: boolean) =>
  svg(<BlockShape block={block(id)} node={layout.nodes[id]!} occupied={occupied} hidden={hidden} />);

describe("景観レイヤー", () => {
  it("最背面の装飾は読み上げ・入力の対象にしない", () => {
    const html = svg(<BoardScenery board={board} layout={layout} />);
    expect(html).toContain('class="bc-layer-scenery" aria-hidden="true" pointer-events="none"');
    for (const kind of ["water", "pier", "stoneBridge", "crossroad", "commercial"]) {
      expect(withClass(html, `bc-scn--${kind}`), kind).toBeGreaterThan(0);
    }
  });

  it("練習盤面は文脈があれば田園の景観、なければ汎用の景観にする", () => {
    const storyLayout = computeBoardLayout(story);
    const context = { stageId: "stage-01", boardId: "practice-mxsih5gk" };
    const known = svg(<BoardScenery board={story} layout={storyLayout} context={context} />);
    const generic = svg(<BoardScenery board={story} layout={storyLayout} />);
    expect(withClass(known, "bc-scn--meadow")).toBeGreaterThan(0);
    expect(withClass(generic, "bc-scn--meadow")).toBe(0);
    expect(withClass(generic, "bc-scn--tree")).toBeGreaterThan(0);
  });
});

describe("線路", () => {
  const html = svg(<BoardRails board={board} layout={layout} />);
  const blocks = Object.values(board.nodes).filter(isBlock).length;
  const tracks = Object.keys(board.edges).length + blocks;

  it("全エッジと全ブロックに、各層の線を描く", () => {
    for (const layer of ["bed", "sleeper", "steel", "gauge", "tie", "line"]) {
      expect(withClass(html, `bc-rail__${layer}`), layer).toBe(tracks);
    }
    expect(withClass(html, "bc-rail__label")).toBe(4);
  });

  it("接続の種類と、ブロックだけの線路を区別する", () => {
    for (const name of ["green", "blue", "reversal", "depot", "cargo", "garage", "border"]) {
      expect(withClass(html, `bc-rail--${name}`), name).toBeGreaterThan(0);
    }
    expect(withClass(html, "bc-rail--stub")).toBe(blocks * 6);
  });

  it("接続のない単独ブロックにも、そのブロックの幅の線路を描く", () => {
    const id = "A-FEN-G-MAIN";
    const single = { nodes: { [id]: board.nodes[id]! }, edges: {}, stations: {} };
    const one = computeBoardLayout(single);
    const n = one.nodes[id]!;
    const result = svg(<BoardRails board={single} layout={one} />);
    expect(result).toContain(`d="M ${n.cx - n.w / 2} ${n.cy} L ${n.cx + n.w / 2} ${n.cy}"`);
    expect(withClass(result, "bc-rail__steel")).toBe(1);
  });
});

describe("ブロック", () => {
  it("区間・番線のラベルは、列車がいても表示する", () => {
    for (const occupied of [false, true]) {
      expect(blockHtml("A-FEN-G-MAIN", occupied)).toContain(">緑・本線</text>");
      expect(blockHtml("A-FW-B1", occupied)).toContain(">B1</text>");
    }
    expect(withClass(blockHtml("A-FW-B1", true), "is-occupied")).toBe(1);
    expect(withClass(blockHtml("A-FW-B1", false), "is-occupied")).toBe(0);
  });

  it("相手管轄の境界は、占有の有無で外観が変わらない", () => {
    expect(blockHtml("X-BORDER-B", true, true)).toBe(blockHtml("X-BORDER-B", false, true));
    expect(blockHtml("X-BORDER-B", false, true)).toContain(">相手管轄</text>");
    expect(blockHtml("X-BORDER-G", false, false)).toContain(">自社境界</text>");
    expect(blockHtml("X-BORDER-G", false)).toContain(">境界</text>");
  });
});

describe("駅", () => {
  const fx = (step: ResolutionFx["step"]): ResolutionFx => ({
    step,
    collected: new Set(["A-ST-ASH"]),
    blockedTrains: new Set(),
    blockedFacilities: new Set(),
    overflow: new Set(["A-ST-FLINT"]),
    beforeSpawn: { "A-ST-FLINT": { green: 0, blue: 0, yellow: 0 } },
  });
  const render = (effect: ResolutionFx | null) => svg(<BoardStations board={board} layout={layout} fx={effect} />);

  it("駅名・駅舎・番線ごとのホーム・定員と乗客を描く", () => {
    const html = render(null);
    for (const station of Object.values(board.stations)) expect(html).toContain(`>${station.name}</text>`);
    expect(withClass(html, "bc-scn--station-house")).toBe(10);
    const tracks = Object.values(board.stations).reduce((n, s) => n + s.blockIds.length, 0);
    expect(withClass(html, "bc-station__platform")).toBe(tracks);
    const slots = Object.values(board.stations).reduce((n, s) => n + s.capacity, 0);
    expect(withClass(html, "bc-slot")).toBe(slots);
    expect(html).toContain("最大待機4人");
  });

  it("回収・超過・新しい乗客の演出クラスを保つ", () => {
    expect(withClass(render(fx("collect")), "is-collected")).toBe(1);
    const spawned = render(fx("spawn"));
    expect(withClass(spawned, "is-overflow")).toBe(1);
    expect(withClass(spawned, "is-new")).toBeGreaterThan(0);
  });
});

describe("特殊拠点", () => {
  const render = (facility: FacilityNode, disabled = false) =>
    svg(
      <FacilityShape
        board={board}
        facility={facility}
        node={layout.nodes[facility.id]!}
        blocked={false}
        disabled={disabled}
        onCycleExit={noop}
      />,
    );
  const facility = (id: string) => board.nodes[id] as FacilityNode;

  it("施設の種類ごとの建物・名前・格納数を描く", () => {
    for (const [id, art, label] of [
      ["A-DEPOT", "depot", "格納 1 編成"],
      ["A-CARGO", "port", "貨物待機 1"],
      ["B-CARGO", "mountain", "貨物待機 0"],
      ["A-GARAGE", "garage", "3 / 3 編成"],
    ] as const) {
      const html = render(facility(id));
      expect(withClass(html, `bc-scn--facility-${art}`), id).toBe(1);
      expect(html).toContain(label);
    }
  });

  it("出庫ボタンの予約・無効の状態を保ち、積み込み基地にはボタンを出さない", () => {
    const depot = facility("A-DEPOT") as Extract<FacilityNode, { facilityKind: "depot" }>;
    const exit = Object.values(board.edges).find((e) => e.kind === "exit" && e.from === depot.id && e.line === "green")!;
    const reserved = render({ ...depot, exitReservation: { green: exit.id, blue: null } });
    expect(withClass(reserved, "is-reserved")).toBe(1);
    expect(count(reserved, /role="button"/g)).toBe(2);
    expect(count(reserved, /aria-label="[^"]*出庫予約を切り替える"/g)).toBe(2);
    expect(withClass(render(depot, true), "is-disabled")).toBe(2);
    expect(render(facility("A-CARGO"))).not.toContain('role="button"');
    expect(Object.values(board.nodes).filter(isFacility)).toHaveLength(6);
  });
});

describe("列車", () => {
  const render = (train: Train, disabled = false) =>
    svg(
      <TrainToken
        board={board}
        train={train}
        x={100}
        y={100}
        blocked={false}
        disabled={disabled}
        onCycle={noop}
        onHover={noop}
      />,
    );

  it("普通・貨物・王宮の種類と所有会社、IDを区別する", () => {
    for (const [id, kind, owner] of [
      ["A-T1", "local", "A"],
      ["B-T1", "local", "B"],
      ["F1", "freight", "A"],
      ["R1", "royal", "special"],
    ] as const) {
      const html = render(state.trains[id]!);
      expect(withClass(html, `bc-train--${kind}`), id).toBe(1);
      expect(withClass(html, `bc-train--owner-${owner}`), id).toBe(1);
      expect(html).toContain(`${id}</text>`);
      expect(withClass(html, "bc-train__chimney")).toBe(1);
    }
    expect(withClass(render(state.trains["F1"]!), "bc-train__cargo")).toBe(1);
  });

  it("方向の反転は絵だけに掛け、停止・進行・黄色の乗客を示す", () => {
    const west = render(state.trains["A-T1"]!);
    const east = render(state.trains["A-T2"]!);
    expect(count(west, /scale\(-1, 1\)/g)).toBe(1);
    expect(count(east, /scale\(-1, 1\)/g)).toBe(0);
    expect(withClass(west, "bc-order--go")).toBe(1);
    expect(withClass(render(state.trains["A-T3"]!), "bc-order--stop")).toBe(1);
    expect(render(state.trains["A-T4"]!)).toContain('class="bc-train__yellow"');
  });

  it("操作できる列車だけをクリック可能にする", () => {
    expect(withClass(render(state.trains["A-T1"]!), "is-clickable")).toBe(1);
    expect(withClass(render(state.trains["A-T1"]!, true), "is-clickable")).toBe(0);
    expect(withClass(render(state.trains["R1"]!), "is-clickable")).toBe(0);
  });
});

describe("進行先の矢印", () => {
  const train = state.trains["A-T2"]!;
  const depot = board.nodes["A-DEPOT"] as Extract<FacilityNode, { facilityKind: "depot" }>;
  const exit = Object.values(board.edges).find((e) => e.kind === "exit" && e.from === depot.id)!;
  const view = {
    board: { ...board, nodes: { ...board.nodes, [depot.id]: { ...depot, exitReservation: { green: null, blue: null, [exit.kind === "exit" ? exit.line : "green"]: exit.id } } } },
    trains: { [train.id]: train },
  };
  const current = getIntendedEdge(board, train)!;
  const ghost = Object.values(board.edges).find((e) => e.id !== current.id && e.kind === "advance")!;

  it("現在・候補・警告・出庫予約を、縁取りつきで描く", () => {
    const html = svg(<RouteArrows state={view} layout={layout} warnEdges={new Set([current.id])} ghostEdges={[ghost.id]} />);
    expect(withClass(html, "bc-arrow")).toBe(3);
    expect(withClass(html, "bc-arrow-halo")).toBe(3);
    expect(count(html, /class="bc-arrow is-warn"/g)).toBe(1);
    expect(count(html, /class="bc-arrow is-ghost"/g)).toBe(1);
    expect(count(html, /class="bc-arrow is-exit"/g)).toBe(1);
    expect(html.lastIndexOf("bc-arrow-halo")).toBeLessThan(html.indexOf('class="bc-arrow '));
  });
});

describe("発生予定のヘッダー", () => {
  const view = fromGameState(state, "A");
  const render = (forecast: Parameters<typeof TopBar>[0]["forecast"]) =>
    renderToStaticMarkup(<TopBar view={view} company="A" phase="operation" modeLabel="ソロプレイ" forecast={forecast} />);

  it("通常・緑・青・黄の予定を表示し、山札の残数は表示しない", () => {
    const html = render({ normal: 2, green: 0, blue: 1, yellow: null });
    expect(withClass(html, "bc-forecast__item")).toBe(4);
    expect([...html.matchAll(/class="bc-forecast__count">([^<]*)</g)].map((m) => m[1])).toEqual(["2", "0", "1", "—"]);
    expect(html).not.toContain("山札の残");
    expect(html).not.toContain("bc-deck");
  });

  const counts = (html: string) => [...html.matchAll(/class="bc-forecast__count">([^<]*)</g)].map((m) => m[1]);
  const labels = (html: string) => [...html.matchAll(/class="bc-forecast__label">([^<]*)</g)].map((m) => m[1]);

  it("予定を渡さず、空欄の指定もなければ欄を出さない", () => {
    expect(withClass(render(null), "bc-forecast__item")).toBe(0);
  });

  it("空欄の指定では同じ4項目を出し、人数もゲームの山札の説明も出さない", () => {
    const html = renderToStaticMarkup(
      <TopBar view={view} company="A" phase="operation" modeLabel="ストーリー" forecast={{ normal: 2, green: 1, blue: 1, yellow: 1 }} blankForecast />,
    );
    expect(labels(html)).toEqual(labels(render({ normal: 2, green: 0, blue: 0, yellow: null })));
    expect(labels(html)).toHaveLength(4);
    expect(counts(html)).toEqual(["", "", "", ""]);
    expect(html).toContain("シナリオの設定に従います");
    expect(html).not.toContain("通常の山札");
  });

  it("ストーリーの盤面の入口は空欄の4枠を、通常の盤面は人数を表示する", () => {
    const practice = parsePracticeBoards(boardsSource, "boards.json").boards["practice-mxsih5gk"]!;
    expect(counts(renderToStaticMarkup(<BoardCanvas initialState={practice} story={{}} />))).toEqual(["", "", "", ""]);
    expect(counts(renderToStaticMarkup(<BoardCanvas initialState={practice} />))).toEqual(["2", "0", "0", "—"]);
  });
});

describe("個別の解決演出", () => {
  const station = Object.values(board.stations).find((s) => s.company === "A")!;
  const waiting = { green: 1, blue: 1, yellow: 0 };
  const stations = (fx: Partial<ResolutionFx>) =>
    svg(
      <BoardStations
        board={board}
        layout={layout}
        fx={{
          step: "spawn",
          collected: new Set(),
          blockedTrains: new Set(),
          blockedFacilities: new Set(),
          overflow: new Set([station.id]),
          beforeSpawn: {},
          waiting: { [station.id]: waiting },
          ...fx,
        }}
      />,
    );
  const focus = { key: "k", x: layout.stations[station.id]!.cx, y: 0, stationId: station.id, label: "x" };

  it("今発生した1人だけを新しい客にし、定員超過の強調は該当の1件を見せる間だけ", () => {
    const spawned = stations({ focus: { ...focus, kind: "spawn", color: "blue" } });
    expect(withClass(spawned, "is-new")).toBe(1);
    expect(withClass(spawned, "is-overflow")).toBe(0);
    const overflowed = stations({ focus: { ...focus, kind: "penalty" } });
    expect(withClass(overflowed, "is-new")).toBe(0);
    expect(withClass(overflowed, "is-overflow")).toBe(1);
  });

  it("対象を囲み、理由と点数を表示する", () => {
    const html = svg(<FxMarker focus={{ ...focus, kind: "penalty", y: 200, label: "閉塞 減点1" }} boardWidth={layout.width} />);
    expect(withClass(html, "bc-fx__ring")).toBe(1);
    expect(html).toContain("👎 閉塞 減点1");
  });
});
