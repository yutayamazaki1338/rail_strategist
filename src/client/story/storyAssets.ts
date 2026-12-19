/**
 * ストーリーの共通素材の登録と解決（docs/23）。
 * shared/ に置いたファイルはビルド時に取り込まれ、拡張子を除いたファイル名で参照できる。
 */

import { allCommands, type StoryCommand } from "./storyScript";

/** 参照名 → 配信用URL。 */
export type AssetTable = Readonly<Record<string, string>>;

export interface StoryAssets {
  backgrounds: AssetTable;
  portraits: AssetTable;
  bgm: AssetTable;
}

/** パス → URL の一覧から、参照名の対応表を作る。同じ参照名が重複する場合はエラーにする。 */
export function buildAssetTable(kind: string, modules: Readonly<Record<string, string>>): AssetTable {
  const byName = new Map<string, string[]>();
  for (const path of Object.keys(modules)) {
    const name = path.slice(path.lastIndexOf("/") + 1).replace(/\.[^.]*$/, "");
    byName.set(name, [...(byName.get(name) ?? []), path]);
  }
  return Object.fromEntries(
    [...byName].map(([name, paths]) => {
      if (paths.length > 1) throw new Error(`${kind}の素材名が重複しています：${name}（${paths.join("、")}）`);
      return [name, modules[paths[0]!]!];
    }),
  );
}

// import.meta.glob の引数は静的な文字列で書く必要がある
export const STORY_ASSETS: StoryAssets = {
  backgrounds: buildAssetTable(
    "背景",
    import.meta.glob<string>("../../../docs/assets/story/shared/backgrounds/*.png", {
      eager: true,
      query: "?url",
      import: "default",
    }),
  ),
  portraits: buildAssetTable(
    "立ち絵",
    import.meta.glob<string>("../../../docs/assets/story/shared/portraits/*.png", {
      eager: true,
      query: "?url",
      import: "default",
    }),
  ),
  bgm: buildAssetTable(
    "BGM",
    import.meta.glob<string>("../../../docs/assets/story/shared/bgm/*.mp3", {
      eager: true,
      query: "?url",
      import: "default",
    }),
  ),
};

/** 台本で指定される背景と立ち絵のURL（全分岐が対象、重複なし）。未登録の名前は含めない。 */
export function collectStageImageUrls(
  commands: readonly StoryCommand[],
  assets: Pick<StoryAssets, "backgrounds" | "portraits">,
): string[] {
  const urls = new Set<string>();
  for (const command of allCommands(commands)) {
    const table = command.type === "scene" ? assets.backgrounds : command.type === "enter" ? assets.portraits : null;
    if (table && "name" in command && Object.hasOwn(table, command.name)) urls.add(table[command.name]!);
  }
  return [...urls];
}
