/**
 * 台本の進行（docs/20 4章・5章、docs/24 4章）。条件分岐と再試行は docs/20 4.2節。描画・音声・盤面に依存しない純粋な関数。
 * 演出・BGM・盤面表示は記載順にまとめて処理し、台詞／ナレーション、盤面の操作条件・条件分岐、再試行の指示、チェックポイントの保存と復帰、台本の終端のいずれかで止まる。
 * 盤面の状態はここでは持たず、「どの盤面を表示しているか」だけを持つ。同じ表示の間は呼び出し側が同じ盤面を使い続ける。
 */

import type { PassengerCollection } from "../../shared/types/passenger";
import { getTotalPassengers } from "../../shared/types/passenger";
import type { StageSide, StoryCommand, StoryCondition, StoryOperator } from "./storyScript";

export type { StoryCondition };

/** 操作区間内の1条件の達成状況。 */
export interface OperationItem {
  condition: StoryCondition;
  done: boolean;
  /** 区間内で回収した人数（乗客回収の条件だけが増える）。 */
  collected: number;
}

/** 1つの操作区間。単独の条件は、1件だけの AND として扱う。 */
export interface Operation {
  operator: StoryOperator;
  items: OperationItem[];
}

type BranchCommand = Extract<StoryCommand, { type: "branch" }>;

/** 条件分岐の監視中の状態。candidates は command.branches と同じ順で、達成状況は互いに独立。 */
export interface Choice {
  command: BranchCommand;
  candidates: Operation[];
}

export interface StoryProgress {
  commands: readonly StoryCommand[];
  /** 次に処理する命令の位置。 */
  cursor: number;
  /** 現在の場面名。 */
  scene: string | null;
  /** 左右に登場している人物。 */
  stage: Record<StageSide, string | null>;
  /** 表示中の台詞（speaker が null はナレーション）。 */
  line: { speaker: string | null; text: string; line: number } | null;
  /** 表示中の練習盤面。generation は盤面表示・再試行のたびに増え、同じ値の間は盤面と操作状態を引き継ぐ。 */
  board: { boardId: string; generation: number } | null;
  /** 再生中のBGM。session は停止後の再生や曲の切り替え・再試行で増え、同じ値の間は再生位置を保つ。 */
  bgm: { track: string; loop: boolean; session: number } | null;
  /**
   * retry は再試行を選ぶ状態。checkpoint と restore は呼び出し側が盤面を保存・復元するまで止まる内部の境界で、
   * それぞれ continueStory と restoreStory で先へ進める。
   */
  mode: "dialogue" | "operation" | "retry" | "checkpoint" | "restore" | "cleared";
  /** 達成を待っている操作区間（mode が operation のとき）。 */
  operation: Operation | null;
  /** 監視中の条件分岐（mode が operation で、operation がないとき）。 */
  choice: Choice | null;
  /** 直近の条件分岐に入る直前の台本の状態。再試行で戻る先。 */
  retryPoint: StoryProgress | null;
  /** 盤面の世代とBGMの再生区間に使う通し番号。再試行でも巻き戻さない。 */
  serial: number;
  /** 処理済みの通知。同じ通知では二重に進めない。 */
  handled: readonly string[];
}

/** 盤面からの通知。key は通知ごとに一意。generation を指定すると、表示中の盤面の通知だけを受け付ける。 */
export type StoryEvent = { generation?: number } & (
  | { kind: "orderAccepted"; key: string; trainId: string; motion: "go" | "stop" }
  | {
      kind: "turnResolved";
      key: string;
      moves: Record<string, { from: string | null; to: string | null }>;
      /** このターンの実回収の記録。 */
      collections: readonly Pick<PassengerCollection, "stationId" | "collected">[];
    }
);

function toOperation(operator: StoryOperator, conditions: readonly StoryCondition[]): Operation {
  return { operator, items: conditions.map((condition) => ({ condition, done: false, collected: 0 })) };
}

function advance(state: StoryProgress): StoryProgress {
  const next: StoryProgress = { ...state, stage: { ...state.stage }, line: null, operation: null, choice: null };
  while (next.cursor < next.commands.length) {
    const command = next.commands[next.cursor++]!;
    switch (command.type) {
      case "scene":
        next.scene = command.name;
        next.stage = { left: null, right: null };
        next.board = null;
        break;
      case "enter":
      case "exit":
        for (const side of ["left", "right"] as const) {
          if (next.stage[side] === command.name) next.stage[side] = null;
        }
        if (command.type === "enter") next.stage[command.side] = command.name;
        break;
      case "bgmPlay": {
        const session = next.bgm?.track === command.track ? next.bgm.session : ++next.serial;
        next.bgm = { track: command.track, loop: command.loop, session };
        break;
      }
      case "bgmStop":
        next.bgm = null;
        break;
      case "boardShow":
        next.board = { boardId: command.boardId, generation: ++next.serial };
        break;
      case "speech":
        next.line = { speaker: command.speaker, text: command.text, line: command.line };
        next.mode = "dialogue";
        return next;
      case "narration":
        next.line = { speaker: null, text: command.text, line: command.line };
        next.mode = "dialogue";
        return next;
      case "awaitReach":
      case "awaitStop":
      case "awaitCollect":
      case "awaitGo":
      case "awaitGroup": {
        const group = command.type === "awaitGroup" ? command : { operator: "AND" as const, conditions: [command] };
        next.operation = toOperation(group.operator, group.conditions);
        next.mode = "operation";
        return next;
      }
      case "branch":
        next.retryPoint = { ...next, cursor: next.cursor - 1, stage: { ...next.stage }, retryPoint: null };
        next.choice = { command, candidates: command.branches.map((b) => toOperation(b.operator, b.conditions)) };
        next.mode = "operation";
        return next;
      case "retry":
        next.mode = "retry";
        return next;
      case "checkpoint":
      case "restore":
        next.mode = command.type;
        return next;
    }
  }
  next.mode = "cleared";
  next.bgm = null;
  return next;
}

export function startStory(commands: readonly StoryCommand[]): StoryProgress {
  return advance({
    commands,
    cursor: 0,
    scene: null,
    stage: { left: null, right: null },
    line: null,
    board: null,
    bgm: null,
    mode: "dialogue",
    operation: null,
    choice: null,
    retryPoint: null,
    serial: 0,
    handled: [],
  });
}

/** 台詞を1つ読み進める。会話待ちでなければ何もしない。 */
export function nextLine(state: StoryProgress): StoryProgress {
  return state.mode === "dialogue" ? advance(state) : state;
}

/** 通知を1条件に反映する。達成した条件は、後の操作で状態が変わっても取り消さない。 */
function apply(item: OperationItem, event: StoryEvent): OperationItem {
  const { condition } = item;
  if (item.done) return item;
  if (condition.type === "awaitStop" || condition.type === "awaitGo") {
    const motion = condition.type === "awaitStop" ? "stop" : "go";
    const done = event.kind === "orderAccepted" && event.trainId === condition.trainId && event.motion === motion;
    return done ? { ...item, done } : item;
  }
  if (event.kind !== "turnResolved") return item;
  if (condition.type === "awaitCollect") {
    const collected = event.collections
      .filter((c) => c.stationId === condition.stationId)
      .reduce((sum, c) => sum + getTotalPassengers(c.collected), item.collected);
    return { ...item, collected, done: collected >= condition.count };
  }
  // 実際の移動で対象マスへ入った場合だけ達成とする（初期配置の位置の確認では達成しない）
  const move = event.moves[condition.trainId];
  const done = !!move && move.from !== condition.blockId && move.to === condition.blockId;
  return done ? { ...item, done } : item;
}

function applyOperation({ operator, items }: Operation, event: StoryEvent): Operation {
  return { operator, items: items.map((item) => apply(item, event)) };
}

function isComplete({ operator, items }: Operation): boolean {
  return operator === "AND" ? items.every((i) => i.done) : items.some((i) => i.done);
}

/**
 * 盤面の通知を反映する。操作区間の条件が成立したら、次の台詞・操作区間まで進める。
 * 条件分岐では全候補に反映してから、記述順で最初に成立した分岐の実行部を、続きの前に差し込んで実行する。
 */
export function notifyStory(state: StoryProgress, event: StoryEvent): StoryProgress {
  if (state.mode !== "operation" || state.handled.includes(event.key)) return state;
  if (event.generation !== undefined && event.generation !== state.board?.generation) return state;
  const handled = [...state.handled, event.key];
  const { operation, choice, commands, cursor } = state;
  if (choice) {
    const candidates = choice.candidates.map((candidate) => applyOperation(candidate, event));
    const at = candidates.findIndex(isComplete);
    if (at < 0) return { ...state, handled, choice: { ...choice, candidates } };
    const body = choice.command.branches[at]!.commands;
    return advance({ ...state, handled, commands: [...commands.slice(0, cursor), ...body, ...commands.slice(cursor)] });
  }
  if (!operation) return state;
  const next = applyOperation(operation, event);
  return isComplete(next) ? advance({ ...state, handled }) : { ...state, handled, operation: next };
}

/** 保存・復帰の境界で止まっているチェックポイントのID。境界でなければ null。 */
export function checkpointIdOf({ commands, cursor }: StoryProgress): string | null {
  const command = commands[cursor - 1];
  return command?.type === "checkpoint" || command?.type === "restore" ? command.id : null;
}

/** チェックポイントの状態を保存した後に、次の行へ進む。 */
export function continueStory(state: StoryProgress): StoryProgress {
  return state.mode === "checkpoint" ? advance(state) : state;
}

/**
 * 指定されたチェックポイントで保存した進行（mode が checkpoint の状態）へ戻り、保存した行の直後から進める。
 * 命令列・カーソル・演出は保存時のものに戻し、盤面とBGMは新しい世代にする。
 */
export function restoreStory(state: StoryProgress, saved: StoryProgress): StoryProgress {
  if (state.mode !== "restore" || saved.mode !== "checkpoint" || checkpointIdOf(saved) !== checkpointIdOf(state)) return state;
  return advance(renew(saved, state));
}

/** 戻り先の進行に、盤面とBGMの新しい世代を割り当てる。通し番号と処理済みの通知は巻き戻さない。 */
function renew(point: StoryProgress, current: StoryProgress): StoryProgress {
  let { serial } = current;
  const board = point.board && { ...point.board, generation: ++serial };
  const bgm = point.bgm && { ...point.bgm, session: ++serial };
  return { ...point, board, bgm, serial, handled: current.handled };
}

/** 直近の条件分岐の開始時点へ戻り、全条件を未達成から監視し直す。盤面とBGMは新しい世代にする。 */
export function retryOperation(state: StoryProgress): StoryProgress {
  const point = state.retryPoint;
  if (state.mode !== "retry" || !point) return state;
  return advance(renew(point, state));
}
