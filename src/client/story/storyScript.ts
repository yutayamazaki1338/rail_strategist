/**
 * ストーリー台本（UTF-8の.txt）の解析（docs/20 4章）。条件分岐と再試行の文法は 4.2節。
 * 1行に台詞・ナレーション・演出・盤面表示・盤面操作・操作条件グループの開始や終了・条件分岐の指示のいずれか1つを書く。空行は読み飛ばし、LF と CRLF を受け付ける。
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

/** IF / ELSEIF の1分岐。line はその指示の行番号。 */
export interface StoryBranch {
  line: number;
  operator: StoryOperator;
  conditions: StoryCondition[];
  /** 条件が成立したときに実行する命令。 */
  commands: StoryCommand[];
}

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
  | { type: "awaitGroup"; operator: StoryOperator; conditions: StoryCondition[] }
  /** 条件分岐。line は @IF の行。branches は記述順（IF、ELSEIF…）。 */
  | { type: "branch"; branches: StoryBranch[] }
  /** 操作区間の再試行。分岐の実行部の末尾にだけ置ける。 */
  | { type: "retry" }
  /** 名前付きチェックポイントの保存（docs/20 4.3節）。台本の直下にだけ置ける。name は説明用。 */
  | { type: "checkpoint"; id: string; name: string }
  /** チェックポイントへの復帰。分岐の実行部の末尾にだけ置ける。 */
  | { type: "restore"; id: string };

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

/** グループ・分岐の区切りの行。命令にはせず、まとめるときに使う。 */
type Marker =
  | { type: "groupStart"; operator: StoryOperator }
  | { type: "groupEnd" }
  /** operator は省略されたら null。 */
  | { type: "if" | "elseif"; operator: StoryOperator | null }
  | { type: "then" }
  | { type: "endif" };

const GROUP_START = "@盤面操作開始";

/** `@` で始まる指示を命令にする。解析できなければ理由の文字列。 */
function parseDirective(text: string): StoryCommandBody | Marker | string {
  const [head = "", ...args] = text.split(/\s+/);
  switch (head) {
    case "@チェックポイント": {
      // 名前は空白を含められるので、名前= 以降をすべて名前とする
      const v = /^\S+\s+ID=(\S+)\s+名前=(.+)$/.exec(text);
      return v
        ? { type: "checkpoint", id: v[1]!, name: v[2]! }
        : "@チェックポイント は ID=<識別子> 名前=<表示名> を指定します";
    }
    case "@チェックポイントへ戻る": {
      const v = readArgs(args, ["ID"]);
      return typeof v === "string" ? v : { type: "restore", id: v["ID"]! };
    }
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
    case "@IF":
    case "@ELSEIF": {
      const type = head === "@IF" ? "if" : "elseif";
      if (args.length === 0) return { type, operator: null };
      const v = readArgs(args, ["条件"]);
      if (typeof v === "string") return v;
      const operator = v["条件"];
      return operator === "AND" || operator === "OR" ? { type, operator } : "条件 は「AND」か「OR」を指定します";
    }
    case "@THEN":
      return args.length === 0 ? { type: "then" } : "@THEN に引数は指定できません";
    case "@ENDIF":
      return args.length === 0 ? { type: "endif" } : "@ENDIF に引数は指定できません";
    case "@操作区間再試行":
      return args.length === 0 ? { type: "retry" } : "@操作区間再試行 に引数は指定できません";
    default:
      return `未定義の指示です：${head}`;
  }
}

function parseLine(text: string): StoryCommandBody | Marker | string {
  if (text.startsWith("@")) return parseDirective(text);
  const speech = /^([^「]+)「(.*)」$/.exec(text);
  if (!speech) return "台詞は「話者名「台詞」」、指示は「@」で始めて記述します";
  const speaker = speech[1]!.trim();
  return speaker === NARRATOR
    ? { type: "narration", text: speech[2]! }
    : { type: "speech", speaker, text: speech[2]! };
}

/** 分岐の実行部の末尾にだけ置ける命令と、その指示名。そこで実行部を終え、後続の共通命令へ合流しない。 */
const TERMINALS: Partial<Record<StoryCommand["type"], string>> = {
  retry: "@操作区間再試行",
  restore: "@チェックポイントへ戻る",
};

export function isTerminal(command: StoryCommand | undefined): boolean {
  return !!command && command.type in TERMINALS;
}

function isCondition(body: StoryCommandBody): body is StoryConditionBody {
  return body.type === "awaitReach" || body.type === "awaitStop" || body.type === "awaitCollect" || body.type === "awaitGo";
}

/** 分岐の中も含めて、すべての命令を記述順に並べる。 */
export function allCommands(commands: readonly StoryCommand[]): StoryCommand[] {
  return commands.flatMap((command) =>
    command.type === "branch" ? [command, ...command.branches.flatMap((b) => allCommands(b.commands))] : [command],
  );
}

/** 終了を待っている操作条件グループ。 */
interface OpenGroup {
  operator: StoryOperator;
  line: number;
  conditions: StoryCondition[];
  /** 誤りがあり、命令にしない。 */
  broken: boolean;
}

/** 終了を待っている条件分岐。 */
interface OpenBranch {
  line: number;
  branches: StoryBranch[];
  /** 今の節。operator は指定がなければ null。 */
  clause: { line: number; operator: StoryOperator | null; conditions: StoryCondition[]; commands: StoryCommand[] };
  /** 今の節の @THEN を読んだか。 */
  inBody: boolean;
  /** 入れ子にした（拒否した）@IF の残り数。 */
  nested: number;
  broken: boolean;
}

const newClause = (line: number, operator: StoryOperator | null): OpenBranch["clause"] => ({
  line,
  operator,
  conditions: [],
  commands: [],
});

export function parseStoryScript(source: string, file: string): StoryScript {
  const commands: StoryCommand[] = [];
  const errors: StoryError[] = [];
  let group: OpenGroup | null = null;
  let block: OpenBranch | null = null;

  const fail = (line: number, reason: string) => {
    errors.push({ file, line, reason });
    if (group) group.broken = true;
    if (block) block.broken = true;
  };

  /** 命令を、今いる場所（分岐の条件部・実行部、または台本の直下）に置く。 */
  const place = (command: StoryCommand) => {
    const { line } = command;
    const misplaced = (terminal: StoryCommand) => fail(line, `${TERMINALS[terminal.type]} は分岐の実行部の末尾にだけ書けます`);
    if (!block) {
      if (isTerminal(command)) return misplaced(command);
      commands.push(command);
    } else if (!block.inBody) {
      if (isCondition(command)) block.clause.conditions.push(command);
      else fail(line, "@IF / @ELSEIF の条件部には @盤面操作 の条件だけを書けます");
    } else if (isTerminal(block.clause.commands.at(-1))) {
      misplaced(block.clause.commands.at(-1)!);
    } else if (command.type === "checkpoint") {
      fail(line, "@チェックポイント は分岐の中に書けません");
    } else {
      block.clause.commands.push(command);
    }
  };

  const closeUnfinishedGroup = () => {
    if (!group) return;
    const { line } = group;
    group = null;
    fail(line, "操作条件グループが終了していません");
  };

  /** 今の節を検証して、分岐に加える。 */
  const closeClause = (current: OpenBranch) => {
    const { line, operator, conditions, commands: body } = current.clause;
    if (!current.inBody) fail(line, "@THEN がありません");
    else if (conditions.length === 0) fail(line, "分岐の条件がありません");
    else if (conditions.length > 1 && !operator) fail(line, "条件が2件以上の場合は 条件=AND か 条件=OR を指定します");
    current.branches.push({ line, operator: operator ?? "AND", conditions, commands: body });
  };

  source
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .forEach((raw, index) => {
      const text = raw.trim();
      if (text === "") return;
      const line = index + 1;
      const parsed = parseLine(text);
      const head = text.split(/\s+/)[0];

      if (block && block.nested > 0) {
        if (head === "@IF") block.nested++;
        else if (head === "@ENDIF") block.nested--;
        return;
      }

      if (typeof parsed === "string") {
        fail(line, parsed);
        // 開始行の引数だけが誤っている場合に、対応する終了まで別のエラーにしない
        if (!group && head === GROUP_START) group = { operator: "AND", line, conditions: [], broken: true };
        if (!block && head === "@IF") {
          block = { line, branches: [], clause: newClause(line, "AND"), inBody: false, nested: 0, broken: true };
        }
        return;
      }

      switch (parsed.type) {
        case "groupStart":
          if (group) return fail(line, "操作条件グループは入れ子にできません");
          if (block && !block.inBody) return fail(line, "@IF / @ELSEIF の条件部には操作条件グループを書けません");
          group = { operator: parsed.operator, line, conditions: [], broken: false };
          return;
        case "groupEnd": {
          if (!group) return fail(line, "対応する開始がない @盤面操作終了 です");
          const { operator, conditions, broken, line: start } = group;
          group = null;
          if (broken) return;
          if (conditions.length < 2) return fail(start, "操作条件グループには2件以上の条件が必要です");
          return place({ type: "awaitGroup", operator, conditions, line: start });
        }
        case "if":
          closeUnfinishedGroup();
          if (block) {
            block.nested++;
            return fail(line, "@IF は入れ子にできません");
          }
          block = { line, branches: [], clause: newClause(line, parsed.operator), inBody: false, nested: 0, broken: false };
          return;
        case "then":
          closeUnfinishedGroup();
          if (!block) return fail(line, "対応する @IF がない @THEN です");
          if (block.inBody) return fail(line, "@THEN が重複しています");
          block.inBody = true;
          return;
        case "elseif":
          closeUnfinishedGroup();
          if (!block) return fail(line, "対応する @IF がない @ELSEIF です");
          closeClause(block);
          block.clause = newClause(line, parsed.operator);
          block.inBody = false;
          return;
        case "endif": {
          closeUnfinishedGroup();
          if (!block) return fail(line, "対応する @IF がない @ENDIF です");
          closeClause(block);
          if (block.branches.length < 2) fail(block.line, "@IF には1件以上の @ELSEIF が必要です");
          const done: OpenBranch = block;
          block = null;
          if (!done.broken) commands.push({ type: "branch", branches: done.branches, line: done.line });
          return;
        }
        default:
          if (!group) return place({ ...parsed, line });
          if (isCondition(parsed)) group.conditions.push({ ...parsed, line });
          else fail(line, "操作条件グループには @盤面操作 の条件だけを書けます");
      }
    });
  // forEach 内の代入は型の絞り込みに反映されないため、ここで型を指定して読む
  const openGroup = group as OpenGroup | null;
  if (openGroup) errors.push({ file, line: openGroup.line, reason: "操作条件グループが終了していません" });
  const openBlock = block as OpenBranch | null;
  if (openBlock) errors.push({ file, line: openBlock.line, reason: "@IF が @ENDIF で終了していません" });
  return { commands, errors };
}
