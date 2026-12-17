/**
 * タイトルメニュー（モック）。
 * 運行画面と同じ紙色・濃い茶色を基調に、行先表示板と駅名標の意匠でメニューを並べる。
 * - チュートリアル：機能別の練習メニューを開く。
 * - ソロプレイ：既存の運行モックを開く。
 * - 協力プレイ：マッチング画面へ進む。
 * - 設定：音量設定を開く。開くコールバックが渡されたときだけ表示し、起点のボタンを渡す（閉じたあとのフォーカス戻し先）。
 * - 盤面デザイン（開発用）：全盤面のプレビューを開く。開発時（import.meta.env.DEV）に onPreview が渡されたときだけ表示する。
 */

import "./AudioSettingsDialog.css";
import "./Screens.css";

interface MenuItem {
  id: "tutorial" | "solo" | "coop" | "preview";
  name: string;
  reading: string;
  description: string;
  enabled: boolean;
}

const ITEMS: MenuItem[] = [
  { id: "tutorial", name: "チュートリアル", reading: "TUTORIAL", description: "試したい操作を選んで練習する", enabled: true },
  { id: "solo", name: "ソロプレイ", reading: "SOLO", description: "ひとりで運行盤面を試す", enabled: true },
  { id: "coop", name: "協力プレイ", reading: "CO-OP", description: "相手を探して A社・B社で運行する", enabled: true },
];

const PREVIEW_ITEM: MenuItem = {
  id: "preview",
  name: "盤面デザイン（開発用）",
  reading: "BOARD PREVIEW",
  description: "A社・B社の全盤面を確認する",
  enabled: true,
};

export function TitleMenu({
  onTutorial,
  onSolo,
  onCoop,
  onPreview,
  onOpenSettings,
}: {
  onTutorial: () => void;
  onSolo: () => void;
  onCoop: () => void;
  /** 全盤面のプレビューを開く（開発時のみ渡す）。 */
  onPreview?: () => void;
  /** 音量設定を開く。押したボタンを渡す（閉じたときにフォーカスを戻す）。 */
  onOpenSettings?: (trigger: HTMLElement) => void;
}) {
  const handlers: Partial<Record<MenuItem["id"], () => void>> = {
    tutorial: onTutorial, solo: onSolo, coop: onCoop, preview: onPreview,
  };
  const items = import.meta.env.DEV && onPreview ? [...ITEMS, PREVIEW_ITEM] : ITEMS;
  return (
    <div className="sc-screen">
      <div className="sc-frame">
        {/* 行先表示板風のタイトル */}
        <header className="sc-board">
          <span className="sc-board__kind">協力型 鉄道運行ボードゲーム</span>
          <h1 className="sc-board__title">RAIL STRATEGIST</h1>
          <div className="sc-board__row">
            <span className="sc-board__tag sc-board__tag--a">A社</span>
            <span className="sc-board__line">緑線 ◀ ・ ▶ 青線</span>
            <span className="sc-board__tag sc-board__tag--b">B社</span>
          </div>
        </header>

        {/* 駅名標風のメニュー */}
        <nav className="sc-menu" aria-label="メインメニュー">
          {items.map((item, i) => {
            const onClick = handlers[item.id];
            return (
              <button
                key={item.id}
                type="button"
                className={`sc-plate${item.enabled ? "" : " is-disabled"}`}
                onClick={item.enabled ? onClick : undefined}
                disabled={!item.enabled}
                aria-disabled={!item.enabled}
              >
                <span className="sc-plate__no">{String(i + 1).padStart(2, "0")}</span>
                <span className="sc-plate__body">
                  <span className="sc-plate__name">{item.name}</span>
                  <span className="sc-plate__reading">{item.reading}</span>
                </span>
                <span className="sc-plate__desc">{item.description}</span>
                {item.enabled ? <span className="sc-plate__go">▶</span> : <span className="sc-plate__badge">準備中</span>}
                <span className="sc-plate__band" />
              </button>
            );
          })}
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

        <TitleRail />
      </div>
    </div>
  );
}

/** 足元を走る線路と列車の飾り。 */
function TitleRail() {
  return (
    <svg className="sc-rail" viewBox="0 0 640 60" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      <line x1={0} y1={46} x2={640} y2={46} className="sc-rail__bed" />
      <line x1={0} y1={46} x2={640} y2={46} className="sc-rail__line" />
      <g className="sc-rail__train">
        <rect x={0} y={20} width={56} height={22} rx={5} className="sc-rail__car" />
        <rect x={6} y={25} width={10} height={7} rx={1} className="sc-rail__window" />
        <rect x={22} y={25} width={10} height={7} rx={1} className="sc-rail__window" />
        <rect x={38} y={25} width={10} height={7} rx={1} className="sc-rail__window" />
        <path d="M 60 20 H 98 Q 104 20 107 24 L 118 36 Q 120 42 114 42 H 60 Z" className="sc-rail__loco" />
        <rect x={66} y={25} width={16} height={7} rx={1} className="sc-rail__window" />
        {[12, 44, 72, 104].map((x) => (
          <circle key={x} cx={x} cy={44} r={4} className="sc-rail__wheel" />
        ))}
      </g>
    </svg>
  );
}
