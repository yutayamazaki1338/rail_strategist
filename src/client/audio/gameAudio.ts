/**
 * BGM・効果音（docs/18）。
 * - BGM：画面に対応する曲、またはストーリーの台本が指定した曲（URLとループ指定）を1つだけ流す（setBgm）。
 *   同じ曲の指定は再生位置を変えない（ループ指定だけ反映する）ので途切れない。
 *   流れる曲は常に最大1つ：切り替え・停止のたびに他の曲を止め、以前の指定の再生完了・再試行は無効にする。
 *   開発サーバーでこのモジュールが更新されるときも、更新前の曲を止める（disposeBgm）。
 *   自動再生が制限されたら、次のユーザー操作でその時点の曲を始める。再生に失敗しても画面操作は止めない。
 * - 汽笛：提供音源（steam-whistle.mp3）。残りの効果音は Web Audio で生成する。
 * - 音量：BGMと効果音を0〜100%で別々に持つ（getAudioVolumes / setAudioVolume）。変更は作成済み・次回作成の音声へ即時に反映し、
 *   BGMの再生位置は変えない。値は localStorage に保存して最初の再生より前に復元する（保存先を使えなければこのタブ内だけで保つ）。
 * 読み込み時には window や AudioContext に触れない（テスト環境でも安全）。
 */

import type { CompanyId, PenaltyEvent } from "../../shared/types/game";

/** 専用音を持つボタンに付ける属性。App の共通クリック音はこの属性の内側のボタンでは鳴らさない。 */
export const EXCLUSIVE_SOUND_ATTR = "data-exclusive-sound";

export type BgmTrack = "title" | "coop";

/** URLで指定する曲（ストーリーの台本のBGM）。 */
export interface BgmSource {
  url: string;
  loop: boolean;
  /** 再生区間。同じURLでも値が変われば先頭から流し直す。 */
  session?: number;
}

const BGM_FILE: Record<BgmTrack, string> = {
  title: "audio/evening-commute.mp3",
  coop: "audio/departure-schedule.mp3",
};
const WHISTLE_FILE = "audio/steam-whistle.mp3";

const audioUrl = (file: string) => `${import.meta.env.BASE_URL}${file}`;

// ---- 音量 ----

export type VolumeKind = "bgm" | "sfx";
export interface AudioVolumes {
  /** BGMの音量（0〜100%）。 */
  bgm: number;
  /** 効果音（汽笛・クリック音・進路切り替え音・フェーズ切り替え音・減点音）の音量（0〜100%）。 */
  sfx: number;
}

/** 音量設定の保存キー。 */
export const VOLUME_STORAGE_KEY = "rail_strategist.audioVolumes";
export const DEFAULT_VOLUMES: AudioVolumes = { bgm: 100, sfx: 100 };

const volumes: AudioVolumes = { ...DEFAULT_VOLUMES };
let volumesLoaded = false;

/** 0〜100の整数にそろえる。数値でなければ null。 */
function normalizeVolume(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.min(100, Math.max(0, Math.round(value)));
}

/** 保存値の復元（最初の1回だけ）。保存先にアクセスできない・値が壊れているときは、その項目を既定値のままにする。 */
function ensureVolumesLoaded() {
  if (volumesLoaded) return;
  volumesLoaded = true;
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(VOLUME_STORAGE_KEY);
    if (!raw) return;
    const saved: unknown = JSON.parse(raw);
    if (typeof saved !== "object" || saved === null) return;
    for (const kind of ["bgm", "sfx"] as const) {
      const v = normalizeVolume((saved as Record<string, unknown>)[kind]);
      if (v !== null) volumes[kind] = v;
    }
  } catch {
    // 読み出せなければ既定値のまま続ける
  }
}

function saveVolumes() {
  try {
    window.localStorage.setItem(VOLUME_STORAGE_KEY, JSON.stringify(volumes));
  } catch {
    // 保存できなくても、このタブ内では調整した音量で動く
  }
}

/** 現在の音量（復元済みの値）。 */
export function getAudioVolumes(): AudioVolumes {
  ensureVolumesLoaded();
  return { ...volumes };
}

/** 音量を変えて即時に反映し、保存する。BGMの再生位置は変えない。 */
export function setAudioVolume(kind: VolumeKind, value: number) {
  ensureVolumesLoaded();
  const v = normalizeVolume(value);
  if (v === null) return;
  volumes[kind] = v;
  if (kind === "bgm") {
    for (const el of Object.values(bgmElements)) if (el) el.volume = v / 100;
  } else {
    if (whistle) whistle.volume = v / 100;
    if (sfxGain) sfxGain.gain.value = v / 100;
  }
  if (typeof window !== "undefined") saveVolumes();
}

/** 曲のURL → 再生用の要素。 */
const bgmElements: Record<string, HTMLAudioElement> = {};
let wanted: BgmSource | null = null;
/** 指定の世代。曲の切り替え・停止で進め、以前の指定の再生完了・再試行を無効にする。 */
let generation = 0;
/** 登録中の再試行を外す関数（登録していなければ null）。 */
let disarmUnlock: (() => void) | null = null;

function bgmElement({ url, loop }: BgmSource): HTMLAudioElement {
  let el = bgmElements[url];
  if (!el) {
    ensureVolumesLoaded();
    el = new Audio(url);
    el.volume = volumes.bgm / 100;
    el.preload = "auto";
    bgmElements[url] = el;
  }
  el.loop = loop;
  return el;
}

function stopBgm(url: string) {
  const el = bgmElements[url];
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
  const source = wanted;
  if (!source) return;
  const requested = generation;
  const retryLater = () => {
    if (requested === generation) armUnlock();
  };
  try {
    const result = bgmElement(source).play();
    result?.then(() => {
      // 再生を待つ間に別の曲へ移っていたら止める（同じ曲の指定し直しなら流したままにする）
      if (wanted?.url !== source.url) stopBgm(source.url);
    }, retryLater);
  } catch {
    retryLater();
  }
}

function armUnlock() {
  if (disarmUnlock || typeof window === "undefined") return;
  const requested = generation;
  const disarm = () => {
    window.removeEventListener("pointerdown", fire, true);
    window.removeEventListener("keydown", fire, true);
    disarmUnlock = null;
  };
  const fire = () => {
    // 外した後に届いた操作では何もしない
    if (requested !== generation) return;
    disarm();
    startWanted();
  };
  disarmUnlock = disarm;
  window.addEventListener("pointerdown", fire, true);
  window.addEventListener("keydown", fire, true);
}

/** 画面に対応する曲、または台本が指定した曲へ切り替える。null は無音。 */
export function setBgm(track: BgmTrack | BgmSource | null) {
  if (typeof window === "undefined") return;
  const source: BgmSource | null = typeof track === "string" ? { url: audioUrl(BGM_FILE[track]), loop: true } : track;
  const previous = wanted;
  wanted = source;
  if (source?.url === previous?.url && source?.session === previous?.session) {
    const el = source && bgmElements[source.url];
    if (el) el.loop = source.loop;
    return;
  }
  generation++;
  disarmUnlock?.();
  // 同じ曲の流し直しも含めて、いったんすべて止めてから指定の曲だけを流す
  Object.keys(bgmElements).forEach(stopBgm);
  startWanted();
}

/** すべてのBGMと再試行を破棄する。 */
export function disposeBgm() {
  generation++;
  wanted = null;
  disarmUnlock?.();
  Object.keys(bgmElements).forEach(stopBgm);
}

// 開発サーバーの更新で、更新前のモジュールの曲が流れ続けないようにする。
// dispose は更新を受け付けたモジュールでしか呼ばれないので、いったん受け付けてから読み込み元へ更新を引き継ぐ
if (import.meta.hot) {
  import.meta.hot.dispose(disposeBgm);
  import.meta.hot.accept(() => import.meta.hot?.invalidate());
}

// ---- 効果音 ----

let whistle: HTMLAudioElement | null = null;

/** 汽笛（「次のターンへ進む」「操作を確定する」を押した本人だけ）。要素は使い回し、毎回先頭から鳴らす。 */
export function playWhistle() {
  if (typeof window === "undefined") return;
  try {
    if (!whistle) {
      ensureVolumesLoaded();
      whistle = new Audio(audioUrl(WHISTLE_FILE));
    }
    whistle.volume = volumes.sfx / 100;
    whistle.currentTime = 0;
    void whistle.play().catch(() => undefined);
  } catch {
    // 再生に失敗しても画面操作は続ける
  }
}

let context: AudioContext | null = null;
/** Web Audio で生成する効果音の共通の出力ゲイン（効果音の音量）。 */
let sfxGain: GainNode | null = null;

function getContext(): AudioContext | null {
  if (typeof window === "undefined" || typeof AudioContext === "undefined") return null;
  try {
    if (!context) {
      ensureVolumesLoaded();
      context = new AudioContext();
      sfxGain = context.createGain();
      sfxGain.gain.value = volumes.sfx / 100;
      sfxGain.connect(context.destination);
    }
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
  if (!ctx || !sfxGain) return;
  // 消音（0%）のときは鳴らさない
  if (volumes.sfx === 0) return;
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
      osc.connect(amp).connect(sfxGain);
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
