import { describe, expect, it } from "vitest";
import { buildClientBoard } from "../../server/engine/clientGameView";
import boardsSource from "../../../docs/assets/story/stage-01/ステージ1_99.boards.json?raw";
import { createFullBoard } from "../../shared/board/fullBoard";
import { createSampleBoard } from "../../shared/fixtures/sampleBoardState";
import { isBlock, type Board, type ReversalEdge } from "../../shared/types/board";
import type { CompanyId } from "../../shared/types/game";
import { parsePracticeBoards } from "../story/practiceBoard";
import type { BoardLayout, NodeLayout } from "./boardLayout";
import { LAYOUT, computeBoardLayout, edgePath } from "./boardLayout";

const full = createFullBoard();
const fullLayout = computeBoardLayout(full);

/** パスの先頭（M x y）の x 座標。 */
function startX(d: string): number {
  return Number(d.split(" ")[1]);
}

function overlaps(a: NodeLayout, b: NodeLayout): boolean {
  return Math.abs(a.cx - b.cx) < (a.w + b.w) / 2 && Math.abs(a.cy - b.cy) < (a.h + b.h) / 2;
}

describe("全盤面のレイアウト", () => {
  it("全ノードに座標があり、種別ごとの形状と大きさになる", () => {
    expect(Object.keys(fullLayout.nodes)).toHaveLength(72);
    const shapes = (id: string) => fullLayout.nodes[id]!.shape;
    expect(shapes("A-FEN-G-MAIN")).toBe("platform");
    expect(shapes("A-FW-B1")).toBe("section");
    expect(shapes("X-BORDER-B")).toBe("border");
    expect(shapes("A-DEPOT")).toBe("depot");
    expect(shapes("A-CARGO")).toBe("cargo");
    expect(shapes("B-GARAGE")).toBe("garage");
    // 終点車庫は隣の駅のホームに重ならないよう、拠点より狭い
    expect(fullLayout.nodes["A-GARAGE"]!.w).toBeLessThan(fullLayout.nodes["A-DEPOT"]!.w);
  });

  it("全エッジに描画パスが得られる", () => {
    expect(Object.values(full.edges)).toHaveLength(100);
    for (const edge of Object.values(full.edges)) {
      const p = edgePath(edge, fullLayout);
      expect(p, edge.id).not.toBeNull();
      expect(p!.d.startsWith("M "), edge.id).toBe(true);
    }
  });

  it("ノードどうしが重ならない", () => {
    const list = Object.values(fullLayout.nodes);
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        expect(overlaps(list[i]!, list[j]!), `${list[i]!.id} と ${list[j]!.id}`).toBe(false);
      }
    }
  });

  it("盤面の範囲に全ノードと駅エリアが収まる", () => {
    for (const n of Object.values(fullLayout.nodes)) {
      expect(n.cx - n.w / 2, n.id).toBeGreaterThanOrEqual(0);
      expect(n.cx + n.w / 2, n.id).toBeLessThanOrEqual(fullLayout.width);
      expect(n.cy + n.h / 2, n.id).toBeLessThanOrEqual(fullLayout.height);
    }
    expect(Object.keys(fullLayout.stations)).toHaveLength(10);
  });

  it("引き返し線は接続元路線の進行方向の外側へ張り出す（緑→青は西側、青→緑は東側）", () => {
    const reversals = Object.values(full.edges).filter((e): e is ReversalEdge => e.kind === "reversal");
    expect(reversals).toHaveLength(4);
    for (const edge of reversals) {
      const a = fullLayout.nodes[edge.from]!;
      const p = edgePath(edge, fullLayout)!;
      if (edge.fromLine === "green") expect(startX(p.d), edge.id).toBeLessThan(a.cx);
      else expect(startX(p.d), edge.id).toBeGreaterThan(a.cx);
      expect(p.label, edge.id).toBeDefined();
    }
    // 盤面の右半分にあるラークシャー（緑→青）も西側へ張り出す
    const lark = full.edges["E-REV-B-LAR-G-SIDING-B-LAR-B-SIDING"]!;
    expect(fullLayout.nodes[lark.from]!.cx).toBeGreaterThan(fullLayout.width / 2);
    expect(startX(edgePath(lark, fullLayout)!.d)).toBeLessThan(fullLayout.nodes[lark.from]!.cx);
  });

  it("終点車庫への線は、駅構内の4ブロックと横向きにつながる", () => {
    for (const [garageId, stationBlockIds] of [
      ["A-GARAGE", ["A-FLI-G-MAIN", "A-FLI-G-SIDING", "A-FLI-B-MAIN", "A-FLI-B-SIDING"]],
      ["B-GARAGE", ["B-RAV-B-MAIN", "B-RAV-B-SIDING", "B-RAV-G-MAIN", "B-RAV-G-SIDING"]],
    ] as const) {
      const garage = fullLayout.nodes[garageId]!;
      const linked = Object.values(full.edges).filter(
        (e) => (e.kind === "entry" && e.to === garageId) || (e.kind === "exit" && e.from === garageId),
      );
      expect(linked.map((e) => (e.kind === "entry" ? e.from : e.to)).sort()).toEqual([...stationBlockIds].sort());
      for (const e of linked) {
        const p = edgePath(e, fullLayout)!;
        // 端点は車庫の中心と駅構内ブロックの中心。垂直に下りる線にはしない
        const nums = p.d.match(/-?\d+(\.\d+)?/g)!.map(Number);
        const first = { x: nums[0]!, y: nums[1]! };
        const last = { x: nums[nums.length - 2]!, y: nums[nums.length - 1]! };
        const blockId = e.kind === "entry" ? e.from : e.to;
        const block = fullLayout.nodes[blockId]!;
        const [fromPt, toPt] = e.kind === "entry" ? [block, garage] : [garage, block];
        expect(first, e.id).toEqual({ x: fromPt.cx, y: fromPt.cy });
        expect(last, e.id).toEqual({ x: toPt.cx, y: toPt.cy });
      }
    }
  });

  it("会社の領域は A社が西側、B社が東側で、間に直通境界がある", () => {
    const { A, B } = fullLayout.companies;
    const border = fullLayout.border;
    expect(A).toBeDefined();
    expect(B).toBeDefined();
    expect(border).not.toBeNull();
    expect(A!.x).toBeLessThan(B!.x);
    expect(A!.x + A!.w).toBeLessThan(border!.x);
    expect(border!.x + border!.w).toBeLessThan(B!.x);
    // 境界ブロックの範囲は境界ブロック2つの枠に一致する
    const b = fullLayout.nodes["X-BORDER-B"]!;
    expect(border).toEqual({ x: b.cx - b.w / 2, w: b.w });
    // 終点車庫は各社の領域の端に含まれる
    const garageA = fullLayout.nodes["A-GARAGE"]!;
    const garageB = fullLayout.nodes["B-GARAGE"]!;
    expect(A!.x).toBe(garageA.cx - garageA.w / 2);
    expect(B!.x + B!.w).toBe(garageB.cx + garageB.w / 2);
  });
});

/** 論理座標に対応する中心の座標。 */
const X = (col: number) => LAYOUT.padX + col * LAYOUT.colW;
const Y = (row: number) => LAYOUT.padTop + row * LAYOUT.rowH;

describe("チュートリアル盤面のレイアウト", () => {
  const sample = createSampleBoard();
  const layout = computeBoardLayout(sample);

  it("盤面の大きさと駅エリア・拠点の座標が寸法の定義どおりになる", () => {
    const maxX = Math.max(...Object.values(sample.nodes).map((n) => n.position!.x));
    expect(layout.width).toBe(LAYOUT.padX * 2 + maxX * LAYOUT.colW);
    const depot = layout.nodes["A-DEPOT"]!;
    expect(depot).toEqual({ id: "A-DEPOT", shape: "depot", cx: X(2.5), cy: Y(4), w: 236, h: 76 });
    expect(layout.height).toBe(Y(4) + 76 / 2 + LAYOUT.bandGap + LAYOUT.sceneryH);
    expect(layout.stations["A-ST-FENTON"]).toEqual({
      id: "A-ST-FENTON",
      cx: X(0),
      x: X(0) - 64,
      y: Y(0) - 36,
      w: 128,
      h: 3 * LAYOUT.rowH + 84,
    });
  });

  it("会社は A社のみで、直通境界はない", () => {
    expect(Object.keys(layout.companies)).toEqual(["A"]);
    expect(layout.border).toBeNull();
  });

  it("引き返し線・車両基地への線・隣接移動の経路が変わらない", () => {
    const path = (id: string, trim?: number) => edgePath(sample.edges[id]!, layout, trim);
    const [y0, y1, y2, y3, y4] = [Y(0), Y(1), Y(2), Y(3), Y(4)];
    // 引き返し線は、ホーム（幅104）の外側へ 58px 張り出し、ラベルはさらに 50px 外側
    const west = X(0) - 52;
    expect(path("E-REV-A-FEN-G-SIDING-A-FEN-B-SIDING")).toEqual({
      d: `M ${west} ${y0} C ${west - 58} ${y0}, ${west - 58} ${y3}, ${west} ${y3}`,
      label: { x: west - 50, y: (y0 + y3) / 2 },
    });
    const east = X(6) + 52;
    expect(path("E-REV-A-BEX-B-SIDING-A-BEX-G-SIDING")).toEqual({
      d: `M ${east} ${y3} C ${east + 58} ${y3}, ${east + 58} ${y0}, ${east} ${y0}`,
      label: { x: east + 50, y: (y0 + y3) / 2 },
    });
    // 拠点から2行より遠いブロックは、64px 内側へ 45 度でずらしてから下ろす
    expect(path("E-IN-A-WIS-G-A-DEPOT")!.d).toBe(`M ${X(3)} ${y1} L ${X(3) - 64} ${y1 + 64} L ${X(3) - 64} ${y4}`);
    expect(path("E-IN-A-FW-B2-A-DEPOT")!.d).toBe(`M ${X(2)} ${y2} L ${X(2)} ${y4}`);
    expect(path("E-OUT-A-DEPOT-A-FW-G2")!.d).toBe(`M ${X(2) + 64} ${y4} L ${X(2) + 64} ${y1 + 64} L ${X(2)} ${y1}`);
    expect(path("E-OUT-A-DEPOT-A-WIS-B")!.d).toBe(`M ${X(3)} ${y4} L ${X(3)} ${y2}`);
  });
});

describe("担当会社別の公開盤面のレイアウト", () => {
  /** 公開盤面の論理 x の最小値（A社は 0、B社は直通境界の 14）。 */
  const ORIGIN_X: Record<CompanyId, number> = { A: 0, B: 14 };
  /** 公開盤面の x 方向の幅（論理座標の列数）。両社とも 14 列。 */
  const COLUMNS = 14;

  /** 描画パスの数値のうち、x 座標（偶数番目）だけを dx ずらす。 */
  function shiftX(d: string, dx: number): string {
    let i = 0;
    return d.replace(/-?\d+(\.\d+)?/g, (m) => (i++ % 2 === 0 ? String(Number(m) + dx) : m));
  }

  describe.each(["A", "B"] as const)("%s社", (company) => {
    const board = buildClientBoard(full, company);
    const layout = computeBoardLayout(board);
    // 全盤面の座標を、公開盤面の左端に合わせてずらしたもの（論理座標どうしの相対位置が維持されているか）
    const dx = -ORIGIN_X[company] * LAYOUT.colW;

    it("盤面の左端は最小 x に合わせ、幅は公開範囲の列数だけで決まる", () => {
      expect(layout.width).toBe(LAYOUT.padX * 2 + COLUMNS * LAYOUT.colW);
      expect(layout.width).toBeLessThan(fullLayout.width);
      const left = Math.min(...Object.values(layout.nodes).map((n) => n.cx - n.w / 2));
      expect(left).toBeLessThanOrEqual(LAYOUT.padX);
      expect(left).toBeGreaterThanOrEqual(0);
    });

    it("全ノードが盤面に収まり、全盤面と同じ形状・大きさで、相対位置が維持される", () => {
      expect(Object.keys(layout.nodes)).toHaveLength(Object.keys(board.nodes).length);
      for (const n of Object.values(layout.nodes)) {
        const base = fullLayout.nodes[n.id]!;
        expect(n, n.id).toEqual({ ...base, cx: base.cx + dx });
        expect(n.cx - n.w / 2, n.id).toBeGreaterThanOrEqual(0);
        expect(n.cx + n.w / 2, n.id).toBeLessThanOrEqual(layout.width);
      }
    });

    it("5駅・直通境界・特殊拠点の表示領域が全盤面と同じ相対位置になる", () => {
      expect(Object.keys(layout.stations)).toHaveLength(5);
      for (const st of Object.values(layout.stations)) {
        const base = fullLayout.stations[st.id]!;
        expect(st).toEqual({ ...base, cx: base.cx + dx, x: base.x + dx });
      }
      const shapes = Object.values(layout.nodes).map((n) => n.shape);
      expect(shapes.filter((s) => s === "border")).toHaveLength(2);
      for (const shape of ["depot", "cargo", "garage"] as const) expect(shapes).toContain(shape);
      expect(Object.keys(layout.companies)).toEqual([company]);
      expect(layout.border).toEqual({ x: fullLayout.border!.x + dx, w: fullLayout.border!.w });
    });

    it("ノードどうしが重ならない", () => {
      const list = Object.values(layout.nodes);
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          expect(overlaps(list[i]!, list[j]!), `${list[i]!.id} と ${list[j]!.id}`).toBe(false);
        }
      }
    });

    it("公開されている全エッジの経路が、全盤面の経路を平行移動したものと一致する", () => {
      const edges = Object.values(board.edges);
      expect(edges.length).toBeGreaterThan(0);
      for (const edge of edges) {
        const base = edgePath(full.edges[edge.id]!, fullLayout)!;
        const p = edgePath(edge, layout);
        expect(p, edge.id).not.toBeNull();
        expect(p!.d, edge.id).toBe(shiftX(base.d, dx));
        expect(p!.label, edge.id).toEqual(base.label && { x: base.label.x + dx, y: base.label.y });
      }
    });

    it("相手管轄の境界へ進むエッジと、引き返し線の向きが維持される", () => {
      const border = company === "A" ? "X-BORDER-B" : "X-BORDER-G";
      const toBorder = Object.values(board.edges).filter((e) => e.to === border);
      expect(toBorder.length).toBeGreaterThan(0);
      for (const edge of toBorder) {
        const a = layout.nodes[edge.from]!;
        const b = layout.nodes[edge.to]!;
        // 進行方向（緑は西向き・青は東向き）どおり、境界は自社の駅の外側（A社は東側、B社は西側）にある
        expect(Math.sign(b.cx - a.cx), edge.id).toBe(company === "A" ? 1 : -1);
      }
      for (const edge of Object.values(board.edges).filter((e): e is ReversalEdge => e.kind === "reversal")) {
        const a = layout.nodes[edge.from]!;
        const startX = Number(edgePath(edge, layout)!.d.split(" ")[1]);
        if (edge.fromLine === "green") expect(startX, edge.id).toBeLessThan(a.cx);
        else expect(startX, edge.id).toBeGreaterThan(a.cx);
      }
    });
  });
});

describe("景観の帯とラベルの余白", () => {
  const story = parsePracticeBoards(boardsSource, "boards.json").boards["practice-mxsih5gk"]!.board;
  const boards: [string, Board][] = [
    ["全盤面", full],
    ["A社公開", buildClientBoard(full, "A")],
    ["B社公開", buildClientBoard(full, "B")],
    ["サンプル", createSampleBoard()],
    ["ストーリー", story],
  ];

  /** 曲線の制御点まで含めた、全経路の点。 */
  function pathPoints(board: Board, layout: BoardLayout): { x: number; y: number }[] {
    return Object.values(board.edges).flatMap((edge) => {
      const p = edgePath(edge, layout)!;
      const nums = p.d.match(/-?\d+(\.\d+)?/g)!.map(Number);
      const points = nums.flatMap((x, i) => (i % 2 === 0 ? [{ x, y: nums[i + 1]! }] : []));
      return p.label ? [...points, p.label] : points;
    });
  }

  describe.each(boards)("%s", (_name, board) => {
    const layout = computeBoardLayout(board);
    const { top, bottom } = layout.scenery;

    it("装飾帯は盤面の上端と下端にあり、盤面の幅いっぱい", () => {
      expect(top).toEqual({ x: 0, y: 0, w: layout.width, h: LAYOUT.sceneryH });
      expect(bottom).toEqual({ x: 0, y: layout.height - LAYOUT.sceneryH, w: layout.width, h: LAYOUT.sceneryH });
      expect(top.h).toBeLessThan(LAYOUT.signTop);
    });

    it("ノード・駅・経路は装飾帯に入らず、左右にも切れない", () => {
      for (const n of Object.values(layout.nodes)) {
        const below = isBlock(board.nodes[n.id]!) ? LAYOUT.blockBelow : n.h / 2;
        expect(n.cy - n.h / 2, n.id).toBeGreaterThanOrEqual(top.y + top.h);
        expect(n.cy + below, n.id).toBeLessThanOrEqual(bottom.y);
        expect(n.cx - n.w / 2, n.id).toBeGreaterThanOrEqual(0);
        expect(n.cx + n.w / 2, n.id).toBeLessThanOrEqual(layout.width);
      }
      for (const p of pathPoints(board, layout)) {
        expect(p.x).toBeGreaterThanOrEqual(0);
        expect(p.x).toBeLessThanOrEqual(layout.width);
        expect(p.y).toBeGreaterThanOrEqual(top.y + top.h);
        expect(p.y).toBeLessThanOrEqual(bottom.y);
      }
      for (const s of Object.values(layout.stations)) {
        expect(s.y, s.id).toBeGreaterThan(LAYOUT.slotsY);
        expect(s.y + s.h, s.id).toBeLessThanOrEqual(bottom.y);
      }
    });
  });

  it("全盤面の高さは 640px 以内に収まる（ツールバーを除く 1920×1080 の画面向け）", () => {
    expect(fullLayout.height).toBeLessThanOrEqual(640);
  });

  it("景観帯・駅名看板・待機スロット・駅舎・1行目の列車は、上から重ならずに並ぶ", () => {
    // 駅舎（主要駅の高さ 42px）は構内の上端（1行目の中心の 36px 上）の直上に置く
    const houseTop = LAYOUT.padTop - 36 - 42;
    expect(LAYOUT.signTop).toBeGreaterThan(LAYOUT.sceneryH);
    expect(LAYOUT.signTop + LAYOUT.signH).toBeLessThanOrEqual(LAYOUT.slotsY - 13);
    expect(houseTop).toBeGreaterThanOrEqual(LAYOUT.slotsY + 13);
  });

  it("上の行のラベルは、下の行の列車アイコンに重ならない", () => {
    // 列車は中心の 34px 上から描く
    expect(LAYOUT.labelDy + 4).toBeLessThan(LAYOUT.rowH - 34);
  });

  it("ストーリーの小盤面は2本線・1駅・10ブロックで、原点から配置する", () => {
    const layout = computeBoardLayout(story);
    expect(Object.keys(layout.nodes)).toHaveLength(10);
    expect(Object.keys(layout.stations)).toEqual(["central-station"]);
    expect(new Set(Object.values(layout.nodes).map((n) => n.cy))).toEqual(new Set([Y(0), Y(1)]));
    expect(Math.min(...Object.values(layout.nodes).map((n) => n.cx))).toBe(X(0));
    expect(layout.width).toBe(X(4) + LAYOUT.padX);
    expect(Object.keys(story.edges)).toHaveLength(8);
  });
});
