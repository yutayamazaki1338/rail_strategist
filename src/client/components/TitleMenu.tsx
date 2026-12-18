/**
 * タイトルメニュー（モック）。
 * 鉄道の案内板を意識した意匠で、タイトルを主役にメニューを並べる（docs/22）。
 * - ソロプレイ：モード選択（通常プレイ／ストーリーモード）を開く。
 * - 協力プレイ：マッチング画面へ進む。
 * - 設定：音量設定を開く。開くコールバックが渡されたときだけ表示し、起点のボタンを渡す（閉じたあとのフォーカス戻し先）。
 * - 盤面デザイン（開発用）：全盤面のプレビューを開く。開発時（import.meta.env.DEV）に onPreview が渡されたときだけ表示する。
 */

import { MenuPlate } from "./MenuPlate";
import "./AudioSettingsDialog.css";
import "./Screens.css";

interface MenuItem {
  id: "solo" | "coop" | "preview";
  name: string;
  reading: string;
  description: string;
}

const ITEMS: MenuItem[] = [
  { id: "solo", name: "ソロプレイ", reading: "SOLO", description: "通常プレイとストーリーモードを選ぶ" },
  { id: "coop", name: "協力プレイ", reading: "CO-OP", description: "相手を探して A社・B社で運行する" },
];

const PREVIEW_ITEM: MenuItem = {
  id: "preview",
  name: "盤面デザイン（開発用）",
  reading: "BOARD PREVIEW",
  description: "A社・B社の全盤面を確認する",
};

export function TitleMenu({
  onSolo,
  onCoop,
  onPreview,
  onOpenSettings,
}: {
  onSolo: () => void;
  onCoop: () => void;
  /** 全盤面のプレビューを開く（開発時のみ渡す）。 */
  onPreview?: () => void;
  /** 音量設定を開く。押したボタンを渡す（閉じたときにフォーカスを戻す）。 */
  onOpenSettings?: (trigger: HTMLElement) => void;
}) {
  const handlers: Partial<Record<MenuItem["id"], () => void>> = {
    solo: onSolo, coop: onCoop, preview: onPreview,
  };
  const items = import.meta.env.DEV && onPreview ? [...ITEMS, PREVIEW_ITEM] : ITEMS;
  return (
    <div className="sc-screen">
      <div className="sc-frame">
        {/* タイトルの掲示板 */}
        <header className="sc-board">
          <span className="sc-board__kind">協力型 鉄道運行ボードゲーム</span>
          <h1 className="sc-board__title">RAIL STRATEGIST</h1>
          <div className="sc-board__row">
            <span className="sc-board__tag sc-board__tag--a">A社</span>
            <span className="sc-board__line">緑線 ◀ ・ ▶ 青線</span>
            <span className="sc-board__tag sc-board__tag--b">B社</span>
          </div>
        </header>

        {/* メインメニュー */}
        <nav className="sc-menu" aria-label="メインメニュー">
          {items.map(({ id, ...item }) => (
            <MenuPlate key={id} {...item} onClick={handlers[id]} />
          ))}
        </nav>

        {onOpenSettings && (
          <button
            type="button"
            className="as-open"
            aria-haspopup="dialog"
            onClick={(event) => onOpenSettings(event.currentTarget)}
          >
            ⚙ 設定
          </button>
        )}
      </div>
    </div>
  );
}
