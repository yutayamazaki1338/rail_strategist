/**
 * ストーリーのステージ画面（docs/20）。台本の進行、同じ練習盤面での会話と操作、BGM、設定、クリアをまとめる。
 * BGMは再生せず、台本の現在の指示を onBgmChange で伝える（再生は App が決める）。
 * 進行と盤面の状態はこの画面が持つので、画面を離れると破棄され、次に開くと冒頭から始まる。
 */

import { useEffect, useMemo, useRef, useState } from "react";
import type { GameState } from "../../shared/types/game";
import { getTrainBlock, type TrainControl } from "../../shared/types/train";
import type { BgmSource } from "../audio/gameAudio";
import { BoardCanvas } from "../components/BoardCanvas";
import { StoryDialogue, type Portrait } from "./StoryDialogue";
import { collectStageImageUrls } from "./storyAssets";
import { nextLine, notifyStory, startStory, type StoryCondition, type StoryProgress } from "./storyProgress";
import { loadStoryStage, type LoadedStoryStage, type StoryStage } from "./storyStages";
import "../components/AudioSettingsDialog.css";
import "./StoryScreen.css";

interface StoryScreenProps {
  stage: StoryStage;
  /** 音量設定を開いているか。開いている間は進行を止める。 */
  paused: boolean;
  onOpenSettings: (trigger: HTMLElement) => void;
  onExit: () => void;
  /** 台本が指定している曲（無音は null）。指定が変わるたびに呼ぶ。 */
  onBgmChange: (source: BgmSource | null) => void;
}

export function StoryScreen(props: StoryScreenProps) {
  const loaded = useMemo(() => loadStoryStage(props.stage), [props.stage]);
  if (loaded.errors.length > 0) {
    return (
      <div className="st-screen">
        <div className="st-errors" role="alert">
          <h1>ステージを読み込めませんでした</h1>
          <ul>
            {loaded.errors.map((e, i) => (
              <li key={i}>
                {e.file}
                {e.line > 0 ? ` ${e.line}行目` : ""}：{e.reason}
              </li>
            ))}
          </ul>
          <button type="button" className="st-clear__button" onClick={props.onExit}>
            タイトルに戻る
          </button>
        </div>
      </div>
    );
  }
  return <StoryPlayer {...props} loaded={loaded} />;
}

/** 操作区間の目標の説明。 */
function describeObjective(condition: StoryCondition, board: GameState): string {
  if (condition.type === "awaitStop") return `列車（${condition.trainId}）をクリックして、停止指示を出してください。`;
  const node = board.board.nodes[condition.blockId];
  const name = node?.kind === "block" ? (node.label ?? node.id) : condition.blockId;
  return `列車（${condition.trainId}）を「${name}」まで進めてください。列車を進行にして「次のターンへ進む」を押します。`;
}

function StoryPlayer({
  stage,
  loaded,
  paused,
  onOpenSettings,
  onExit,
  onBgmChange,
}: StoryScreenProps & { loaded: LoadedStoryStage }) {
  const [progress, setProgress] = useState<StoryProgress>(() => startStory(loaded.commands));
  const gearRef = useRef<HTMLButtonElement>(null);
  const { mode, bgm, board, line, condition } = progress;

  // このステージの台本で使う画像は開始時に読み込み、場面の切り替えで表示が遅れないようにする
  useEffect(() => {
    for (const url of collectStageImageUrls(loaded.commands, stage)) new Image().src = url;
  }, [stage, loaded]);

  // BGM：台本の指示と再生区間を伝える。会話・盤面操作・設定の開閉では区間が変わらない。クリア時は無音になる
  const bgmUrl = bgm ? stage.bgm[bgm.track] : undefined;
  useEffect(() => {
    onBgmChange(bgm && bgmUrl ? { url: bgmUrl, loop: bgm.loop, session: bgm.session } : null);
  }, [bgmUrl, bgm?.loop, bgm?.session]);

  // Esc で設定を開く。開いている間の Esc はダイアログが受け取って閉じる
  useEffect(() => {
    if (paused || mode === "cleared") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.repeat || !gearRef.current) return;
      event.preventDefault();
      onOpenSettings(gearRef.current);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [paused, mode, onOpenSettings]);

  const eventCount = useRef(0);
  const onOrderAccepted = (trainId: string, control: TrainControl) => {
    const key = `order:${board?.generation}:${++eventCount.current}`;
    setProgress((p) => notifyStory(p, { kind: "orderAccepted", key, trainId, motion: control.motion }));
  };
  const onResolved = (before: GameState, after: GameState) => {
    const blockOf = (state: GameState, id: string) => {
      const train = state.trains[id];
      return train ? (getTrainBlock(state.board, train)?.id ?? null) : null;
    };
    const moves = Object.fromEntries(
      Object.keys(before.trains).map((id) => [id, { from: blockOf(before, id), to: blockOf(after, id) }]),
    );
    const key = `turn:${board?.generation}:${before.turnState.turn}`;
    setProgress((p) => notifyStory(p, { kind: "turnResolved", key, moves }));
  };

  const initialState = board ? loaded.boards[board.boardId] : undefined;
  const portrait = (name: string | null): Portrait | null => {
    const url = name ? stage.portraits[name] : undefined;
    return name && url ? { name, url } : null;
  };

  return (
    <div className={`st-screen${initialState ? " st-screen--board" : ""}${mode === "dialogue" ? " is-dialogue" : ""}`}>
      {initialState ? (
        <BoardCanvas
          key={board!.generation}
          initialState={initialState}
          story={{
            inputLocked: mode !== "operation",
            // 停止指示を待つ間はターンを進めさせない（駅を通過して達成できなくならないようにする）
            turnLocked: condition?.type === "awaitStop",
            paused,
            objective: condition ? describeObjective(condition, initialState) : undefined,
            onOrderAccepted,
            onResolved,
            // 駅の景観を選ぶための描画専用の文脈
            sceneryContext: { stageId: stage.id, boardId: board!.boardId },
          }}
        />
      ) : (
        // クリア表示の背後と、台詞がない間も場面の背景を残す
        mode !== "dialogue" &&
        progress.scene && <img className="st-bg" src={stage.backgrounds[progress.scene]} alt="" />
      )}

      {mode === "dialogue" && line && (
        <StoryDialogue
          background={initialState || !progress.scene ? null : (stage.backgrounds[progress.scene] ?? null)}
          cast={{ left: portrait(progress.stage.left), right: portrait(progress.stage.right) }}
          speaker={line.speaker}
          text={line.text}
          lineKey={line.line}
          disabled={paused}
          onNext={() => setProgress(nextLine)}
        />
      )}

      {mode === "cleared" ? (
        <div className="st-clear" role="dialog" aria-label="ステージクリア">
          <div className="st-clear__card">
            <h1>ステージクリア</h1>
            <p>{stage.title}</p>
            <button type="button" className="st-clear__button" autoFocus onClick={onExit}>
              タイトルに戻る
            </button>
          </div>
        </div>
      ) : (
        <button
          ref={gearRef}
          type="button"
          className="st-gear"
          aria-label="設定"
          aria-haspopup="dialog"
          title="設定（Esc）"
          onClick={(event) => onOpenSettings(event.currentTarget)}
        >
          ⚙
        </button>
      )}
    </div>
  );
}
