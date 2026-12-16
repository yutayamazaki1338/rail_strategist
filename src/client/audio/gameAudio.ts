/**
 * BGM・効果音（docs/18）。
 * - BGM：画面に対応する曲を1つだけ流す（setBgm）。同じ曲の指定は何もしないので途切れない。
 *   自動再生が制限されたら、次のユーザー操作でその時点の曲を始める。再生に失敗しても画面操作は止めない。
 * - 汽笛：提供音源（steam-whistle.mp3）。残りの効果音は Web Audio で生成する。
 * 読み込み時には window や AudioContext に触れない（テスト環境でも安全）。
 */

import type { CompanyId, PenaltyEvent } from "../../shared/types/game";

/** 専用音を持つボタンに付ける属性。App の共通クリック音はこの属性の内側のボタンでは鳴らさない。 */
export const EXCLUSIVE_SOUND_ATTR = "data-exclusive-sound";

export type BgmTrack = "title" | "coop";

const BGM_FILE: Record<BgmTrack, string> = {
  title: "audio/evening-commute.mp3",
  coop: "audio/departure-schedule.mp3",
};
const WHISTLE_FILE = "audio/steam-whistle.mp3";

const audioUrl = (file: string) => `${import.meta.env.BASE_URL}${file}`;

const bgmElements: Partial<Record<BgmTrack, HTMLAudioElement>> = {};
let wanted: BgmTrack | null = null;
let unlockArmed = false;

function bgmElement(track: BgmTrack): HTMLAudioElement {
  let el = bgmElements[track];
  if (!el) {
    el = new Audio(audioUrl(BGM_FILE[track]));
    el.loop = true;
    el.preload = "auto";
    bgmElements[track] = el;
  }
  return el;
}

function stopBgm(track: BgmTrack) {
  const el = bgmElements[track];
  if (!el) return;
  try {
    el.pause();
    el.currentTime = 0;
  } catch {
    // 停止に失敗しても画面操作は続ける
  }
}

/** 指定中の曲を再生する。拒否されたら、次のユーザー操作で再試行する。 */
function startWanted() {
  const track = wanted;
  if (!track) return;
  try {
    const result = bgmElement(track).play();
    result?.then(
      () => {
        // 再生を待つ間に別の画面へ移っていたら止める
        if (wanted !== track) stopBgm(track);
      },
      () => armUnlock(),
    );
  } catch {
    armUnlock();
  }
}

function armUnlock() {
  if (unlockArmed || typeof window === "undefined") return;
  unlockArmed = true;
  const fire = () => {
    window.removeEventListener("pointerdown", fire, true);
    window.removeEventListener("keydown", fire, true);
    unlockArmed = false;
    startWanted();
  };
  window.addEventListener("pointerdown", fire, true);
  window.addEventListener("keydown", fire, true);
}

/** 画面に対応するBGMへ切り替える。null は無音。 */
export function setBgm(track: BgmTrack | null) {
  if (typeof window === "undefined" || track === wanted) return;
  const previous = wanted;
  wanted = track;
  if (previous) stopBgm(previous);
  startWanted();
}

// ---- 効果音 ----

let whistle: HTMLAudioElement | null = null;

/** 汽笛（「次のターンへ進む」「操作を確定する」を押した本人だけ）。要素は使い回し、毎回先頭から鳴らす。 */
export function playWhistle() {
  if (typeof window === "undefined") return;
  try {
    whistle ??= new Audio(audioUrl(WHISTLE_FILE));
    whistle.currentTime = 0;
    void whistle.play().catch(() => undefined);
  } catch {
    // 再生に失敗しても画面操作は続ける
  }
}

let context: AudioContext | null = null;

function getContext(): AudioContext | null {
  if (typeof window === "undefined" || typeof AudioContext === "undefined") return null;
  try {
    context ??= new AudioContext();
    if (context.state === "suspended") void context.resume().catch(() => undefined);
    return context;
  } catch {
    return null;
  }
}

interface Tone {
  /** 開始までの遅れ（秒）。 */
  at: number;
  freq: number;
  /** 終了時の周波数。省略すると変化させない。 */
  freqEnd?: number;
  duration: number;
  type: OscillatorType;
  gain: number;
}

function playTones(tones: Tone[]) {
  const ctx = getContext();
  if (!ctx) return;
  try {
    const base = ctx.currentTime;
    for (const t of tones) {
      const osc = ctx.createOscillator();
      const amp = ctx.createGain();
      const start = base + t.at;
      const end = start + t.duration;
      osc.type = t.type;
      osc.frequency.setValueAtTime(t.freq, start);
      if (t.freqEnd !== undefined) osc.frequency.exponentialRampToValueAtTime(t.freqEnd, end);
      amp.gain.setValueAtTime(0.0001, start);
      amp.gain.exponentialRampToValueAtTime(t.gain, start + 0.01);
      amp.gain.exponentialRampToValueAtTime(0.0001, end);
      osc.connect(amp).connect(ctx.destination);
      osc.start(start);
      osc.stop(end + 0.02);
    }
  } catch {
    // 生成に失敗しても画面操作は続ける
  }
}

/** 共通クリック音：高く短い「ポッ」。 */
export function playClick() {
  playTones([{ at: 0, freq: 1200, freqEnd: 900, duration: 0.07, type: "sine", gain: 0.25 }]);
}

/** 車線（進行先）切り替え音：低めの2音「コトッ」。クリック音と聴き分けられる。 */
export function playSwitch() {
  playTones([
    { at: 0, freq: 330, duration: 0.07, type: "square", gain: 0.12 },
    { at: 0.06, freq: 220, duration: 0.1, type: "square", gain: 0.12 },
  ]);
}

/** フェーズ切り替え音：上がっていく2音のチャイム。 */
export function playPhaseChange() {
  playTones([
    { at: 0, freq: 660, duration: 0.18, type: "triangle", gain: 0.25 },
    { at: 0.14, freq: 990, duration: 0.28, type: "triangle", gain: 0.25 },
  ]);
}

/** 減点音：短い低い「ブー」。 */
export function playPenalty() {
  playTones([{ at: 0, freq: 130, freqEnd: 110, duration: 0.35, type: "sawtooth", gain: 0.22 }]);
}

/** 自社に実際に加算された減点（points > 0）が1件以上あるときだけ、減点音を1回鳴らす。 */
export function playPenaltyIfOwn(events: readonly PenaltyEvent[], company: CompanyId) {
  if (events.some((e) => e.company === company && e.points > 0)) playPenalty();
}
