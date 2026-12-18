/**
 * 台本の進行（docs/20 4章・5章）。描画・音声・盤面に依存しない純粋な関数。
 * 演出・BGM・盤面表示は記載順にまとめて処理し、台詞／ナレーション、盤面の操作条件、台本の終端のいずれかで止まる。
 * 盤面の状態はここでは持たず、「どの盤面を表示しているか」だけを持つ。同じ表示の間は呼び出し側が同じ盤面を使い続ける。
 */

import type { StageSide, StoryCommand } from "./storyScript";

export type StoryCondition = Extract<StoryCommand, { type: "awaitReach" | "awaitStop" }>;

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
  boardCount: number;
  /** 再生中のBGM。session は停止後の再生や曲の切り替えで増え、同じ値の間は再生位置を保つ。 */
  bgm: { track: string; loop: boolean; session: number } | null;
  bgmCount: number;
  mode: "dialogue" | "operation" | "cleared";
  /** 達成を待っている操作条件（mode が operation のとき）。 */
  condition: StoryCondition | null;
  /** 処理済みの通知。同じ通知では二重に進めない。 */
  handled: readonly string[];
}

/** 盤面からの通知。key は通知ごとに一意。 */
export type StoryEvent =
  | { kind: "orderAccepted"; key: string; trainId: string; motion: "go" | "stop" }
  | { kind: "turnResolved"; key: string; moves: Record<string, { from: string | null; to: string | null }> };

function advance(state: StoryProgress): StoryProgress {
  const next: StoryProgress = { ...state, stage: { ...state.stage }, line: null, condition: null };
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
        const session = next.bgm?.track === command.track ? next.bgm.session : ++next.bgmCount;
        next.bgm = { track: command.track, loop: command.loop, session };
        break;
      }
      case "bgmStop":
        next.bgm = null;
        break;
      case "boardShow":
        next.board = { boardId: command.boardId, generation: ++next.boardCount };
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
        next.condition = command;
        next.mode = "operation";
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
    boardCount: 0,
    bgm: null,
    bgmCount: 0,
    mode: "dialogue",
    condition: null,
    handled: [],
  });
}

/** 台詞を1つ読み進める。会話待ちでなければ何もしない。 */
export function nextLine(state: StoryProgress): StoryProgress {
  return state.mode === "dialogue" ? advance(state) : state;
}

function isAchieved(condition: StoryCondition, event: StoryEvent): boolean {
  if (condition.type === "awaitStop") {
    return event.kind === "orderAccepted" && event.trainId === condition.trainId && event.motion === "stop";
  }
  if (event.kind !== "turnResolved") return false;
  // 実際の移動で対象マスへ入った場合だけ達成とする（初期配置の位置の確認では達成しない）
  const move = event.moves[condition.trainId];
  return !!move && move.from !== condition.blockId && move.to === condition.blockId;
}

/** 盤面の通知を反映する。待っている条件を達成したら、次の台詞・操作条件まで進める。 */
export function notifyStory(state: StoryProgress, event: StoryEvent): StoryProgress {
  if (state.mode !== "operation" || !state.condition || state.handled.includes(event.key)) return state;
  const handled = { ...state, handled: [...state.handled, event.key] };
  return isAchieved(state.condition, event) ? advance(handled) : handled;
}
