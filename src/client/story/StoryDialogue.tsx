/**
 * ストーリーの会話表示（docs/20 4章・5章）。背景、左右の立ち絵、話者名と吹き出し、ナレーション、「次へ」を描く。
 * 背景を渡さないときは、手前だけに重ねて下の練習盤面を見せる。スタイルは StoryScreen.css。
 */

import { useEffect, useRef } from "react";
import type { StageSide } from "./storyScript";

export interface Portrait {
  name: string;
  url: string;
}

export function StoryDialogue({
  background,
  cast,
  speaker,
  text,
  lineKey,
  disabled,
  onNext,
}: {
  /** 場面の背景画像。null なら背景を描かない（練習盤面の手前に表示する）。 */
  background: string | null;
  cast: Record<StageSide, Portrait | null>;
  /** 話者名。null はナレーション。 */
  speaker: string | null;
  text: string;
  /** 台詞ごとに変わる値（「次へ」へフォーカスを移す）。 */
  lineKey: number;
  /** 設定を開いている間は台詞を送れない。 */
  disabled: boolean;
  onNext: () => void;
}) {
  const nextRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!disabled) nextRef.current?.focus({ preventScroll: true });
  }, [lineKey, disabled]);

  const speakerSide = (["left", "right"] as const).find((side) => cast[side]?.name === speaker);

  return (
    <>
      {background && <img key={background} className="st-bg" src={background} alt="" />}
      <div className="st-dialogue">
        <div className="st-cast">
          {(["left", "right"] as const).map((side) => {
            const portrait = cast[side];
            const dimmed = speaker !== null && portrait?.name !== speaker;
            return (
              <div key={side} className={`st-cast__slot st-cast__slot--${side}`}>
                {portrait && (
                  <img
                    key={portrait.name}
                    className={`st-portrait${dimmed ? " is-dimmed" : ""}`}
                    src={portrait.url}
                    alt={portrait.name}
                  />
                )}
              </div>
            );
          })}
        </div>
        <section className={`st-box${speaker === null ? " st-box--narration" : ""}`} aria-live="polite">
          {speaker !== null && (
            <strong className={`st-box__name${speakerSide === "right" ? " is-right" : ""}`}>{speaker}</strong>
          )}
          <p className="st-box__text">{text}</p>
          <button ref={nextRef} type="button" className="st-box__next" disabled={disabled} onClick={onNext}>
            次へ ▶
          </button>
        </section>
      </div>
    </>
  );
}
