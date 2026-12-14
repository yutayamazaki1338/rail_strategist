/**
 * 運行画面の線路レイヤー（描画の重ね順で、駅の次・ブロック・拠点の前）。
 * BoardCanvas.tsx から切り出した。スタイルは BoardCanvas.css のクラスを使う。
 */

import type { Board, BoardEdge } from "../../shared/types/board";
import type { BoardLayout, NodeShape } from "./boardLayout";
import { edgePath } from "./boardLayout";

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

export function BoardRails({ board, layout }: { board: Board; layout: BoardLayout }) {
  return (
    <g className="bc-layer-rails">
      {Object.values(board.edges).map((edge) => {
        const p = edgePath(edge, layout);
        if (!p) return null;
        return (
          <g key={edge.id} className={`bc-rail ${railClass(layout, edge)}`}>
            <path d={p.d} className="bc-rail__bed" />
            <path d={p.d} className="bc-rail__line" />
            {p.label && (
              <text x={p.label.x} y={p.label.y + 4} textAnchor="middle" className="bc-rail__label">
                ↺
              </text>
            )}
          </g>
        );
      })}
    </g>
  );
}
