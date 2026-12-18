/**
 * ソロプレイのモード選択と、ストーリーのステージ選択（docs/09、docs/20 2章）。
 * - mode：通常プレイ（既存のソロ開始へ）とストーリーモード（ステージ選択へ）を選ぶ。
 * - stages：登録済みのストーリーステージを選ぶ。
 */

import { STORY_STAGES } from "../story/storyStages";
import "./Screens.css";

interface Plate {
  id: string;
  name: string;
  reading: string;
  description: string;
  onClick: () => void;
}

export function SoloModeMenu({
  view,
  onNormal,
  onStory,
  onSelectStage,
  onBack,
}: {
  view: "mode" | "stages";
  onNormal: () => void;
  onStory: () => void;
  onSelectStage: (stageId: string) => void;
  /** 1つ前の画面へ戻る（mode はタイトル、stages はモード選択）。 */
  onBack: () => void;
}) {
  const plates: Plate[] =
    view === "mode"
      ? [
          { id: "normal", name: "通常プレイ", reading: "NORMAL", description: "ひとりで全盤面を運行する", onClick: onNormal },
          { id: "story", name: "ストーリーモード", reading: "STORY", description: "会話と操作で運行を学ぶ", onClick: onStory },
        ]
      : STORY_STAGES.map((stage) => ({
          id: stage.id,
          name: stage.title,
          reading: stage.id.toUpperCase(),
          description: "駅舎の場面から始める",
          onClick: () => onSelectStage(stage.id),
        }));

  return (
    <div className="sc-screen">
      <div className="sc-frame">
        <header className="sc-board sc-board--small">
          <span className="sc-board__kind">{view === "mode" ? "ソロプレイ" : "ストーリーモード"}</span>
          <h1 className="sc-board__title sc-board__title--small">{view === "mode" ? "モード選択" : "ステージ選択"}</h1>
        </header>

        <nav className="sc-menu" aria-label={view === "mode" ? "モード選択" : "ステージ選択"}>
          {plates.map((plate, i) => (
            <button key={plate.id} type="button" className="sc-plate" onClick={plate.onClick}>
              <span className="sc-plate__no">{String(i + 1).padStart(2, "0")}</span>
              <span className="sc-plate__body">
                <span className="sc-plate__name">{plate.name}</span>
                <span className="sc-plate__reading">{plate.reading}</span>
              </span>
              <span className="sc-plate__desc">{plate.description}</span>
              <span className="sc-plate__go">▶</span>
              <span className="sc-plate__band" />
            </button>
          ))}
        </nav>

        <button type="button" className="sc-secondary" onClick={onBack}>
          {view === "mode" ? "← タイトルへ戻る" : "← モード選択へ戻る"}
        </button>
      </div>
    </div>
  );
}
