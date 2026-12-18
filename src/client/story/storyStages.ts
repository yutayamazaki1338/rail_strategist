import type { GameState } from "../../shared/types/game";
import { parsePracticeBoards } from "./practiceBoard";
import { STORY_ASSETS } from "./storyAssets";
import { parseStoryScript, type StoryCommand, type StoryError } from "./storyScript";
import stageOneScript from "../../../docs/assets/story/stage-01/ステージ1_99.txt?raw";
import stageOneBoards from "../../../docs/assets/story/stage-01/ステージ1_99.boards.json?raw";

export const STORY_STAGES = [
  {
    id: "stage-01",
    title: "1.駅長就任！",
    scriptFile: "ステージ1_99.txt",
    boardsFile: "ステージ1_99.boards.json",
    scriptSource: stageOneScript,
    boardsSource: stageOneBoards,
    ...STORY_ASSETS,
  },
] as const satisfies readonly StoryStage[];

/** ステージ1つ分の登録内容（表示名・台本・盤面と、台本に書かれた名前に対応する素材）。 */
export interface StoryStage {
  id: string;
  title: string;
  scriptFile: string;
  boardsFile: string;
  scriptSource: string;
  boardsSource: string;
  backgrounds: Readonly<Record<string, string>>;
  portraits: Readonly<Record<string, string>>;
  bgm: Readonly<Record<string, string>>;
}

export interface LoadedStoryStage {
  commands: StoryCommand[];
  /** 盤面ID → 初期配置の状態。 */
  boards: Record<string, GameState>;
  /** 1件でもあれば、ステージを開始しない。 */
  errors: StoryError[];
}

/** 台本の名前とIDを、登録した素材と各時点の練習盤面に照合する。 */
function checkReferences(stage: StoryStage, commands: StoryCommand[], boards: Record<string, GameState>): StoryError[] {
  const errors: StoryError[] = [];
  /** 直前の場面より後に表示した盤面。 */
  let board: GameState | null = null;
  for (const command of commands) {
    const report = (reason: string) => errors.push({ file: stage.scriptFile, line: command.line, reason });
    switch (command.type) {
      case "scene":
        board = null;
        if (!Object.hasOwn(stage.backgrounds, command.name)) report(`背景が登録されていません：${command.name}`);
        break;
      case "enter":
      case "exit":
        if (!Object.hasOwn(stage.portraits, command.name)) report(`立ち絵が登録されていません：${command.name}`);
        break;
      case "bgmPlay":
        if (!Object.hasOwn(stage.bgm, command.track)) report(`音源が登録されていません：${command.track}`);
        break;
      case "boardShow":
        board = Object.hasOwn(boards, command.boardId) ? boards[command.boardId]! : null;
        if (!board) report(`練習盤面がありません：${command.boardId}`);
        break;
      case "awaitReach":
      case "awaitStop":
        if (!board) {
          report("盤面表示より前に盤面操作があります");
          break;
        }
        if (!Object.hasOwn(board.trains, command.trainId)) report(`列車がありません：${command.trainId}`);
        if (command.type === "awaitReach" && !Object.hasOwn(board.board.nodes, command.blockId)) {
          report(`マスがありません：${command.blockId}`);
        }
        break;
    }
  }
  return errors;
}

export function loadStoryStage(stage: StoryStage): LoadedStoryStage {
  const script = parseStoryScript(stage.scriptSource, stage.scriptFile);
  const practice = parsePracticeBoards(stage.boardsSource, stage.boardsFile);
  return {
    commands: script.commands,
    boards: practice.boards,
    errors: [...script.errors, ...practice.errors, ...checkReferences(stage, script.commands, practice.boards)],
  };
}
