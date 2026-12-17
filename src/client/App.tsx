import { Suspense, lazy, useEffect, useRef, useState } from "react";
import type { CompanyId, GameState } from "../shared/types/game";
import type { BgmTrack } from "./audio/gameAudio";
import { EXCLUSIVE_SOUND_ATTR, playClick, setBgm } from "./audio/gameAudio";
import { BoardCanvas, CoopBoardCanvas } from "./components/BoardCanvas";
import type { CoopRoomHandoff } from "./components/MatchingScreen";
import { MatchingScreen } from "./components/MatchingScreen";
import { SoloJoinScreen } from "./components/SoloJoinScreen";
import { TitleMenu } from "./components/TitleMenu";
import { TutorialMenu } from "./components/TutorialMenu";
import { createCoopSampleState } from "./mocks/mockMatchmaking";
import { createTutorialState, type TutorialStage } from "./mocks/tutorialStages";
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
  | { name: "tutorialMenu" }
  | { name: "tutorial"; stage: TutorialStage; initialState: GameState }
  | { name: "boardPreview" }
  | { name: "joining" }
  | { name: "matching" }
  | { name: "game"; mode: "solo"; initialState: GameState; session: RoomSession }
  /** 人同士の協力プレイ（サーバー同期）。担当会社はマッチで割り当てられたもの。disconnected は予期しない切断を受けたこと。 */
  | { name: "game"; mode: "coopSync"; company: CompanyId; session: CoopRoomSession; disconnected: boolean }
  /** Bot相手の協力プレイ（従来のモック）。 */
  | { name: "game"; mode: "coop"; initialState: GameState; session: CoopRoomSession }
  | { name: "coopExpired" };

/**
 * 画面エントリ。タイトル → 運行盤面 の流れを切り替える。
 * - ソロ：サーバーの対戦ルームに入室し、受け取った初期盤面で運行画面を開く（docs/12）。
 * - 協力プレイ（人同士）：マッチング画面で入室した協力プレイ用ルームの接続を引き取り、担当会社とともに
 *   サーバー同期の運行画面へ渡す（docs/13、docs/15）。接続は運行画面の間だけ保持し、退出は運行画面が行う。
 * - 協力プレイ（Bot相手）：接続は保持するが、盤面とターン解決は従来のサンプル（モック）のまま（docs/14）。
 * 入室期限切れの通知が届いたら、どちらも接続を閉じて知らせる。
 * 画面を切り替えるたびに各画面を作り直すため、再入室は新しいルーム・初期状態から始まる。
 */
export function App() {
  const [screen, setScreen] = useState<Screen>({ name: "title" });
  /** 運行画面で保持中の協力プレイ用接続。退出したら null にし、それ以降に届く通知を無視する。 */
  const coopSessionRef = useRef<CoopRoomSession | null>(null);
  /** マッチング成立後（運行画面に入るまで無音にする区間）か。マッチング画面から通知される。 */
  const [matched, setMatched] = useState(false);
  const toTitle = () => setScreen({ name: "title" });
  const toTutorialMenu = () => setScreen({ name: "tutorialMenu" });

  // 画面に対応するBGMだけを流す（ソロ・プレビュー・入室期限切れは無音。docs/18 1章）
  const bgm = bgmFor(screen, matched);
  useEffect(() => {
    setBgm(bgm);
  }, [bgm]);

  // 通常のボタンの操作で共通クリック音を鳴らす。専用音のボタン（汽笛）は対象外
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const button = event.target instanceof Element ? event.target.closest("button") : null;
      if (!button || button.disabled || button.closest(`[${EXCLUSIVE_SOUND_ATTR}]`)) return;
      playClick();
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  const startCoop = (company: CompanyId, handoff: CoopRoomHandoff) => {
    const human = handoff.opponent === "human";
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
      // 予期しない切断は、同期画面が理由の表示と終了を行う（Bot相手のモックは従来どおり扱わない）
      onDisconnected: human
        ? () => {
            if (coopSessionRef.current !== session) return;
            setScreen((current) =>
              current.name === "game" && current.mode === "coopSync" && current.session === session
                ? { ...current, disconnected: true }
                : current,
            );
          }
        : undefined,
    });
    coopSessionRef.current = session;
    setScreen(
      human
        ? { name: "game", mode: "coopSync", company, session, disconnected: false }
        : { name: "game", mode: "coop", initialState: createCoopSampleState(), session },
    );
  };

  switch (screen.name) {
    case "title":
      return (
        <TitleMenu
          onTutorial={toTutorialMenu}
          onSolo={() => setScreen({ name: "joining" })}
          onCoop={() => setScreen({ name: "matching" })}
          onPreview={BoardDesignPreview ? () => setScreen({ name: "boardPreview" }) : undefined}
        />
      );
    case "tutorialMenu":
      return (
        <TutorialMenu
          onSelect={(stage) => setScreen({ name: "tutorial", stage, initialState: createTutorialState(stage.id) })}
          onExit={toTitle}
        />
      );
    case "tutorial":
      return (
        <BoardCanvas
          key={screen.stage.id}
          initialState={screen.initialState}
          tutorial={screen.stage}
          onExit={toTutorialMenu}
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
      return <MatchingScreen onCancel={toTitle} onStart={startCoop} onMatchedChange={setMatched} />;
    case "game": {
      if (screen.mode === "coopSync") {
        const { company, session, disconnected } = screen;
        return (
          <CoopBoardCanvas
            key={session.roomId}
            session={session}
            company={company}
            disconnected={disconnected}
            // 接続の退出は運行画面が済ませている。以降に届く通知は ref を外して無視する
            onExit={() => {
              coopSessionRef.current = null;
              toTitle();
            }}
          />
        );
      }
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

/** 画面に対応するBGM。タイトルとマッチング成立前は同じ曲、成立後は無音、協力プレイの運行画面は運行用の曲。 */
function bgmFor(screen: Screen, matched: boolean): BgmTrack | null {
  switch (screen.name) {
    case "title":
      return "title";
    case "matching":
      return matched ? null : "title";
    case "game":
      return screen.mode === "solo" ? null : "coop";
    default:
      return null;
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
