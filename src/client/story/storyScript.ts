/**
 * ストーリー台本（UTF-8の.txt）の解析（docs/20 4章）。
 * 1行に台詞・ナレーション・演出・盤面表示・盤面操作・操作条件グループの開始や終了のいずれか1つを書く。空行は読み飛ばし、LF と CRLF を受け付ける。
 * 不正な書式や未定義の指示は、対象ファイル・行番号・理由を errors に返す（その行は命令にしない）。
 */

export type StageSide = "left" | "right";

export type StoryOperator = "AND" | "OR";

/** 盤面操作の達成条件。 */
export type StoryConditionBody =
  | { type: "awaitReach"; trainId: string; blockId: string }
  | { type: "awaitStop"; trainId: string }
  | { type: "awaitCollect"; stationId: string; count: number }
  | { type: "awaitGo"; trainId: string };

export type StoryCondition = StoryConditionBody & { line: number };

export type StoryCommandBody =
  | { type: "scene"; name: string }
  | { type: "enter"; side: StageSide; name: string }
  | { type: "exit"; name: string }
  | { type: "speech"; speaker: string; text: string }
  | { type: "narration"; text: string }
  | { type: "bgmPlay"; track: string; loop: boolean }
  | { type: "bgmStop" }
  | { type: "boardShow"; boardId: string }
  | StoryConditionBody
  /** docs/20 4.1節の操作条件グループ。line は開始行。 */
  | { type: "awaitGroup"; operator: StoryOperator; conditions: StoryCondition[] };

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

/** グループの開始・終了の行。命令にはせず、グループにまとめるときに使う。 */
type GroupMarker = { type: "groupStart"; operator: StoryOperator } | { type: "groupEnd" };

const GROUP_START = "@盤面操作開始";

/** `@` で始まる指示を命令にする。解析できなければ理由の文字列。 */
function parseDirective(text: string): StoryCommandBody | GroupMarker | string {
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
      if (kind === "乗客回収") {
        const v = readArgs(rest, ["駅", "人数"]);
        if (typeof v === "string") return v;
        if (!/^[1-9]\d*$/.test(v["人数"]!)) return "人数 は正の整数を指定します";
        return { type: "awaitCollect", stationId: v["駅"]!, count: Number(v["人数"]) };
      }
      if (kind === "進行指示") {
        const v = readArgs(rest, ["列車"]);
        return typeof v === "string" ? v : { type: "awaitGo", trainId: v["列車"]! };
      }
      return `未定義の盤面操作です：${kind ?? "（指定なし）"}`;
    }
    case GROUP_START: {
      const v = readArgs(args, ["条件"]);
      if (typeof v === "string") return v;
      const operator = v["条件"];
      return operator === "AND" || operator === "OR"
        ? { type: "groupStart", operator }
        : "条件 は「AND」か「OR」を指定します";
    }
    case "@盤面操作終了":
      return args.length === 0 ? { type: "groupEnd" } : "@盤面操作終了 に引数は指定できません";
    default:
      return `未定義の指示です：${head}`;
  }
}

function parseLine(text: string): StoryCommandBody | GroupMarker | string {
  if (text.startsWith("@")) return parseDirective(text);
  const speech = /^([^「]+)「(.*)」$/.exec(text);
  if (!speech) return "台詞は「話者名「台詞」」、指示は「@」で始めて記述します";
  const speaker = speech[1]!.trim();
  return speaker === NARRATOR
    ? { type: "narration", text: speech[2]! }
    : { type: "speech", speaker, text: speech[2]! };
}

function isCondition(body: StoryCommandBody): body is StoryConditionBody {
  return body.type === "awaitReach" || body.type === "awaitStop" || body.type === "awaitCollect" || body.type === "awaitGo";
}

export function parseStoryScript(source: string, file: string): StoryScript {
  const commands: StoryCommand[] = [];
  const errors: StoryError[] = [];
  /** 終了を待っているグループ。broken は誤りがあり、命令にしないもの。 */
  let group: { operator: StoryOperator; line: number; conditions: StoryCondition[]; broken: boolean } | null = null;
  source
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .forEach((raw, index) => {
      const text = raw.trim();
      if (text === "") return;
      const line = index + 1;
      const report = (reason: string) => {
        errors.push({ file, line, reason });
        if (group) group.broken = true;
      };
      const parsed = parseLine(text);
      if (typeof parsed === "string") {
        report(parsed);
        // 開始行の引数だけが誤っている場合に、対応する終了まで別のエラーにしない
        if (!group && text.split(/\s+/)[0] === GROUP_START) group = { operator: "AND", line, conditions: [], broken: true };
      } else if (parsed.type === "groupStart") {
        if (group) report("操作条件グループは入れ子にできません");
        else group = { operator: parsed.operator, line, conditions: [], broken: false };
      } else if (parsed.type === "groupEnd") {
        if (!group) return report("対応する開始がない @盤面操作終了 です");
        const { operator, conditions, broken, line: start } = group;
        group = null;
        if (broken) return;
        if (conditions.length < 2) errors.push({ file, line: start, reason: "操作条件グループには2件以上の条件が必要です" });
        else commands.push({ type: "awaitGroup", operator, conditions, line: start });
      } else if (!group) {
        commands.push({ ...parsed, line });
      } else if (isCondition(parsed)) {
        group.conditions.push({ ...parsed, line });
      } else {
        report("操作条件グループには @盤面操作 の条件だけを書けます");
      }
    });
  // forEach 内の代入は型の絞り込みに反映されないため、ここで型を指定して読む
  const open = group as { line: number } | null;
  if (open) errors.push({ file, line: open.line, reason: "操作条件グループが終了していません" });
  return { commands, errors };
}
