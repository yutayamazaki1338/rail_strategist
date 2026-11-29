import { useState } from "react";
import type { GameState } from "../shared/types/game";
import type { BoardMode } from "./components/BoardCanvas";
import { BoardCanvas } from "./components/BoardCanvas";
import { MatchingScreen } from "./components/MatchingScreen";
import { SoloJoinScreen } from "./components/SoloJoinScreen";
import { TitleMenu } from "./components/TitleMenu";
import { createCoopSampleState } from "./mocks/mockMatchmaking";
import type { RoomSession } from "./network/roomClient";

type Screen =
  | { name: "title" }
  | { name: "joining" }
  | { name: "matching" }
  | { name: "game"; mode: BoardMode; initialState: GameState; session?: RoomSession };

/**
 * 画面エントリ。タイトル → 運行盤面 の流れを切り替える。
 * - ソロ：サーバーの対戦ルームに入室し、受け取った初期盤面で運行画面を開く（docs/12）。
 * - 協力プレイ：マッチングと盤面はモックのまま。
 * 画面を切り替えるたびに各画面を作り直すため、再入室は新しいルーム・初期状態から始まる。
 */
export function App() {
  const [screen, setScreen] = useState<Screen>({ name: "title" });
  const toTitle = () => setScreen({ name: "title" });

  switch (screen.name) {
    case "title":
      return <TitleMenu onSolo={() => setScreen({ name: "joining" })} onCoop={() => setScreen({ name: "matching" })} />;
    case "joining":
      return (
        <SoloJoinScreen
          onCancel={toTitle}
          onJoined={(session) => setScreen({ name: "game", mode: "solo", initialState: session.initialState, session })}
        />
      );
    case "matching":
      return (
        <MatchingScreen
          onCancel={toTitle}
          onStart={() => setScreen({ name: "game", mode: "coop", initialState: createCoopSampleState() })}
        />
      );
    case "game": {
      const { mode, initialState, session } = screen;
      const exit = () => {
        void session?.leave();
        toTitle();
      };
      return (
        <BoardCanvas key={mode} mode={mode} initialState={initialState} resolveTurn={session?.commitTurn} onExit={exit} />
      );
    }
  }
}
