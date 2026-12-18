/**
 * 運行画面の線路レイヤー（描画の重ね順で、駅の次・ブロック・拠点の前）。
 * BoardCanvas.tsx から切り出した。スタイルは BoardCanvas.css のクラスを使う。
 *
 * 道床・枕木・2本のレール・路線の識別線は、同じ中心線に太さの違う線を重ねて表す。曲線でも左右のレールがつながる。
 * 分岐で後の線路の道床が先の線路のレールを隠さないよう、全線路を層ごとに順に描く。
 */

import { memo } from "react";
import type { Board, BoardEdge } from "../../shared/types/board";
import type { BoardLayout, NodeShape } from "./boardLayout";
import { edgePath } from "./boardLayout";
import { isBlock } from "../../shared/types/board";

/** 拠点への線に、共通の `bc-rail--depot`（車両基地と同じ見た目）へ加えるクラス。車両基地は加えない。 */
const FACILITY_LINK_CLASS: Partial<Record<NodeShape, string>> = {
  cargo: "bc-rail--cargo",
  garage: "bc-rail--garage",
};

/**
 * 線路1本のクラス名。ノードの種別は描画レイアウトの形状（`layout.nodes[id].shape`）から判定する。
 * - 隣接移動：路線の色（`bc-rail--green` / `--blue`）。直通境界につながる線路は `bc-rail--border` を加える。
 * - 引き返し線：`bc-rail--reversal` と接続先路線の色。
 * - 拠点への入出庫の線：共通の `bc-rail--depot` に、積み込み基地は `--cargo`、終点車庫は `--garage` を加える。
 */
function railClass(layout: BoardLayout, edge: BoardEdge): string {
  switch (edge.kind) {
    case "advance": {
      const touchesBorder = layout.nodes[edge.from]?.shape === "border" || layout.nodes[edge.to]?.shape === "border";
      return `bc-rail--${edge.line}${touchesBorder ? " bc-rail--border" : ""}`;
    }
    case "reversal":
      return `bc-rail--reversal bc-rail--${edge.toLine}`;
    case "entry":
    case "exit": {
      const shape = layout.nodes[edge.kind === "entry" ? edge.to : edge.from]?.shape;
      const extra = shape && FACILITY_LINK_CLASS[shape];
      return `bc-rail--depot${extra ? ` ${extra}` : ""}`;
    }
  }
}

/**
 * 下から順の層。
 * - bed：道床、sleeper：枕木、steel：2本のレールの外形、gauge：レールの内側、tie：レールの間に見える枕木、line：識別線
 */
const RAIL_LAYERS = ["bed", "sleeper", "steel", "gauge", "tie", "line"] as const;

interface Track {
  key: string;
  cls: string;
  d: string;
  label?: { x: number; y: number };
}

export const BoardRails = memo(function BoardRails({ board, layout }: { board: Board; layout: BoardLayout }) {
  const tracks: Track[] = [];
  // どのブロックにも、そのブロックの幅の中だけの線路を敷く（終端や単独のブロックで、列車の下の線路が欠けないように）
  for (const node of Object.values(board.nodes)) {
    const n = layout.nodes[node.id];
    if (!n || !isBlock(node)) continue;
    tracks.push({
      key: `stub-${node.id}`,
      cls: `bc-rail--${node.line} bc-rail--stub${node.location === "border" ? " bc-rail--border" : ""}`,
      d: `M ${n.cx - n.w / 2} ${n.cy} L ${n.cx + n.w / 2} ${n.cy}`,
    });
  }
  for (const edge of Object.values(board.edges)) {
    const p = edgePath(edge, layout);
    if (p) tracks.push({ key: edge.id, cls: railClass(layout, edge), d: p.d, label: p.label });
  }

  return (
    <g className="bc-layer-rails">
      {RAIL_LAYERS.map((layer) => (
        <g key={layer}>
          {tracks.map((t) => (
            <g key={t.key} className={`bc-rail ${t.cls}`}>
              <path d={t.d} className={`bc-rail__${layer}`} />
            </g>
          ))}
        </g>
      ))}
      {tracks.map(
        (t) =>
          t.label && (
            <text key={t.key} x={t.label.x} y={t.label.y + 4} textAnchor="middle" className="bc-rail__label">
              ↺
            </text>
          ),
      )}
    </g>
  );
});
