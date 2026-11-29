import { useState } from "react";
import type { BoardMode } from "./components/BoardCanvas";
import { BoardCanvas } from "./components/BoardCanvas";
import { MatchingScreen } from "./components/MatchingScreen";
import { TitleMenu } from "./components/TitleMenu";

type Screen = { name: "title" } | { name: "matching" } | { name: "game"; mode: BoardMode };

/**
 * 画面エントリ。タイトル → （協力プレイ）マッチング → 運行盤面 の流れを切り替える（モック）。
 * 画面を切り替えるたびに各画面を作り直すため、再検索や再入場は初期状態から始まる。
 */
export function App() {
  const [screen, setScreen] = useState<Screen>({ name: "title" });
  const toTitle = () => setScreen({ name: "title" });

  switch (screen.name) {
    case "title":
      return (
        <TitleMenu onSolo={() => setScreen({ name: "game", mode: "solo" })} onCoop={() => setScreen({ name: "matching" })} />
      );
    case "matching":
      return <MatchingScreen onCancel={toTitle} onStart={() => setScreen({ name: "game", mode: "coop" })} />;
    case "game":
      return <BoardCanvas key={screen.mode} mode={screen.mode} onExit={toTitle} />;
  }
}
