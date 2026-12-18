/**
 * 運行画面の進行先の矢印レイヤー（列車の進行先・出庫予約・警告・ホバー時の候補）。
 * BoardCanvas.tsx から切り出した。矢印マーカー（#bc-head…）は BoardCanvas の <defs> で定義する。
 */

import type { EdgeId } from "../../shared/types/board";
import { isFacility } from "../../shared/types/board";
import { getIntendedEdge, getReservedExitEdges } from "../../shared/engine/resolveSampleTurn";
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
    for (const edge of getReservedExitEdges(board, node)) {
      const warn = warnEdges.has(edge.id);
      arrows.push({ id: edge.id, cls: `is-exit${warn ? " is-warn" : ""}`, marker: warn ? "bc-head-warn" : "bc-head" });
    }
  }
  // 線路や景観の上でも読めるよう、矢印と同じ経路の縁取りを下に敷く。すべての縁取りを先に描き、矢印を隠さない
  const paths = [
    ...ghostEdges.map((id) => ({ key: `ghost-${id}`, id, cls: "is-ghost", marker: "bc-head-ghost" })),
    ...arrows.map((a) => ({ ...a, key: a.id as string })),
  ].flatMap((a) => {
    const edge = board.edges[a.id];
    const p = edge ? edgePath(edge, layout, 5) : null;
    return p ? [{ ...a, d: p.d }] : [];
  });
  return (
    <g className="bc-layer-arrows" pointerEvents="none">
      {paths.map((a) => (
        <path key={`halo-${a.key}`} d={a.d} className={`bc-arrow-halo ${a.cls}`} />
      ))}
      {paths.map((a) => (
        <path key={a.key} d={a.d} className={`bc-arrow ${a.cls}`} markerEnd={`url(#${a.marker})`} />
      ))}
    </g>
  );
}
