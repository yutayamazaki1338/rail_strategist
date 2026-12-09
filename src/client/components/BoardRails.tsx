/**
 * 運行画面の線路レイヤー（描画の重ね順で、駅の次・ブロック・拠点の前）。
 * BoardCanvas.tsx から切り出した。スタイルは BoardCanvas.css のクラスを使う。
 */

import type { Board } from "../../shared/types/board";
import type { BoardLayout } from "./boardLayout";
import { edgePath } from "./boardLayout";

export function BoardRails({ board, layout }: { board: Board; layout: BoardLayout }) {
  return (
    <g className="bc-layer-rails">
      {Object.values(board.edges).map((edge) => {
        const p = edgePath(edge, layout);
        if (!p) return null;
        const kind =
          edge.kind === "advance"
            ? `bc-rail--${edge.line}`
            : edge.kind === "reversal"
              ? `bc-rail--reversal bc-rail--${edge.toLine}`
              : "bc-rail--depot";
        return (
          <g key={edge.id} className={`bc-rail ${kind}`}>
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
