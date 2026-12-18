/**
 * 運行画面の景観レイヤー（描画の重ね順の最背面）。地面と、駅ごとの景観を描く。
 * 装飾だけのレイヤーで、読み上げと入力の対象にしない。
 */

import { memo, useMemo } from "react";
import type { Board } from "../../shared/types/board";
import type { BoardLayout } from "./boardLayout";
import { SceneryArt } from "./BoardSceneryArt";
import { computeSceneryLayout } from "./boardSceneryLayout";
import type { SceneryContext } from "./boardSceneryProfiles";

type Props = { board: Board; layout: BoardLayout; context?: SceneryContext };

/** context は呼び出し側が描画のたびに作り直すため、中身で比べる。 */
function isSameScenery(a: Props, b: Props): boolean {
  return (
    a.board === b.board &&
    a.layout === b.layout &&
    a.context?.stageId === b.context?.stageId &&
    a.context?.boardId === b.context?.boardId
  );
}

export const BoardScenery = memo(function BoardScenery({ board, layout, context }: Props) {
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
}, isSameScenery);
