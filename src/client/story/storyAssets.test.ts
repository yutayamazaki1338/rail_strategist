/** ストーリーの共通素材の登録と解決を確認する（docs/23）。 */

import { describe, expect, it } from "vitest";
import { buildAssetTable, collectStageImageUrls, STORY_ASSETS } from "./storyAssets";
import { parseStoryScript } from "./storyScript";
import { STORY_STAGES, loadStoryStage } from "./storyStages";

const EXPECTED = {
  backgrounds: { ext: "png", names: ["アッシュベリーコモンの駅舎", "鉄道信号室"] },
  portraits: { ext: "png", names: ["トーマス・リード", "モリー・フィンチ", "エレノア・ウォード", "レジナルド・ペンバートン"] },
  bgm: {
    ext: "mp3",
    names: [
      "Punctuality_at_Platform_Four",
      "2The_Mannerly_Tussle",
      "3Miscalculation_on_Platform_Four",
      "4Punctual_Panic",
      "5A_Very_Polite_Delay",
    ],
  },
} as const;

describe("共通素材の対応表", () => {
  // 素材は追加されうるので、移行した11件が含まれることを確かめる
  it.each(Object.entries(EXPECTED))("%s をファイル名で解決できる", (kind, { ext, names }) => {
    const table = STORY_ASSETS[kind as keyof typeof EXPECTED];
    for (const name of names) {
      expect(Object.hasOwn(table, name), name).toBe(true);
      expect(decodeURI(table[name]!)).toContain(`shared/${kind}/${name}.${ext}`);
    }
  });

  it("種類ごとに別の名前空間を持つ", () => {
    expect(STORY_ASSETS.backgrounds["トーマス・リード"]).toBeUndefined();
    expect(STORY_ASSETS.portraits["鉄道信号室"]).toBeUndefined();
    expect(STORY_ASSETS.bgm["鉄道信号室"]).toBeUndefined();
  });

  it("最後の拡張子だけを除いた名前にする", () => {
    expect(buildAssetTable("BGM", { "x/Ab.c_1.mp3": "url" })).toEqual({ "Ab.c_1": "url" });
  });

  it("同じ参照名の重複を、名前と候補パスを示して拒否する", () => {
    expect(() => buildAssetTable("背景", { "a/海.png": "1", "b/海.png": "2" })).toThrow(
      "背景の素材名が重複しています：海（a/海.png、b/海.png）",
    );
  });
});

describe("台本で使う画像の抽出", () => {
  const assets = { backgrounds: { 海: "sea", 山: "mountain" }, portraits: { 甲: "a", 乙: "b" } };

  it("指定された背景と立ち絵だけを、重複なく返す", () => {
    const { commands } = parseStoryScript(
      ["@場面 海", "@登場 左 甲", "@退場 甲", "@場面 海", "@登場 右 甲", "@場面 空"].join("\n"),
      "s.txt",
    );
    expect(collectStageImageUrls(commands, assets)).toEqual(["sea", "a"]);
  });

  it("分岐内だけで使う画像も含め、未使用の画像は含めない", () => {
    const { commands, errors } = parseStoryScript(
      [
        "@場面 海",
        "@IF",
        "@盤面操作 停止指示 列車=t",
        "@THEN",
        "@登場 左 甲",
        "@ELSEIF",
        "@盤面操作 進行指示 列車=t",
        "@THEN",
        "@場面 山",
        "@登場 左 甲",
        "@ENDIF",
      ].join("\n"),
      "s.txt",
    );
    expect(errors).toEqual([]);
    expect(collectStageImageUrls(commands, assets)).toEqual(["sea", "a", "mountain"]);
  });

  it("ステージ1では、台本に登場しない立ち絵を含まない", () => {
    const stage = STORY_STAGES[0];
    const urls = collectStageImageUrls(loadStoryStage(stage).commands, stage);
    expect(urls).toHaveLength(5);
    expect(urls).not.toContain(STORY_ASSETS.portraits["レジナルド・ペンバートン"]);
  });
});
