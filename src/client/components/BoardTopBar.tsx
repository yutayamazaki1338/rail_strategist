/**
 * 運行画面の上部（山札・ターン・特殊列車の残りターン）と、解決ステップの帯。
 * BoardCanvas.tsx から切り出した表示専用コンポーネント。スタイルは BoardCanvas.css のクラスを使う。
 */

import type { CompanyId, GameState } from "../../shared/types/game";
import type { DeckKind } from "../../shared/types/passenger";
import { DECK_KINDS } from "../../shared/types/passenger";
import type { ResolutionStep, SampleMessage } from "../../shared/engine/resolveSampleTurn";
import { RESOLUTION_STEPS } from "../../shared/engine/resolveSampleTurn";
import type { ResolutionFx } from "./resolutionFx";
import { STEP_LABEL } from "./resolutionFx";
import type { ScreenPhase } from "./screenPhase";

const DECK_LABEL: Record<DeckKind, string> = { normal: "通常", green: "緑", blue: "青", yellow: "黄" };

const PHASE_LABEL: Record<ScreenPhase, string> = {
  ready: "Ready待ち",
  operation: "操作中",
  closing: "解決中",
  resolving: "解決中",
  finished: "終了",
};

export function TopBar({
  state,
  company,
  phase,
  modeLabel,
}: {
  state: GameState;
  company: CompanyId;
  phase: ScreenPhase;
  modeLabel: string;
}) {
  const decks = state.decks[company];
  const turn = state.turnState.turn;
  const countdown = (kind: "royal" | "freight") => {
    const next = state.countdowns.find((c) => c.kind === kind)?.nextTurn ?? null;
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
      <div className="bc-decks" aria-label="山札">
        {DECK_KINDS.map((kind) => (
          <div key={kind} className={`bc-deck bc-deck--${kind}`} title={`${DECK_LABEL[kind]}の山札（捨て札 ${decks[kind].discardPile.length}枚）`}>
            <span className="bc-deck__card" />
            <span className="bc-deck__label">{DECK_LABEL[kind]}</span>
            <span className="bc-deck__count">{decks[kind].drawPile.length}</span>
          </div>
        ))}
      </div>
      <div className="bc-top__status">
        <div className="bc-top__turn">
          <span className="bc-caption">TURN</span>
          <strong>{turn}</strong>
          <small>/ {state.turnState.totalTurns}</small>
        </div>
        <div className="bc-top__countdowns">
          <span>♛ 王宮列車：{countdown("royal")}</span>
          <span>▤ 貨物列車：{countdown("freight")}</span>
        </div>
        <span className={`bc-phase bc-phase--${phase}`}>{PHASE_LABEL[phase]}</span>
      </div>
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
