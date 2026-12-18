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
import { SatireNotes, SatireRegion } from "./MenuSatire";
import { SCREEN_SATIRE, TITLE_SATIRE, type SatireState } from "./menuSatireContent";
import { SoloJoinScreen } from "./SoloJoinScreen";
import { SoloModeMenu } from "./SoloModeMenu";
import { TitleMenu } from "./TitleMenu";

const noop = () => {};
const html = renderToStaticMarkup;
const count = (source: string, pattern: RegExp) => source.match(pattern)?.length ?? 0;
/** 描かれた風刺文の ID を順に返す。 */
const satireIds = (source: string) => [...source.matchAll(/data-satire-id="([^"]+)"/g)].map((m) => m[1]!);
const stateIds = (state: SatireState) => SCREEN_SATIRE[state].map((note) => note.id);
const REGIONS = ["top", "left", "right", "bottom"] as const;
const KINDS = ["official", "grumble", "correction", "memo"] as const;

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

describe("風刺の定義と表示", () => {
  const all = [...TITLE_SATIRE, ...Object.values(SCREEN_SATIRE).flat()];

  it("タイトル用は16件以上の異なる文面で、4領域に複数ずつ、4種類の型を持つ", () => {
    expect(TITLE_SATIRE.length).toBeGreaterThanOrEqual(16);
    expect(new Set(TITLE_SATIRE.map((note) => note.text)).size).toBe(TITLE_SATIRE.length);
    for (const region of REGIONS) {
      expect(TITLE_SATIRE.filter((note) => note.region === region).length).toBeGreaterThanOrEqual(2);
    }
    expect(new Set(TITLE_SATIRE.map((note) => note.kind))).toEqual(new Set(KINDS));
  });

  it("ID は重複せず、本文は空でなく、画面の状態ごとに1〜3件ある", () => {
    expect(new Set(all.map((note) => note.id)).size).toBe(all.length);
    for (const note of all) {
      expect(note.text.trim()).not.toBe("");
      expect(KINDS).toContain(note.kind);
    }
    for (const notes of Object.values(SCREEN_SATIRE)) {
      expect(notes.length).toBeGreaterThanOrEqual(1);
      expect(notes.length).toBeLessThanOrEqual(3);
    }
  });

  it("操作やライブ通知を持たない文章として、毎回同じ順に描く", () => {
    for (const region of REGIONS) {
      const draw = () => html(<SatireRegion region={region} />);
      expect(draw()).toBe(draw());
      expect(draw()).not.toMatch(/<button|<a |tabindex|aria-live|role=/);
      expect(satireIds(draw())).toEqual(TITLE_SATIRE.filter((n) => n.region === region).map((n) => n.id));
    }
    for (const state of Object.keys(SCREEN_SATIRE) as SatireState[]) {
      const out = html(<SatireNotes state={state} />);
      expect(satireIds(out)).toEqual(stateIds(state));
      expect(out).not.toMatch(/<button|<a |tabindex|aria-live|role=/);
    }
  });

  it("タイトルは、操作部を先頭にして4領域の掲示物をすべて別の要素で描く", () => {
    const out = html(<TitleMenu onSolo={noop} onCoop={noop} onOpenSettings={noop} />);
    expect(satireIds(out).sort()).toEqual(TITLE_SATIRE.map((note) => note.id).sort());
    const nav = out.indexOf('aria-label="メインメニュー"');
    for (const region of REGIONS) expect(out.indexOf(`sat-region--${region}`)).toBeGreaterThan(nav);
    // 掲示物はボタンの中に入らず、ボタンも増えない
    const buttons = out.match(/<button[\s\S]*?<\/button>/g)!;
    expect(buttons).toHaveLength(3);
    expect(buttons.join("")).not.toContain("data-satire-id");
  });
});

describe("SoloModeMenu", () => {
  const menu = (view: "mode" | "stages") =>
    html(<SoloModeMenu view={view} onNormal={noop} onStory={noop} onSelectStage={noop} onBack={noop} />);

  it("モード選択は、通常プレイとストーリーモードと戻る操作を持つ", () => {
    const out = menu("mode");
    for (const text of ["通常プレイ", "ストーリーモード", "← タイトルへ戻る"]) expect(out).toContain(text);
    expect(out).toContain('aria-label="モード選択"');
    expect(satireIds(out)).toEqual(stateIds("mode"));
  });

  it("ステージ選択は、登録済みのステージを順に並べる", () => {
    const out = menu("stages");
    expect(count(out, /class="sc-plate"/g)).toBe(STORY_STAGES.length);
    const positions = STORY_STAGES.map((stage) => out.indexOf(stage.title));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(out).toContain('aria-label="ステージ選択"');
    expect(out).toContain("← モード選択へ戻る");
    expect(satireIds(out)).toEqual(stateIds("stages"));
  });
});

describe("入室とマッチング", () => {
  it("マッチング画面は、接続中の表示・残り時間の説明・取消を持つ", () => {
    const out = html(<MatchingScreen onCancel={noop} onStart={noop} />);
    expect(out).toContain("サーバーに接続しています");
    expect(out).toContain('aria-label="残り時間を確認中"');
    expect(out).toContain('aria-live="polite"');
    expect(out).toContain("キャンセルしてタイトルへ");
    expect(satireIds(out)).toEqual(stateIds("matchingConnecting"));
    // 風刺はライブ領域の外に置き、読み上げを繰り返させない
    expect(out.match(/<section[\s\S]*?<\/section>/)![0]).not.toContain("data-satire-id");
  });

  it("ソロの入室画面は、入室中の表示と取消を持つ", () => {
    const out = html(<SoloJoinScreen onJoined={noop} onCancel={noop} />);
    expect(out).toContain("入室しています");
    expect(out).toContain('aria-live="polite"');
    expect(out).toContain("キャンセルしてタイトルへ");
    expect(satireIds(out)).toEqual(stateIds("joining"));
  });
});

describe("AudioSettingsDialog", () => {
  const dialog = (onReturnToTitle?: () => void, menuSatire?: boolean) =>
    html(
      <AudioSettingsDialog
        menuSatire={menuSatire}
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

  it("風刺の書き置きは、指定されたときだけ添える", () => {
    expect(satireIds(dialog(undefined, true))).toEqual(stateIds("titleSettings"));
    expect(dialog()).not.toContain("data-satire-id");
    expect(dialog(noop)).not.toContain("data-satire-id");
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
    // 起動時の注意は、風刺に埋もれさせない
    expect(out).not.toMatch(/data-satire-id|sat-region/);
  });
});
