/**
 * 運行画面の景観レイヤー（描画の重ね順の最背面）。地面と、駅ごとの景観を描く。
 * 装飾だけのレイヤーで、読み上げと入力の対象にしない。
 */

import { useMemo } from "react";
import type { Board } from "../../shared/types/board";
import type { BoardLayout } from "./boardLayout";
import { SceneryArt } from "./BoardSceneryArt";
import { computeSceneryLayout } from "./boardSceneryLayout";
import type { SceneryContext } from "./boardSceneryProfiles";

export function BoardScenery({
  board,
  layout,
  context,
}: {
  board: Board;
  layout: BoardLayout;
  context?: SceneryContext;
}) {
  // 配置は駅の位置だけで決まるため、盤面（乗客数など）が変わって再計算しても同じになる
  const parts = useMemo(
    () => computeSceneryLayout(board, layout, context),
    [board, layout, context?.stageId, context?.boardId],
  );
  return (
    <g className="bc-layer-scenery" aria-hidden="true" pointerEvents="none">
      <rect x={0} y={0} width={layout.width} height={layout.height} rx={11} className="bc-ground" />
      {parts.map((p) => (
        <SceneryArt key={p.id} kind={p.kind} palette={p.palette} x={p.x} y={p.y} w={p.w} h={p.h} />
      ))}
    </g>
  );
}
