/**
 * メニュー画面の描画の回帰検証（docs/22）。
 * 静的な HTML に描いて、意味のある属性・ラベル・クラスを確認する。
 * 画面の切り替え・動画の再生・フォーカス・通信はここでは確かめられないので、実ブラウザで確認する。
 */

import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { STORY_STAGES } from "../story/storyStages";
import { AudioSettingsDialog } from "./AudioSettingsDialog";
import { MatchingScreen } from "./MatchingScreen";
import { MenuBackground } from "./MenuBackground";
import { MenuPlate } from "./MenuPlate";
import { SoloJoinScreen } from "./SoloJoinScreen";
import { SoloModeMenu } from "./SoloModeMenu";
import { TitleMenu } from "./TitleMenu";

const noop = () => {};
const html = renderToStaticMarkup;
const count = (source: string, pattern: RegExp) => source.match(pattern)?.length ?? 0;

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("MenuPlate", () => {
  it("名称と補足を持つボタンで、連番と帯を描かない", () => {
    const out = html(<MenuPlate name="ソロプレイ" reading="SOLO" description="説明" />);
    expect(out).toMatch(/^<button type="button" class="sc-plate">/);
    for (const text of ["ソロプレイ", "SOLO", "説明"]) expect(out).toContain(text);
    expect(out).not.toMatch(/sc-plate__no|sc-plate__band|disabled/);
  });

  it("準備中は押せず、その理由を表示する", () => {
    const out = html(<MenuPlate name="項目" description="説明" enabled={false} />);
    expect(out).toContain('disabled=""');
    expect(out).toContain("is-disabled");
    expect(out).toContain("準備中");
  });
});

describe("TitleMenu", () => {
  const title = () => html(<TitleMenu onSolo={noop} onCoop={noop} onPreview={noop} onOpenSettings={noop} />);

  it("タイトル・ソロ・協力・設定を表示し、飾り列車を描かない", () => {
    const out = title();
    for (const text of ["RAIL STRATEGIST", "ソロプレイ", "協力プレイ", "設定"]) expect(out).toContain(text);
    expect(out).toContain('aria-label="メインメニュー"');
    expect(out).toContain('aria-haspopup="dialog"');
    expect(out).not.toMatch(/<svg|sc-rail|sc-plate__no|sc-plate__band/);
  });

  it("盤面プレビューは、開発時で開き先があるときだけ表示する", () => {
    vi.stubEnv("DEV", true);
    expect(title()).toContain("盤面デザイン（開発用）");
    expect(html(<TitleMenu onSolo={noop} onCoop={noop} />)).not.toContain("盤面デザイン");
    vi.stubEnv("DEV", false);
    expect(title()).not.toContain("盤面デザイン");
  });
});

describe("SoloModeMenu", () => {
  const menu = (view: "mode" | "stages") =>
    html(<SoloModeMenu view={view} onNormal={noop} onStory={noop} onSelectStage={noop} onBack={noop} />);

  it("モード選択は、通常プレイとストーリーモードと戻る操作を持つ", () => {
    const out = menu("mode");
    for (const text of ["通常プレイ", "ストーリーモード", "← タイトルへ戻る"]) expect(out).toContain(text);
    expect(out).toContain('aria-label="モード選択"');
  });

  it("ステージ選択は、登録済みのステージを順に並べる", () => {
    const out = menu("stages");
    expect(count(out, /class="sc-plate"/g)).toBe(STORY_STAGES.length);
    const positions = STORY_STAGES.map((stage) => out.indexOf(stage.title));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(out).toContain('aria-label="ステージ選択"');
    expect(out).toContain("← モード選択へ戻る");
  });
});

describe("入室とマッチング", () => {
  it("マッチング画面は、接続中の表示・残り時間の説明・取消を持つ", () => {
    const out = html(<MatchingScreen onCancel={noop} onStart={noop} />);
    expect(out).toContain("サーバーに接続しています");
    expect(out).toContain('aria-label="残り時間を確認中"');
    expect(out).toContain('aria-live="polite"');
    expect(out).toContain("キャンセルしてタイトルへ");
  });

  it("ソロの入室画面は、入室中の表示と取消を持つ", () => {
    const out = html(<SoloJoinScreen onJoined={noop} onCancel={noop} />);
    expect(out).toContain("入室しています");
    expect(out).toContain('aria-live="polite"');
    expect(out).toContain("キャンセルしてタイトルへ");
  });
});

describe("AudioSettingsDialog", () => {
  const dialog = (onReturnToTitle?: () => void) =>
    html(
      <AudioSettingsDialog
        volumes={{ bgm: 40, sfx: 0 }}
        onChange={noop}
        onClose={noop}
        onReturnToTitle={onReturnToTitle}
      />,
    );

  it("2本のスライダーと現在値を持つダイアログを描く", () => {
    const out = dialog();
    expect(out).toContain('role="dialog"');
    expect(out).toContain('aria-modal="true"');
    expect(count(out, /type="range"/g)).toBe(2);
    expect(out).toContain('value="40"');
    expect(out).toContain('aria-valuetext="消音"');
    expect(out).toContain("is-muted");
  });

  it("「タイトルに戻る」は、渡されたときだけ表示する", () => {
    expect(dialog()).not.toContain("タイトルに戻る");
    expect(dialog(noop)).toContain("タイトルに戻る");
  });
});

describe("背景", () => {
  // このテストは node 環境なので、window や document に触れれば失敗する
  it("ブラウザがなくても、装飾用の動画を読み込まない状態で描ける", () => {
    const out = html(<MenuBackground />);
    expect(out).toContain('aria-hidden="true"');
    expect(out).toContain("is-loading");
    expect(out).toContain('preload="none"');
    expect(out).toContain('tabindex="-1"');
    expect(out).not.toMatch(/ src=|controls/);
  });

  it("起動直後の音量注意は、静的背景だけで動画を置かない", () => {
    const out = html(<App />);
    expect(out).toContain("sc-menu-shell");
    expect(out).toContain("音量にご注意ください");
    expect(out).toContain("了解");
    expect(out).not.toContain("<video");
  });
});
