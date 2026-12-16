import { describe, expect, it } from "vitest";
import { createSampleBoard } from "../fixtures/sampleBoardState";
import type { BlockNode, BoardEdge, EdgeKind, FacilityNode } from "../types/board";
import { TERMINAL_GARAGE_CAPACITY, isBlock, isFacility } from "../types/board";
import { createFullBoard } from "./fullBoard";

const board = createFullBoard();
const edges = Object.values(board.edges);
const nodes = Object.values(board.nodes);
const blocks = nodes.filter(isBlock);
const facilities = nodes.filter(isFacility);

function edgesOfKind<K extends EdgeKind>(kind: K): Extract<BoardEdge, { kind: K }>[] {
  return edges.filter((e): e is Extract<BoardEdge, { kind: K }> => e.kind === kind);
}

/** 拠点から見た入庫元・出庫先のノードID（昇順）。 */
function links(facilityId: string) {
  return {
    entries: edgesOfKind("entry").filter((e) => e.to === facilityId).map((e) => e.from).sort(),
    exits: edgesOfKind("exit").filter((e) => e.from === facilityId).map((e) => e.to).sort(),
  };
}

describe("createFullBoard の件数（04 7章）", () => {
  it("通常ブロックは66、駅は10、特殊拠点は6", () => {
    expect(blocks).toHaveLength(66);
    expect(Object.keys(board.stations)).toHaveLength(10);
    expect(facilities).toHaveLength(6);
    expect(nodes).toHaveLength(72);
  });

  it("ブロックの内訳（駅構内32・駅間32・境界2）", () => {
    const count = (location: BlockNode["location"]) => blocks.filter((b) => b.location === location).length;
    expect(count("station")).toBe(32);
    expect(count("section")).toBe(32);
    expect(count("border")).toBe(2);
  });

  it("主要駅は4ブロック・中間駅は2ブロック、最大旅客待機数は4と2", () => {
    for (const station of Object.values(board.stations)) {
      const major = station.structure === "major";
      expect(station.blockIds).toHaveLength(major ? 4 : 2);
      expect(station.capacity).toBe(major ? 4 : 2);
    }
    expect(Object.values(board.stations).filter((s) => s.structure === "major")).toHaveLength(6);
  });

  it("エッジは種別ごとに advance 72 / reversal 4 / entry 12 / exit 12", () => {
    expect(edgesOfKind("advance")).toHaveLength(72);
    expect(edgesOfKind("reversal")).toHaveLength(4);
    expect(edgesOfKind("entry")).toHaveLength(12);
    expect(edgesOfKind("exit")).toHaveLength(12);
    expect(edges).toHaveLength(100);
  });

  it("各社に待避線6本（主要駅の待避線ブロックは12）", () => {
    const sidings = blocks.filter((b) => b.location === "station" && b.track === "siding");
    expect(sidings).toHaveLength(12);
  });

  it("全エッジの端点がノードとして存在する", () => {
    for (const e of edges) {
      expect(board.nodes[e.from], e.id).toBeDefined();
      expect(board.nodes[e.to], e.id).toBeDefined();
    }
  });
});

describe("路線と進行方向", () => {
  it("緑線は西行き・青線は東行き（隣接移動は論理座標の向きと一致する）", () => {
    for (const e of edgesOfKind("advance")) {
      const from = board.nodes[e.from]!.position!;
      const to = board.nodes[e.to]!.position!;
      expect(from.x === to.x, e.id).toBe(false);
      expect(to.x < from.x, e.id).toBe(e.line === "green");
    }
  });

  it("隣接移動の両端は、エッジと同じ路線のブロックである", () => {
    for (const e of edgesOfKind("advance")) {
      const from = board.nodes[e.from] as BlockNode;
      const to = board.nodes[e.to] as BlockNode;
      expect(from.line, e.id).toBe(e.line);
      expect(to.line, e.id).toBe(e.line);
    }
  });

  it("同じ路線のブロックどうしに逆向きのエッジがない（方向反転がない）", () => {
    const keys = new Set(edgesOfKind("advance").map((e) => `${e.from}>${e.to}`));
    for (const e of edgesOfKind("advance")) expect(keys.has(`${e.to}>${e.from}`), e.id).toBe(false);
  });

  it("自社内の隣接駅間は各線2ブロック", () => {
    const sections = blocks.filter((b) => b.location === "section");
    const groups = new Map<string, number>();
    for (const b of sections) {
      if (b.location !== "section") continue;
      const key = `${b.between.join("~")}:${b.line}`;
      groups.set(key, (groups.get(key) ?? 0) + 1);
    }
    expect(groups.size).toBe(16);
    for (const n of groups.values()) expect(n).toBe(2);
  });
});

describe("引き返し線（04 1.7章）", () => {
  it("4本とも設置駅の待避線どうしを結ぶ。本線からは引き返せない", () => {
    const expected = [
      ["A-FEN-G-SIDING", "A-FEN-B-SIDING"],
      ["A-BEX-B-SIDING", "A-BEX-G-SIDING"],
      ["B-LAR-G-SIDING", "B-LAR-B-SIDING"],
      ["B-ELM-B-SIDING", "B-ELM-G-SIDING"],
    ];
    expect(
      edgesOfKind("reversal")
        .map((e) => [e.from, e.to])
        .sort(),
    ).toEqual([...expected].sort());
    for (const e of edgesOfKind("reversal")) {
      for (const id of [e.from, e.to]) {
        const b = board.nodes[id] as BlockNode;
        expect(b.location === "station" && b.track === "siding", e.id).toBe(true);
      }
    }
  });

  it("接続元と接続先の路線がエッジ・駅の定義と一致し、逆向きのエッジがない", () => {
    for (const e of edgesOfKind("reversal")) {
      expect((board.nodes[e.from] as BlockNode).line).toBe(e.fromLine);
      expect((board.nodes[e.to] as BlockNode).line).toBe(e.toLine);
      expect(board.stations[e.stationId]!.reversal).toEqual({ fromLine: e.fromLine, toLine: e.toLine });
    }
    const withReversal = Object.values(board.stations).filter((s) => s.reversal);
    expect(withReversal.map((s) => s.name).sort()).toEqual(
      ["フェントンブリッジ", "ベクスリーフォード", "ラークシャー", "エルムスウォース・バレー"].sort(),
    );
  });
});

describe("特殊拠点の入出庫元（04 2.2章・3〜4章）", () => {
  it.each([
    // [拠点, 入庫元, 出庫先]
    ["A-CARGO", ["A-ASH-G", "A-FA-B2"], ["A-ASH-B", "A-FA-G2"]],
    ["A-DEPOT", ["A-WIS-G", "A-FW-B2"], ["A-WIS-B", "A-FW-G2"]],
    ["B-DEPOT", ["B-GE-G1", "B-GRE-B"], ["B-GE-B1", "B-GRE-G"]],
    ["B-CARGO", ["B-THO-B", "B-TR-G1"], ["B-THO-G", "B-TR-B1"]],
    ["A-GARAGE", ["A-FLI-G-MAIN", "A-FLI-G-SIDING"], ["A-FLI-B-MAIN", "A-FLI-B-SIDING"]],
    ["B-GARAGE", ["B-RAV-B-MAIN", "B-RAV-B-SIDING"], ["B-RAV-G-MAIN", "B-RAV-G-SIDING"]],
  ])("%s", (id, entries, exits) => {
    expect(links(id)).toEqual({ entries: [...entries].sort(), exits: [...exits].sort() });
  });

  it("拠点の種別・所属会社・格納上限", () => {
    const byId = (id: string) => board.nodes[id] as FacilityNode;
    expect(byId("A-CARGO")).toMatchObject({ facilityKind: "cargoBase", variant: "port", company: "A" });
    expect(byId("B-CARGO")).toMatchObject({ facilityKind: "cargoBase", variant: "mountain", company: "B" });
    expect(byId("A-DEPOT")).toMatchObject({ facilityKind: "depot", company: "A" });
    expect(byId("B-DEPOT")).toMatchObject({ facilityKind: "depot", company: "B" });
    expect(byId("A-GARAGE")).toMatchObject({ facilityKind: "terminalGarage", capacity: TERMINAL_GARAGE_CAPACITY });
    expect(byId("B-GARAGE")).toMatchObject({ facilityKind: "terminalGarage", capacity: TERMINAL_GARAGE_CAPACITY });
  });

  it("拠点は空（格納編成・貨物・出庫予約なし）", () => {
    for (const f of facilities) {
      if (f.facilityKind === "cargoBase") expect(f.pendingFreightIds).toEqual([]);
      else {
        expect(f.storedTrainIds).toEqual([]);
        expect(f.exitReservation).toEqual({ green: null, blue: null });
      }
    }
  });

  it("待機乗客は空", () => {
    for (const s of Object.values(board.stations)) {
      expect(s.waiting).toEqual({ green: 0, blue: 0, yellow: 0 });
    }
  });
});

describe("会社間の直通境界（04 6.3章）", () => {
  it("各線1ブロックで二重に生成されない", () => {
    const borders = blocks.filter((b) => b.location === "border");
    expect(borders.map((b) => b.id).sort()).toEqual(["X-BORDER-B", "X-BORDER-G"]);
  });

  it("操作権は列車を受け取る側（青線はB社、緑線はA社）", () => {
    expect(board.nodes["X-BORDER-B"]).toMatchObject({ company: "B", fromCompany: "A", toCompany: "B", line: "blue" });
    expect(board.nodes["X-BORDER-G"]).toMatchObject({ company: "A", fromCompany: "B", toCompany: "A", line: "green" });
  });

  it("ベクスリーフォードとラークシャーを境界でつなぐ", () => {
    const has = (from: string, to: string) => edgesOfKind("advance").some((e) => e.from === from && e.to === to);
    for (const s of ["MAIN", "SIDING"]) {
      expect(has(`A-BEX-B-${s}`, "X-BORDER-B")).toBe(true);
      expect(has("X-BORDER-B", `B-LAR-B-${s}`)).toBe(true);
      expect(has(`B-LAR-G-${s}`, "X-BORDER-G")).toBe(true);
      expect(has("X-BORDER-G", `A-BEX-G-${s}`)).toBe(true);
    }
  });
});

describe("チュートリアル盤面との関係（06 7.2章）", () => {
  it("チュートリアル盤面のノード・駅・エッジの ID は、種別も含めて全盤面と一致する", () => {
    const sample = createSampleBoard();
    for (const [id, node] of Object.entries(sample.nodes)) {
      expect(board.nodes[id], id).toBeDefined();
      expect(board.nodes[id]!.kind).toBe(node.kind);
      if (isBlock(node)) expect(board.nodes[id]).toMatchObject({ location: node.location, line: node.line });
    }
    for (const [id, edge] of Object.entries(sample.edges)) {
      expect(board.edges[id], id).toBeDefined();
      expect(board.edges[id]!.kind).toBe(edge.kind);
    }
    for (const id of Object.keys(sample.stations)) expect(board.stations[id], id).toBeDefined();
  });
});

describe("生成", () => {
  it("呼び出しごとに新しいオブジェクトを返す", () => {
    const a = createFullBoard();
    const b = createFullBoard();
    expect(a).not.toBe(b);
    expect(a).toEqual(b);
    a.stations["A-ST-FENTON"]!.waiting.green = 3;
    expect(b.stations["A-ST-FENTON"]!.waiting.green).toBe(0);
  });
});
