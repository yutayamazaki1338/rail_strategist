/**
 * 台本の進行（docs/20 4章・5章、docs/24 4章）。描画・音声・盤面に依存しない純粋な関数。
 * 演出・BGM・盤面表示は記載順にまとめて処理し、台詞／ナレーション、盤面の操作条件、台本の終端のいずれかで止まる。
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
  /** 表示中の練習盤面。generation は盤面表示のたびに増え、同じ値の間は盤面と操作状態を引き継ぐ。 */
  board: { boardId: string; generation: number } | null;
  /** 再生中のBGM。session は停止後の再生や曲の切り替えで増え、同じ値の間は再生位置を保つ。 */
  bgm: { track: string; loop: boolean; session: number } | null;
  mode: "dialogue" | "operation" | "cleared";
  /** 達成を待っている操作区間（mode が operation のとき）。 */
  operation: Operation | null;
  /** 処理済みの通知。同じ通知では二重に進めない。 */
  handled: readonly string[];
}

/** 盤面からの通知。key は通知ごとに一意。 */
export type StoryEvent =
  | { kind: "orderAccepted"; key: string; trainId: string; motion: "go" | "stop" }
  | {
      kind: "turnResolved";
      key: string;
      moves: Record<string, { from: string | null; to: string | null }>;
      /** このターンの実回収の記録。 */
      collections: readonly Pick<PassengerCollection, "stationId" | "collected">[];
    };

function advance(state: StoryProgress): StoryProgress {
  const next: StoryProgress = { ...state, stage: { ...state.stage }, line: null, operation: null };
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
        const session = next.bgm?.track === command.track ? next.bgm.session : next.cursor;
        next.bgm = { track: command.track, loop: command.loop, session };
        break;
      }
      case "bgmStop":
        next.bgm = null;
        break;
      case "boardShow":
        next.board = { boardId: command.boardId, generation: next.cursor };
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
        next.operation = {
          operator: group.operator,
          items: group.conditions.map((condition) => ({ condition, done: false, collected: 0 })),
        };
        next.mode = "operation";
        return next;
      }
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

/** 盤面の通知を反映する。操作区間の条件が成立したら、次の台詞・操作区間まで進める。 */
export function notifyStory(state: StoryProgress, event: StoryEvent): StoryProgress {
  if (state.mode !== "operation" || !state.operation || state.handled.includes(event.key)) return state;
  const handled = [...state.handled, event.key];
  const { operator } = state.operation;
  const items = state.operation.items.map((item) => apply(item, event));
  const complete = operator === "AND" ? items.every((i) => i.done) : items.some((i) => i.done);
  return complete ? advance({ ...state, handled }) : { ...state, handled, operation: { operator, items } };
}
