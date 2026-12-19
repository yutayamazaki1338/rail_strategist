import type { GameState } from "../../shared/types/game";
import { parsePracticeBoards, type PracticeSpawnEvent } from "./practiceBoard";
import { STORY_ASSETS } from "./storyAssets";
import { isTerminal, parseStoryScript, type StoryCommand, type StoryCondition, type StoryError } from "./storyScript";
import stageOneScript from "../../../docs/assets/story/stage-01/ステージ1_99.txt?raw";
import stageOneBoards from "../../../docs/assets/story/stage-01/ステージ1_99.boards.json?raw";
import stageTwoScript from "../../../docs/assets/story/stage-02/ステージ2.txt?raw";
import stageTwoBoards from "../../../docs/assets/story/stage-02/ステージ2.boards.json?raw";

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
  {
    id: "stage-02",
    title: "2.初めての客",
    scriptFile: "ステージ2.txt",
    boardsFile: "ステージ2.boards.json",
    scriptSource: stageTwoScript,
    boardsSource: stageTwoBoards,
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

/** 直前の場面より後に表示した盤面。trainIds は初期配置と出現予定の列車。 */
interface ShownBoard {
  boardId: string;
  state: GameState;
  trainIds: Set<string>;
}

/** 分岐の経路ごとに表示盤面が異なり、どれを指すか決まらない状態。 */
const AMBIGUOUS = "ambiguous";

type BoardContext = ShownBoard | null | typeof AMBIGUOUS;

/** 台本の名前とIDを、登録した素材と各時点の練習盤面に照合する。条件分岐はすべての経路を辿る。 */
function checkReferences(
  stage: StoryStage,
  commands: StoryCommand[],
  boards: Record<string, GameState>,
  events: Record<string, PracticeSpawnEvent[]>,
): StoryError[] {
  const errors: StoryError[] = [];
  const report = (line: number, reason: string) => errors.push({ file: stage.scriptFile, line, reason });

  /** 盤面操作の前提となる盤面がなければ理由を報告する。 */
  const requireBoard = (line: number, shown: BoardContext): ShownBoard | null => {
    if (shown === AMBIGUOUS) report(line, "分岐で表示する盤面が異なるため、先に @盤面表示 が必要です");
    else if (!shown) report(line, "盤面表示より前に盤面操作があります");
    else return shown;
    return null;
  };

  const checkCondition = (condition: StoryCondition, shown: ShownBoard) => {
    const { line } = condition;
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

  const checkConditions = (line: number, conditions: StoryCondition[], shown: BoardContext) => {
    const board = requireBoard(line, shown);
    if (board) conditions.forEach((condition) => checkCondition(condition, board));
  };

  /** ここまでに保存命令があったチェックポイントのID。 */
  const checkpoints = new Set<string>();

  /** 命令列を順に照合し、終わった時点の表示盤面を返す。 */
  const walk = (list: StoryCommand[], start: BoardContext): BoardContext => {
    let shown = start;
    for (const command of list) {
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
          const { boardId } = command;
          const state = Object.hasOwn(boards, boardId) ? boards[boardId]! : null;
          shown = state && {
            boardId,
            state,
            trainIds: new Set([...Object.keys(state.trains), ...(events[boardId] ?? []).map((e) => e.train.id)]),
          };
          if (!state) report(command.line, `練習盤面がありません：${boardId}`);
          break;
        }
        case "awaitReach":
        case "awaitStop":
        case "awaitCollect":
        case "awaitGo":
          checkConditions(command.line, [command], shown);
          break;
        case "awaitGroup":
          checkConditions(command.line, command.conditions, shown);
          break;
        case "checkpoint":
          if (checkpoints.has(command.id)) report(command.line, `チェックポイントIDが重複しています：${command.id}`);
          if (shown === AMBIGUOUS || !shown) report(command.line, "チェックポイントは練習盤面の表示後に保存します");
          checkpoints.add(command.id);
          break;
        case "restore":
          if (!checkpoints.has(command.id)) report(command.line, `保存していないチェックポイントです：${command.id}`);
          break;
        case "branch": {
          /** 分岐の後に合流する経路の表示盤面。再試行・チェックポイント復帰で終わる経路は合流しない。 */
          const ends: BoardContext[] = [];
          for (const branch of command.branches) {
            checkConditions(branch.line, branch.conditions, shown);
            const end = walk(branch.commands, shown);
            if (!isTerminal(branch.commands.at(-1))) ends.push(end);
          }
          const idOf = (context: BoardContext) => (context === AMBIGUOUS ? AMBIGUOUS : (context?.boardId ?? null));
          if (ends.length > 0) shown = ends.every((end) => idOf(end) === idOf(ends[0]!)) ? ends[0]! : AMBIGUOUS;
          break;
        }
      }
    }
    return shown;
  };

  walk(commands, null);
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
