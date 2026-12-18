/**
 * 全盤面（A社・B社）のデザイン確認用プレビュー（開発用。docs/06_board_data_model.md 7.3章）。
 *
 * 表示専用の画面で、useBoardTurn・サーバー通信・ターン進行は使わない。操作（列車の切り替え・出庫予約）は無効。
 * 描画の重ね順は運行画面（BoardCanvas.tsx）と同じ：景観 → 駅 → 線路 → ブロック・拠点 → 列車（進行先の矢印は描かない）。
 * 仮データは mocks/fullBoardPreviewState.ts のもので、正式な初期配置ではない。
 */

import { useMemo } from "react";
import { getTrainOnBlock } from "../../shared/engine/resolveSampleTurn";
import { isBlock, isFacility } from "../../shared/types/board";
import { createFullBoardPreviewState } from "../mocks/fullBoardPreviewState";
import { computeBoardLayout } from "./boardLayout";
import { BlockShape, FacilityShape } from "./BoardNodes";
import { BoardRails } from "./BoardRails";
import { BoardScenery } from "./BoardScenery";
import { BoardStations } from "./BoardStations";
import { TrainToken } from "./BoardTrains";
import "./BoardCanvas.css";

const noop = () => {};

export function BoardDesignPreview({ onExit }: { onExit: () => void }) {
  const state = useMemo(createFullBoardPreviewState, []);
  const { board } = state;
  const layout = useMemo(() => computeBoardLayout(board), [board]);

  const nodes = Object.values(board.nodes);
  const summary = `${Object.keys(board.stations).length}駅・${nodes.filter(isBlock).length}ブロック・特殊拠点${nodes.filter(isFacility).length}か所`;

  return (
    <div className="bc-app">
      <header className="bc-top">
        <div className="bc-top__title">
          <span className="bc-top__logo">RAIL STRATEGIST</span>
          <span className="bc-top__sub">盤面デザインのプレビュー（開発用・表示専用）・{summary}</span>
        </div>
        <button type="button" className="bc-sub" onClick={onExit}>
          ⌂ タイトルへ戻る
        </button>
      </header>

      <div className="bc-body">
        <main className="bc-stage">
          <div className="bc-board" style={{ width: layout.width, height: layout.height }}>
            <svg className="bc-svg" width={layout.width} height={layout.height} role="img" aria-label="A社・B社の全盤面">
              <BoardScenery board={board} layout={layout} />
              <BoardStations board={board} layout={layout} fx={null} />
              <BoardRails board={board} layout={layout} />
              <g className="bc-layer-blocks">
                {nodes.map((node) => {
                  const nl = layout.nodes[node.id];
                  if (!nl) return null;
                  if (isFacility(node)) {
                    return (
                      <FacilityShape
                        key={node.id}
                        board={board}
                        facility={node}
                        node={nl}
                        blocked={false}
                        disabled
                        onCycleExit={noop}
                      />
                    );
                  }
                  return <BlockShape key={node.id} block={node} node={nl} occupied={!!getTrainOnBlock(state, node.id)} />;
                })}
              </g>
              <g className="bc-layer-trains">
                {Object.values(state.trains).map((train) => {
                  if (train.placement.where !== "block") return null;
                  const nl = layout.nodes[train.placement.blockId];
                  if (!nl) return null;
                  return (
                    <TrainToken
                      key={train.id}
                      board={board}
                      train={train}
                      x={nl.cx}
                      y={nl.cy}
                      blocked={false}
                      disabled
                      onCycle={noop}
                      onHover={noop}
                    />
                  );
                })}
              </g>
            </svg>
          </div>

          <div className="bc-legend">
            <span className="bc-legend__item bc-legend__item--green">緑線 ◀ 西行き</span>
            <span className="bc-legend__item bc-legend__item--blue">青線 ▶ 東行き</span>
            <span className="bc-legend__item">┃□┃ 閉塞区間（境界標の間が1マス）</span>
            <span className="bc-legend__item bc-legend__item--occupied">■ 列車がいる区間</span>
            <span className="bc-legend__item">↺ 引き返し線（待避線どうし）</span>
            <span className="bc-legend__item bc-legend__item--depot">┄ 車両基地への線</span>
            <span className="bc-legend__item">┈ 積み込み基地への線（茶）・━ 終点車庫への線（焦げ茶）</span>
            <span className="bc-legend__item">金の枕木・境界標 直通境界（A社↔B社）</span>
            <span className="bc-legend__item">配置は描画確認用の仮データです</span>
          </div>
        </main>
      </div>
    </div>
  );
}
