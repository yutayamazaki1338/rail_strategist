import type { GameState } from "../../shared/types/game";
import { parsePracticeBoards, type PracticeSpawnEvent } from "./practiceBoard";
import { STORY_ASSETS } from "./storyAssets";
import { parseStoryScript, type StoryCommand, type StoryCondition, type StoryError } from "./storyScript";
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
  /** 盤面ID → 出現イベント。 */
  events: Record<string, PracticeSpawnEvent[]>;
  /** 1件でもあれば、ステージを開始しない。 */
  errors: StoryError[];
}

/** 台本の名前とIDを、登録した素材と各時点の練習盤面に照合する。 */
function checkReferences(
  stage: StoryStage,
  commands: StoryCommand[],
  boards: Record<string, GameState>,
  events: Record<string, PracticeSpawnEvent[]>,
): StoryError[] {
  const errors: StoryError[] = [];
  /** 直前の場面より後に表示した盤面。trainIds は初期配置と出現予定の列車。 */
  let shown: { state: GameState; trainIds: Set<string> } | null = null;
  const report = (line: number, reason: string) => errors.push({ file: stage.scriptFile, line, reason });
  const checkCondition = (condition: StoryCondition) => {
    const { line } = condition;
    if (!shown) return report(line, "盤面表示より前に盤面操作があります");
    const { board } = shown.state;
    if (condition.type === "awaitCollect") {
      if (!Object.hasOwn(board.stations, condition.stationId)) report(line, `駅がありません：${condition.stationId}`);
      return;
    }
    if (!shown.trainIds.has(condition.trainId)) report(line, `列車がありません：${condition.trainId}`);
    if (condition.type === "awaitReach" && !Object.hasOwn(board.nodes, condition.blockId)) {
      report(line, `マスがありません：${condition.blockId}`);
    }
  };
  for (const command of commands) {
    switch (command.type) {
      case "scene":
        shown = null;
        if (!Object.hasOwn(stage.backgrounds, command.name)) report(command.line, `背景が登録されていません：${command.name}`);
        break;
      case "enter":
      case "exit":
        if (!Object.hasOwn(stage.portraits, command.name)) report(command.line, `立ち絵が登録されていません：${command.name}`);
        break;
      case "bgmPlay":
        if (!Object.hasOwn(stage.bgm, command.track)) report(command.line, `音源が登録されていません：${command.track}`);
        break;
      case "boardShow": {
        const state = Object.hasOwn(boards, command.boardId) ? boards[command.boardId]! : null;
        shown = state && {
          state,
          trainIds: new Set([...Object.keys(state.trains), ...(events[command.boardId] ?? []).map((e) => e.train.id)]),
        };
        if (!state) report(command.line, `練習盤面がありません：${command.boardId}`);
        break;
      }
      case "awaitReach":
      case "awaitStop":
      case "awaitCollect":
      case "awaitGo":
        checkCondition(command);
        break;
      case "awaitGroup":
        command.conditions.forEach(checkCondition);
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
    events: practice.events,
    errors: [
      ...script.errors,
      ...practice.errors,
      ...checkReferences(stage, script.commands, practice.boards, practice.events),
    ],
  };
}
