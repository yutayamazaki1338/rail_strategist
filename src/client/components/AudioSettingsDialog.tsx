/**
 * 音量設定ダイアログ（docs/18、docs/09）。開いている画面に重ねて表示し、閉じると元の操作に戻る。
 * - BGMと効果音を0〜100%のスライダーで別々に調整する。値の変更は onChange でその都度渡す（即時反映）。
 * - 開くとダイアログ内にフォーカスを移し、Tab はダイアログの中で循環する。Escape または「閉じる」で閉じ、
 *   閉じたときは起点の「設定」ボタン（returnFocusTo）へフォーカスを戻す。
 * - onReturnToTitle を渡すと「タイトルに戻る」を表示する（ストーリー中のみ。docs/20 7章）。
 * - menuSatire を真にすると、余白に風刺の書き置きを添える（タイトルから開いた場合のみ。docs/22 9章）。
 * 親は閉じるときに、このコンポーネントを描画しない（アンマウントする）。画面本体は描画し続けるので再マウントされない。
 */

import { useEffect, useId, useRef } from "react";
import type { AudioVolumes, VolumeKind } from "../audio/gameAudio";
import { SatireNotes } from "./MenuSatire";
import "./AudioSettingsDialog.css";

const ROWS: { kind: VolumeKind; label: string }[] = [
  { kind: "bgm", label: "BGM" },
  { kind: "sfx", label: "効果音" },
];

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';

const valueText = (v: number) => (v === 0 ? "消音" : `${v}%`);

export function AudioSettingsDialog({
  volumes,
  onChange,
  onClose,
  returnFocusTo,
  onReturnToTitle,
  menuSatire = false,
}: {
  volumes: AudioVolumes;
  onChange: (kind: VolumeKind, value: number) => void;
  onClose: () => void;
  /** 閉じたときにフォーカスを戻す要素（開いた起点のボタン）。 */
  returnFocusTo?: HTMLElement | null;
  /** ステージを終了してタイトルへ戻る。省略するとボタンを出さない。 */
  onReturnToTitle?: () => void;
  menuSatire?: boolean;
}) {
  const titleId = useId();
  const noteId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  // 最新の onClose / returnFocusTo を、再登録せずに参照する
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // 開いたら最初のスライダーへフォーカスし、閉じたら起点へ戻す
  useEffect(() => {
    const opener = returnFocusTo ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    dialogRef.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    return () => {
      if (opener?.isConnected) opener.focus();
    };
  }, [returnFocusTo]);

  // Escape で閉じる・Tab をダイアログ内で循環させる
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const items = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = document.activeElement;
      if (!dialogRef.current?.contains(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, []);

  return (
    <div
      className="as-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div ref={dialogRef} className="as-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={noteId}>
        <h2 id={titleId} className="as-title">
          音量設定
        </h2>
        <p id={noteId} className="as-note">
          BGMと効果音を別々に調整できます。変更はすぐに反映され、0%で消音になります。
        </p>
        {ROWS.map(({ kind, label }) => {
          const id = `${titleId}-${kind}`;
          const value = volumes[kind];
          return (
            <div key={kind} className="as-row">
              <label htmlFor={id} className="as-label">
                {label}
              </label>
              <output htmlFor={id} className={`as-value${value === 0 ? " is-muted" : ""}`}>
                {value}%
              </output>
              <input
                id={id}
                className="as-slider"
                type="range"
                min={0}
                max={100}
                step={1}
                value={value}
                aria-valuetext={valueText(value)}
                onChange={(event) => onChange(kind, Number(event.currentTarget.value))}
              />
            </div>
          );
        })}
        <div className="as-actions">
          {onReturnToTitle && (
            <button type="button" className="as-return" onClick={onReturnToTitle}>
              ⌂ タイトルに戻る
            </button>
          )}
          <button type="button" className="as-close" onClick={onClose}>
            閉じる
          </button>
        </div>
        {menuSatire && <SatireNotes state="titleSettings" />}
      </div>
    </div>
  );
}
