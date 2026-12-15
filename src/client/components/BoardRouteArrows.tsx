/**
 * 運行画面の進行先の矢印レイヤー（列車の進行先・出庫予約・警告・ホバー時の候補）。
 * BoardCanvas.tsx から切り出した。矢印マーカー（#bc-head…）は BoardCanvas の <defs> で定義する。
 */

import type { EdgeId } from "../../shared/types/board";
import { isFacility } from "../../shared/types/board";
import { getIntendedEdge, getReservedExitEdge } from "../../shared/engine/resolveSampleTurn";
import type { BoardLayout } from "./boardLayout";
import type { BoardTrainsView } from "./boardView";
import { edgePath } from "./boardLayout";

export function RouteArrows({
  state,
  layout,
  warnEdges,
  ghostEdges,
}: {
  state: BoardTrainsView;
  layout: BoardLayout;
  warnEdges: Set<EdgeId>;
  ghostEdges: EdgeId[];
}) {
  const { board } = state;
  const arrows: { id: EdgeId; cls: string; marker: string }[] = [];
  for (const train of Object.values(state.trains)) {
    const edge = getIntendedEdge(board, train);
    if (!edge) continue;
    const warn = warnEdges.has(edge.id);
    const royal = train.kind === "royal";
    arrows.push({
      id: edge.id,
      cls: warn ? "is-warn" : royal ? "is-royal" : "",
      marker: warn ? "bc-head-warn" : royal ? "bc-head-royal" : "bc-head",
    });
  }
  for (const node of Object.values(board.nodes)) {
    if (!isFacility(node)) continue;
    const edge = getReservedExitEdge(board, node);
    if (!edge) continue;
    const warn = warnEdges.has(edge.id);
    arrows.push({ id: edge.id, cls: `is-exit${warn ? " is-warn" : ""}`, marker: warn ? "bc-head-warn" : "bc-head" });
  }
  return (
    <g className="bc-layer-arrows">
      {ghostEdges.map((id) => {
        const edge = board.edges[id];
        const p = edge ? edgePath(edge, layout, 5) : null;
        return p ? <path key={`ghost-${id}`} d={p.d} className="bc-arrow is-ghost" markerEnd="url(#bc-head-ghost)" /> : null;
      })}
      {arrows.map((a) => {
        const edge = board.edges[a.id];
        const p = edge ? edgePath(edge, layout, 5) : null;
        return p ? <path key={a.id} d={p.d} className={`bc-arrow ${a.cls}`} markerEnd={`url(#${a.marker})`} /> : null;
      })}
    </g>
  );
}
