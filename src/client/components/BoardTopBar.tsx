/**
 * 運行画面の上部（乗客の発生予定・ターン・特殊列車の残りターン）と、解決ステップの帯。
 * BoardCanvas.tsx から切り出した表示専用コンポーネント。スタイルは BoardCanvas.css のクラスを使う。
 */

import type { CompanyId } from "../../shared/types/game";
import type { ResolutionStep, SampleMessage } from "../../shared/engine/resolveSampleTurn";
import { RESOLUTION_STEPS } from "../../shared/engine/resolveSampleTurn";
import type { ResolutionFx } from "./resolutionFx";
import { STEP_LABEL } from "./resolutionFx";
import type { BoardViewState } from "./boardView";
import type { PassengerForecast } from "./passengerForecast";
import type { CoopScreenPhase } from "./useCoopBoardTurn";
import "./AudioSettingsDialog.css";

/** 発生予定の項目。色は新たに発生する乗客の色を表す。 */
const FORECAST_ITEMS = [
  { key: "normal", label: "通常発生", title: "通常の山札から発生する予定の人数（駅と色は無作為）" },
  { key: "green", label: "緑・追加", title: "青の回収で追加発生する緑の乗客" },
  { key: "blue", label: "青・追加", title: "緑の回収で追加発生する青の乗客" },
  { key: "yellow", label: "黄・追加", title: "相手会社から直通で受け取る黄色の乗客（列車の移動後に確定）" },
] as const;

const PHASE_LABEL: Record<CoopScreenPhase, string> = {
  loading: "読込中",
  matching: "相手待ち",
  ready: "Ready待ち",
  operation: "操作中",
  closing: "解決中",
  resolving: "解決中",
  finished: "終了",
};

/** 操作残り時間の表示。0秒は「締切」。 */
function formatRemaining(ms: number): string {
  return ms <= 0 ? "締切" : `残り ${Math.ceil(ms / 1000)} 秒`;
}

export function TopBar({
  view,
  company,
  phase,
  modeLabel,
  remainingMs,
  onOpenSettings,
  forecast,
  blankForecast = false,
}: {
  view: BoardViewState;
  company: CompanyId;
  phase: CoopScreenPhase;
  modeLabel: string;
  /** 操作フェーズの残り時間（ms）。サーバー同期の協力プレイだけが渡す。 */
  remainingMs?: number | null;
  /** 音量設定を開く。押したボタンを渡す（閉じたときにフォーカスを戻す）。省略するとボタンを出さない。 */
  onOpenSettings?: (trigger: HTMLElement) => void;
  /** 乗客の発生予定。省略すると欄を出さない。 */
  forecast?: PassengerForecast | null;
  /** 予定の欄は出すが、人数を空欄にする（ストーリー。docs/25）。 */
  blankForecast?: boolean;
}) {
  const turn = view.turnState.turn;
  const countdown = (kind: "royal" | "freight") => {
    const next = view.countdowns.find((c) => c.kind === kind)?.nextTurn ?? null;
    return next === null ? "予定なし" : next <= turn ? "発車" : `あと ${next - turn} ターン`;
  };
  return (
    <header className="bc-top">
      <div className="bc-top__title">
        <span className="bc-top__logo">RAIL STRATEGIST</span>
        <span className="bc-top__sub">
          {modeLabel}・{company}社 運行指令
        </span>
      </div>
      <div className="bc-forecast" aria-label="乗客の発生予定">
        {(forecast || blankForecast) &&
          FORECAST_ITEMS.map(({ key, label, title }) => (
            <div
              key={key}
              className={`bc-forecast__item bc-forecast__item--${key}`}
              title={blankForecast && key === "normal" ? "乗客の発生はシナリオの設定に従います" : title}
            >
              <span className="bc-forecast__label">{label}</span>
              <span className="bc-forecast__count">{blankForecast ? "" : (forecast![key] ?? "—")}</span>
            </div>
          ))}
      </div>
      <div className="bc-top__status">
        <div className="bc-top__turn">
          <span className="bc-caption">TURN</span>
          <strong>{turn}</strong>
          <small>/ {view.turnState.totalTurns}</small>
        </div>
        {remainingMs != null && (
          <span className={`bc-timer${remainingMs <= 10_000 ? " is-urgent" : ""}`} aria-label="操作残り時間">
            {formatRemaining(remainingMs)}
          </span>
        )}
        <div className="bc-top__countdowns">
          <span>♛ 王宮列車：{countdown("royal")}</span>
          <span>▤ 貨物列車：{countdown("freight")}</span>
        </div>
        <span className={`bc-phase bc-phase--${phase}`}>{PHASE_LABEL[phase]}</span>
      </div>
      {onOpenSettings && (
        <button
          type="button"
          className="as-open bc-top__settings"
          aria-haspopup="dialog"
          onClick={(event) => onOpenSettings(event.currentTarget)}
        >
          ⚙ 設定
        </button>
      )}
    </header>
  );
}

/** 解決ステップの帯。盤面の位置がずれないよう常に表示し、解決中だけ進行中の項目を強調する。 */
export function StepBar({ fx, messages }: { fx: ResolutionFx | null; messages: SampleMessage[] }) {
  const resolving = !!fx && fx.step !== "done";
  const activeIndex = resolving ? RESOLUTION_STEPS.indexOf(fx.step as ResolutionStep) : -1;
  return (
    <ol className={`bc-steps${resolving ? " is-resolving" : ""}`} aria-label="ターン解決">
      {RESOLUTION_STEPS.map((step, i) => {
        const n = resolving ? messages.filter((m) => m.step === step).length : 0;
        return (
          <li key={step} className={`bc-steps__item${i === activeIndex ? " is-active" : ""}${i < activeIndex ? " is-done" : ""}`}>
            <span className="bc-steps__no">{i + 1}</span>
            {STEP_LABEL[step]}
            {n > 0 && <span className="bc-steps__n">{n}</span>}
          </li>
        );
      })}
    </ol>
  );
}
