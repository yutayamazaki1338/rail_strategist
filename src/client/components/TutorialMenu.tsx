import { TUTORIAL_STAGES, type TutorialStage } from "../mocks/tutorialStages";

export function TutorialMenu({
  onSelect,
  onExit,
}: {
  onSelect: (stage: TutorialStage) => void;
  onExit: () => void;
}) {
  return (
    <main className="sc-screen">
      <div className="sc-frame">
        <header className="sc-board">
          <h1 className="sc-board__title sc-board__title--small">チュートリアル</h1>
        </header>
        <nav className="sc-menu" aria-label="練習する操作">
          {TUTORIAL_STAGES.map((stage) => (
            <button key={stage.id} type="button" className="sc-plate sc-plate--tutorial" onClick={() => onSelect(stage)}>
              <span className="sc-plate__name">{stage.title}</span>
              <span className="sc-plate__go" aria-hidden="true">→</span>
              <span className="sc-plate__band" />
            </button>
          ))}
        </nav>
        <button type="button" className="sc-secondary" onClick={onExit}>タイトルへ戻る</button>
      </div>
    </main>
  );
}
