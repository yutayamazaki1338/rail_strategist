import { Suspense, lazy, useEffect, useRef, useState, type ReactNode } from "react";
import type { CompanyId, GameState } from "../shared/types/game";
import type { BgmSource, BgmTrack, VolumeKind } from "./audio/gameAudio";
import { EXCLUSIVE_SOUND_ATTR, getAudioVolumes, playClick, setAudioVolume, setBgm } from "./audio/gameAudio";
import { AudioSettingsDialog } from "./components/AudioSettingsDialog";
import { BoardCanvas, CoopBoardCanvas } from "./components/BoardCanvas";
import type { CoopRoomHandoff } from "./components/MatchingScreen";
import { MatchingScreen } from "./components/MatchingScreen";
import { MenuBackground } from "./components/MenuBackground";
import { SatireNotes } from "./components/MenuSatire";
import { isMenuShellScreen, isMenuVideoScreen } from "./components/menuVideoPlaylist";
import { SoloJoinScreen } from "./components/SoloJoinScreen";
import { SoloModeMenu } from "./components/SoloModeMenu";
import { TitleMenu } from "./components/TitleMenu";
import { createCoopSampleState } from "./mocks/mockMatchmaking";
import type { CoopRoomSession, RoomSession } from "./network/roomClient";
import { StoryScreen } from "./story/StoryScreen";
import { STORY_STAGES } from "./story/storyStages";
import "./components/Screens.css";

/**
 * 全盤面のデザイン確認用プレビュー（開発用。docs/06 7.3章）。
 * 開発時（import.meta.env.DEV）だけ読み込む。本番ビルドでは DEV が偽に置き換わり、プレビューのコードごと除かれる。
 */
const BoardDesignPreview = import.meta.env.DEV
  ? lazy(() => import("./components/BoardDesignPreview").then((m) => ({ default: m.BoardDesignPreview })))
  : null;

type Screen =
  /** 起動・再読み込み直後の音量注意（無音）。「了解」でタイトルへ進む。ゲーム内からのタイトル復帰では挟まない。 */
  | { name: "startupWarning" }
  | { name: "title" }
  /** ソロプレイのモード選択（通常プレイ／ストーリーモード）。 */
  | { name: "soloMenu" }
  | { name: "storyStages" }
  /** ストーリーのステージ。進行は StoryScreen が持ち、離れると破棄する。 */
  | { name: "story"; stageId: string }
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
 * - ストーリー：ソロのモード選択からステージを選び、ブラウザ内だけで進める（docs/20）。
 * - ソロ：サーバーの対戦ルームに入室し、受け取った初期盤面で運行画面を開く（docs/12）。
 * - 協力プレイ（人同士）：マッチング画面で入室した協力プレイ用ルームの接続を引き取り、担当会社とともに
 *   サーバー同期の運行画面へ渡す（docs/13、docs/15）。接続は運行画面の間だけ保持し、退出は運行画面が行う。
 * - 協力プレイ（Bot相手）：接続は保持するが、盤面とターン解決は従来のサンプル（モック）のまま（docs/14）。
 * 入室期限切れの通知が届いたら、どちらも接続を閉じて知らせる。
 * 画面を切り替えるたびに各画面を作り直すため、再入室は新しいルーム・初期状態から始まる。
 * メニューの画面は共通の背景の枠に入れる（docs/22）。背景動画は画面の外側に置くので、メニュー間の移動では作り直さない。
 * 音量設定（docs/18）：タイトルと各運行画面の「設定」ボタン、ストーリーの設定アイコン・Esc から、画面に重ねて開く。画面の状態とは独立しており、
 * 開閉しても運行画面は再マウントしない（接続・操作の下書き・持ち時間はそのまま）。
 */
export function App() {
  const [screen, setScreen] = useState<Screen>({ name: "startupWarning" });
  /** 運行画面で保持中の協力プレイ用接続。退出したら null にし、それ以降に届く通知を無視する。 */
  const coopSessionRef = useRef<CoopRoomSession | null>(null);
  /** マッチング成立後（運行画面に入るまで無音にする区間）か。マッチング画面から通知される。 */
  const [matched, setMatched] = useState(false);
  const toTitle = () => setScreen({ name: "title" });
  const toSoloMenu = () => setScreen({ name: "soloMenu" });
  /** ステージの台本が指定している曲。入場のたびに null に戻し、以前のステージの指示を引き継がない。 */
  const [storyBgm, setStoryBgm] = useState<BgmSource | null>(null);

  // 音量設定：保存値の復元は最初の再生より前（初回描画）に済ませる。画面遷移とは独立して開閉する
  const [volumes, setVolumes] = useState(getAudioVolumes);
  const [settingsTrigger, setSettingsTrigger] = useState<HTMLElement | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const openSettings = (trigger: HTMLElement) => {
    setSettingsTrigger(trigger);
    setSettingsOpen(true);
  };
  const changeVolume = (kind: VolumeKind, value: number) => {
    setAudioVolume(kind, value);
    setVolumes(getAudioVolumes());
  };

  // 画面に対応するBGMだけを流す（ソロ・プレビュー・入室期限切れは無音。docs/18 1章）。
  // 再生する曲はここで一か所で決める。ストーリー中は台本の指示に従う
  const bgm = bgmFor(screen, matched, storyBgm);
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

  const renderScreen = (): ReactNode => {
  switch (screen.name) {
    case "startupWarning":
      // 再生の許可は「了解」の操作から得るので、その中で同期的にタイトルBGMを始める
      return (
        <StartupVolumeWarningScreen
          onAcknowledge={() => {
            setBgm("title");
            toTitle();
          }}
        />
      );
    case "title":
      return (
        <TitleMenu
          onSolo={toSoloMenu}
          onCoop={() => setScreen({ name: "matching" })}
          onPreview={BoardDesignPreview ? () => setScreen({ name: "boardPreview" }) : undefined}
          onOpenSettings={openSettings}
        />
      );
    case "soloMenu":
    case "storyStages":
      return (
        <SoloModeMenu
          view={screen.name === "soloMenu" ? "mode" : "stages"}
          onNormal={() => setScreen({ name: "joining" })}
          onStory={() => setScreen({ name: "storyStages" })}
          onSelectStage={(stageId) => {
            setStoryBgm(null);
            setScreen({ name: "story", stageId });
          }}
          onBack={screen.name === "soloMenu" ? toTitle : toSoloMenu}
        />
      );
    case "story": {
      const stage = STORY_STAGES.find((s) => s.id === screen.stageId);
      return stage ? (
        <StoryScreen
          stage={stage}
          paused={settingsOpen}
          onOpenSettings={openSettings}
          onExit={toTitle}
          onBgmChange={setStoryBgm}
        />
      ) : null;
    }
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
            onOpenSettings={openSettings}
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
          onOpenSettings={openSettings}
        />
      );
    }
    case "coopExpired":
      return <CoopExpiredScreen onExit={toTitle} />;
  }
  };

  // 画面は常に先頭の子として描画するので、ダイアログの開閉で画面が再マウントされることはない
  return (
    <>
      {isMenuShellScreen(screen.name) ? (
        <div className="sc-menu-shell">
          {isMenuVideoScreen(screen.name) && <MenuBackground />}
          {renderScreen()}
        </div>
      ) : (
        renderScreen()
      )}
      {settingsOpen && (
        <AudioSettingsDialog
          volumes={volumes}
          onChange={changeVolume}
          onClose={() => setSettingsOpen(false)}
          returnFocusTo={settingsTrigger}
          menuSatire={screen.name === "title"}
          onReturnToTitle={
            screen.name === "story"
              ? () => {
                  setSettingsOpen(false);
                  toTitle();
                }
              : undefined
          }
        />
      )}
    </>
  );
}

/**
 * 画面に対応するBGM。タイトル・ソロのモード選択とステージ選択・マッチング成立前は同じ曲、成立後は無音、
 * 協力プレイの運行画面は運行用の曲。ストーリー中は現在のステージの指示に従い、指示が届くまでは無音。
 */
function bgmFor(screen: Screen, matched: boolean, storyBgm: BgmSource | null): BgmTrack | BgmSource | null {
  switch (screen.name) {
    case "title":
    case "soloMenu":
    case "storyStages":
      return "title";
    case "story":
      return storyBgm;
    case "matching":
      return matched ? null : "title";
    case "game":
      return screen.mode === "solo" ? null : "coop";
    default:
      return null;
  }
}

/** 起動時の音量注意（docs/09、docs/18）。無音で、「了解」ボタンの操作だけでタイトルへ進む。 */
function StartupVolumeWarningScreen({ onAcknowledge }: { onAcknowledge: () => void }) {
  return (
    <div className="sc-screen">
      <div className="sc-frame sc-frame--narrow">
        <section className="sc-search">
          <span className="sc-board__kind">ご利用の前に</span>
          <h1 className="sc-search__label">音量にご注意ください</h1>
          <p className="sc-search__note">
            大きな音が出ることがありますので、端末の音量を下げるか、ゲーム内の「設定」で音量を調整してください。
          </p>
          <button type="button" className="sc-primary" {...{ [EXCLUSIVE_SOUND_ATTR]: "" }} onClick={onAcknowledge}>
            了解
          </button>
        </section>
      </div>
    </div>
  );
}

/** 協力プレイ用ルームに入室したあと、入室期限が切れたときの表示。 */
function CoopExpiredScreen({ onExit }: { onExit: () => void }) {
  return (
    <div className="sc-screen sc-satire-screen">
      <div className="sc-frame sc-frame--narrow">
        <header className="sc-board sc-board--small">
          <span className="sc-board__kind">協力プレイ</span>
          <h1 className="sc-board__title sc-board__title--small">RAIL STRATEGIST</h1>
        </header>
        <section className="sc-search" aria-live="polite">
          <span className="sc-board__kind">お知らせ</span>
          <p className="sc-search__label">相手がタイムアウトしたため、マッチは終了しました</p>
          <button type="button" className="sc-secondary" onClick={onExit}>
            タイトルへ戻る
          </button>
        </section>

        <SatireNotes state="coopExpired" />
      </div>
    </div>
  );
}
