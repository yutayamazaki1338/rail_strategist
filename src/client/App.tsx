import { Suspense, lazy, useRef, useState } from "react";
import type { GameState } from "../shared/types/game";
import { BoardCanvas } from "./components/BoardCanvas";
import type { CoopRoomHandoff } from "./components/MatchingScreen";
import { MatchingScreen } from "./components/MatchingScreen";
import { SoloJoinScreen } from "./components/SoloJoinScreen";
import { TitleMenu } from "./components/TitleMenu";
import { createCoopSampleState } from "./mocks/mockMatchmaking";
import type { CoopRoomSession, RoomSession } from "./network/roomClient";
import "./components/Screens.css";

/**
 * 全盤面のデザイン確認用プレビュー（開発用。docs/06 7.3章）。
 * 開発時（import.meta.env.DEV）だけ読み込む。本番ビルドでは DEV が偽に置き換わり、プレビューのコードごと除かれる。
 */
const BoardDesignPreview = import.meta.env.DEV
  ? lazy(() => import("./components/BoardDesignPreview").then((m) => ({ default: m.BoardDesignPreview })))
  : null;

type Screen =
  | { name: "title" }
  | { name: "boardPreview" }
  | { name: "joining" }
  | { name: "matching" }
  | { name: "game"; mode: "solo"; initialState: GameState; session: RoomSession }
  | { name: "game"; mode: "coop"; initialState: GameState; session: CoopRoomSession }
  | { name: "coopExpired" };

/**
 * 画面エントリ。タイトル → 運行盤面 の流れを切り替える。
 * - ソロ：サーバーの対戦ルームに入室し、受け取った初期盤面で運行画面を開く（docs/12）。
 * - 協力プレイ：マッチング画面で入室した協力プレイ用ルームの接続を引き取り、運行画面の間は保持する（docs/13）。
 *   盤面とターン解決はまだサンプル（モック）のまま。入室期限切れの通知が届いたら接続を閉じて知らせる。
 * 画面を切り替えるたびに各画面を作り直すため、再入室は新しいルーム・初期状態から始まる。
 */
export function App() {
  const [screen, setScreen] = useState<Screen>({ name: "title" });
  /** 運行画面で保持中の協力プレイ用接続。退出したら null にし、それ以降に届く通知を無視する。 */
  const coopSessionRef = useRef<CoopRoomSession | null>(null);
  const toTitle = () => setScreen({ name: "title" });

  const startCoop = (handoff: CoopRoomHandoff) => {
    // onStart の中で引き取らないと、マッチング画面を離れるときに接続が閉じられる
    const session = handoff.takeOver({
      // 現在のセッション宛て（保持中の接続で、同じルームの通知）の場合だけ扱う。
      // 引き取る前に届いた通知も、引き渡しは非同期なので coopSessionRef の登録後に届く
      onEntryExpired: (message) => {
        if (coopSessionRef.current !== session || message.roomId !== session.roomId) return;
        coopSessionRef.current = null;
        void session.leave();
        setScreen({ name: "coopExpired" });
      },
    });
    coopSessionRef.current = session;
    setScreen({ name: "game", mode: "coop", initialState: createCoopSampleState(), session });
  };

  switch (screen.name) {
    case "title":
      return (
        <TitleMenu
          onSolo={() => setScreen({ name: "joining" })}
          onCoop={() => setScreen({ name: "matching" })}
          onPreview={BoardDesignPreview ? () => setScreen({ name: "boardPreview" }) : undefined}
        />
      );
    case "boardPreview":
      // 開発時のみ到達できる（本番ビルドでは onPreview が渡らず、この画面へ遷移しない）
      return BoardDesignPreview ? (
        <Suspense fallback={null}>
          <BoardDesignPreview onExit={toTitle} />
        </Suspense>
      ) : null;
    case "joining":
      return (
        <SoloJoinScreen
          onCancel={toTitle}
          onJoined={(session) => setScreen({ name: "game", mode: "solo", initialState: session.initialState, session })}
        />
      );
    case "matching":
      // 担当会社はまだ盤面に反映しない（サンプル盤面は A社を操作する）
      return <MatchingScreen onCancel={toTitle} onStart={(_company, handoff) => startCoop(handoff)} />;
    case "game": {
      const { mode, initialState, session } = screen;
      const exit = () => {
        coopSessionRef.current = null;
        void session.leave();
        toTitle();
      };
      return (
        <BoardCanvas
          key={mode}
          mode={mode}
          initialState={initialState}
          resolveTurn={mode === "solo" ? session.commitTurn : undefined}
          onExit={exit}
        />
      );
    }
    case "coopExpired":
      return <CoopExpiredScreen onExit={toTitle} />;
  }
}

/** 協力プレイ用ルームに入室したあと、入室期限が切れたときの表示。 */
function CoopExpiredScreen({ onExit }: { onExit: () => void }) {
  return (
    <div className="sc-screen">
      <div className="sc-frame sc-frame--narrow">
        <header className="sc-board sc-board--small">
          <span className="sc-board__kind">協力プレイ</span>
          <h1 className="sc-board__title sc-board__title--small">RAIL STRATEGIST</h1>
        </header>
        <section className="sc-search" aria-live="polite">
          <p className="sc-search__label">相手がタイムアウトしたため、マッチは終了しました</p>
          <button type="button" className="sc-secondary" onClick={onExit}>
            タイトルへ戻る
          </button>
        </section>
      </div>
    </div>
  );
}
