import { describe, expect, it } from "vitest";
import { createFullBoard } from "../../shared/board/fullBoard";
import { createSampleBoard } from "../../shared/fixtures/sampleBoardState";
import type { ReversalEdge } from "../../shared/types/board";
import type { NodeLayout } from "./boardLayout";
import { computeBoardLayout, edgePath } from "./boardLayout";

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

describe("チュートリアル盤面のレイアウト（変更前と同じ）", () => {
  const sample = createSampleBoard();
  const layout = computeBoardLayout(sample);

  it("盤面の大きさと駅エリア・拠点の座標が変わらない", () => {
    expect(layout.width).toBe(1092);
    expect(layout.height).toBe(510);
    expect(layout.nodes["A-DEPOT"]).toEqual({ id: "A-DEPOT", shape: "depot", cx: 471, cy: 432, w: 236, h: 76 });
    expect(layout.stations["A-ST-FENTON"]).toEqual({ id: "A-ST-FENTON", cx: 96, x: 32, y: 138, w: 128, h: 258 });
  });

  it("会社は A社のみで、直通境界はない", () => {
    expect(Object.keys(layout.companies)).toEqual(["A"]);
    expect(layout.border).toBeNull();
  });

  it("引き返し線・車両基地への線・隣接移動の経路が変わらない", () => {
    const path = (id: string, trim?: number) => edgePath(sample.edges[id]!, layout, trim);
    expect(path("E-REV-A-FEN-G-SIDING-A-FEN-B-SIDING")).toEqual({
      d: "M 44 168 C -14 168, -14 366, 44 366",
      label: { x: -6, y: 267 },
    });
    expect(path("E-REV-A-BEX-B-SIDING-A-BEX-G-SIDING")).toEqual({
      d: "M 1048 366 C 1106 366, 1106 168, 1048 168",
      label: { x: 1098, y: 267 },
    });
    expect(path("E-IN-A-WIS-G-A-DEPOT")!.d).toBe("M 546 234 L 482 298 L 482 432");
    expect(path("E-IN-A-FW-B2-A-DEPOT")!.d).toBe("M 396 300 L 396 432");
    expect(path("E-OUT-A-DEPOT-A-FW-G2")!.d).toBe("M 460 432 L 460 298 L 396 234");
    expect(path("E-OUT-A-DEPOT-A-WIS-B")!.d).toBe("M 546 432 L 546 300");
  });
});
