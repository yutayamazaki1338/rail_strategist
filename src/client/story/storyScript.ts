/**
 * ストーリー台本（UTF-8の.txt）の解析（docs/20 4章）。
 * 1行に台詞・ナレーション・演出・盤面表示・盤面操作のいずれか1つを書く。空行は読み飛ばし、LF と CRLF を受け付ける。
 * 不正な書式や未定義の指示は、対象ファイル・行番号・理由を errors に返す（その行は命令にしない）。
 */

export type StageSide = "left" | "right";

export type StoryCommandBody =
  | { type: "scene"; name: string }
  | { type: "enter"; side: StageSide; name: string }
  | { type: "exit"; name: string }
  | { type: "speech"; speaker: string; text: string }
  | { type: "narration"; text: string }
  | { type: "bgmPlay"; track: string; loop: boolean }
  | { type: "bgmStop" }
  | { type: "boardShow"; boardId: string }
  | { type: "awaitReach"; trainId: string; blockId: string }
  | { type: "awaitStop"; trainId: string };

/** 台本の1命令。line は台本の行番号（1始まり）。 */
export type StoryCommand = StoryCommandBody & { line: number };

export interface StoryError {
  file: string;
  /** 行番号（1始まり）。ファイル全体の問題は 0。 */
  line: number;
  reason: string;
}

export interface StoryScript {
  commands: StoryCommand[];
  errors: StoryError[];
}

const NARRATOR = "ナレ";
const SIDES: Record<string, StageSide> = { 左: "left", 右: "right" };

/** `キー=値` の引数を読む。指定のキーが過不足なくそろわなければ理由を返す。 */
function readArgs(args: string[], keys: string[]): Record<string, string> | string {
  const values: Record<string, string> = {};
  for (const arg of args) {
    const at = arg.indexOf("=");
    const key = at < 0 ? "" : arg.slice(0, at);
    const value = at < 0 ? "" : arg.slice(at + 1);
    if (!keys.includes(key) || value === "" || key in values) return `引数の書式が不正です：${arg}`;
    values[key] = value;
  }
  const missing = keys.filter((key) => !(key in values));
  return missing.length > 0 ? `引数が足りません：${missing.join("、")}` : values;
}

/** `@` で始まる指示を命令にする。解析できなければ理由の文字列。 */
function parseDirective(text: string): StoryCommandBody | string {
  const [head = "", ...args] = text.split(/\s+/);
  switch (head) {
    case "@場面":
      return args.length === 1 ? { type: "scene", name: args[0]! } : "@場面 には場面名を1つ指定します";
    case "@登場": {
      const side = SIDES[args[0] ?? ""];
      return args.length === 2 && side ? { type: "enter", side, name: args[1]! } : "@登場 は「左」か「右」と人物名を指定します";
    }
    case "@退場":
      return args.length === 1 ? { type: "exit", name: args[0]! } : "@退場 には人物名を1つ指定します";
    case "@BGM再生": {
      const v = readArgs(args, ["曲", "ループ"]);
      if (typeof v === "string") return v;
      if (v["ループ"] !== "あり" && v["ループ"] !== "なし") return "ループ は「あり」か「なし」を指定します";
      return { type: "bgmPlay", track: v["曲"]!, loop: v["ループ"] === "あり" };
    }
    case "@BGM停止":
      return args.length === 0 ? { type: "bgmStop" } : "@BGM停止 に引数は指定できません";
    case "@盤面表示": {
      const v = readArgs(args, ["盤面"]);
      return typeof v === "string" ? v : { type: "boardShow", boardId: v["盤面"]! };
    }
    case "@盤面操作": {
      const [kind, ...rest] = args;
      if (kind === "マス到達") {
        const v = readArgs(rest, ["列車", "マス"]);
        return typeof v === "string" ? v : { type: "awaitReach", trainId: v["列車"]!, blockId: v["マス"]! };
      }
      if (kind === "停止指示") {
        const v = readArgs(rest, ["列車"]);
        return typeof v === "string" ? v : { type: "awaitStop", trainId: v["列車"]! };
      }
      return `未定義の盤面操作です：${kind ?? "（指定なし）"}`;
    }
    default:
      return `未定義の指示です：${head}`;
  }
}

function parseLine(text: string): StoryCommandBody | string {
  if (text.startsWith("@")) return parseDirective(text);
  const speech = /^([^「]+)「(.*)」$/.exec(text);
  if (!speech) return "台詞は「話者名「台詞」」、指示は「@」で始めて記述します";
  const speaker = speech[1]!.trim();
  return speaker === NARRATOR
    ? { type: "narration", text: speech[2]! }
    : { type: "speech", speaker, text: speech[2]! };
}

export function parseStoryScript(source: string, file: string): StoryScript {
  const commands: StoryCommand[] = [];
  const errors: StoryError[] = [];
  source
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .forEach((raw, index) => {
      const text = raw.trim();
      if (text === "") return;
      const line = index + 1;
      const parsed = parseLine(text);
      if (typeof parsed === "string") errors.push({ file, line, reason: parsed });
      else commands.push({ ...parsed, line });
    });
  return { commands, errors };
}
