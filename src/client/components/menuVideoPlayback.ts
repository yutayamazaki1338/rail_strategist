/**
 * メニュー背景動画の再生制御（docs/22 5章）。React には依存しない。
 * 1本の動画要素で「再生 → フェードアウト → 次の素材 → フェードイン」を繰り返す。
 * - 読み込み失敗・デコード失敗・時間超過の素材は、この制御がある間は飛ばす。全件失敗したら静的背景で止まる。
 * - 自動再生の拒否は、素材を変えても解決しないので、すぐに静的背景にする。
 * - 素材の切り替えや破棄より前のイベント・Promise・タイマーは、世代番号で無視する。
 */

import type { MenuVideo } from "./menuVideoPlaylist";

/** フェードの時間。CSS のトランジションにも同じ値を渡す。 */
export const MENU_VIDEO_FADE_MS = 300;
/** 再生が始まらないまま、次の素材へ移るまでの時間。 */
export const MENU_VIDEO_LOAD_TIMEOUT_MS = 10_000;

/**
 * loading：次の素材を準備中（静的背景） / visible：再生中（動画を表示） /
 * fading：再生し終えてフェードアウト中 / fallback：再生をあきらめた（静的背景）。
 */
export type MenuVideoState = "loading" | "visible" | "fading" | "fallback";

type MediaEventName = "playing" | "ended" | "error";

/** 制御が使う HTMLVideoElement の部分。 */
export interface MenuMediaPort {
  src: string;
  muted: boolean;
  defaultMuted: boolean;
  volume: number;
  loop: boolean;
  playsInline: boolean;
  play(): Promise<void>;
  pause(): void;
  load(): void;
  removeAttribute(name: string): void;
  addEventListener(type: MediaEventName, listener: () => void): void;
  removeEventListener(type: MediaEventName, listener: () => void): void;
}

export interface MenuVideoTimers {
  set(callback: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const defaultTimers: MenuVideoTimers = {
  set: (callback, ms) => globalThis.setTimeout(callback, ms),
  clear: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export interface MenuVideoPlayback {
  start(): void;
  /** 再生と切り替えを止める。開始前に呼ぶと、resume まで読み込まない。 */
  pause(): void;
  resume(): void;
  /** 動画を解放する。何度呼んでもよい。 */
  dispose(): void;
}

export function createMenuVideoPlayback({
  media,
  playlist,
  timers = defaultTimers,
  onStateChange,
}: {
  media: MenuMediaPort;
  playlist: readonly MenuVideo[];
  timers?: MenuVideoTimers;
  onStateChange: (state: MenuVideoState) => void;
}): MenuVideoPlayback {
  const failed = new Set<number>();
  let index = 0;
  let state: MenuVideoState = "loading";
  let started = false;
  let paused = false;
  let disposed = false;
  /** 現在の素材の世代。切り替え・解放のたびに進める。 */
  let generation = 0;
  /** 現在の素材に登録したイベントを外す。素材を読み込んでいなければ null。 */
  let detach: (() => void) | null = null;
  let timer: unknown = null;

  const setState = (next: MenuVideoState) => {
    state = next;
    onStateChange(next);
  };

  const clearTimer = () => {
    if (timer !== null) timers.clear(timer);
    timer = null;
  };

  const setTimer = (callback: () => void, ms: number) => {
    clearTimer();
    const owner = generation;
    timer = timers.set(() => {
      if (owner !== generation) return;
      timer = null;
      callback();
    }, ms);
  };

  /** 現在の素材のイベントとタイマーを無効にする。 */
  const retire = () => {
    generation += 1;
    clearTimer();
    detach?.();
    detach = null;
  };

  const release = () => {
    retire();
    media.pause();
    media.removeAttribute("src");
    media.load();
  };

  const giveUp = () => {
    release();
    setState("fallback");
  };

  /** 現在の位置より後ろ（末尾の次は先頭）で、失敗していない素材へ移る。 */
  const advance = () => {
    for (let step = 1; step <= playlist.length; step += 1) {
      const next = (index + step) % playlist.length;
      if (!failed.has(next)) {
        open(next);
        return;
      }
    }
    giveUp();
  };

  const fail = () => {
    failed.add(index);
    advance();
  };

  /** 再生を始める。waiting なら、始まらないまま時間が過ぎたときに失敗とする。 */
  const play = (waiting: boolean) => {
    const owner = generation;
    if (waiting) setTimer(fail, MENU_VIDEO_LOAD_TIMEOUT_MS);
    media.play().catch((error: unknown) => {
      // 一時停止や切り替えで中断された再生は、失敗に数えない
      if (owner !== generation || paused) return;
      const name = error instanceof Error ? error.name : "";
      if (name === "AbortError") return;
      if (name === "NotAllowedError") giveUp();
      else fail();
    });
  };

  const open = (next: number) => {
    retire();
    index = next;
    const owner = generation;
    const listeners: [MediaEventName, () => void][] = [
      [
        "playing",
        () => {
          clearTimer();
          setState("visible");
        },
      ],
      [
        "ended",
        () => {
          setState("fading");
          if (!paused) setTimer(advance, MENU_VIDEO_FADE_MS);
        },
      ],
      ["error", fail],
    ];
    const guarded = listeners.map(([type, handle]) => {
      const listener = () => {
        if (owner === generation) handle();
      };
      media.addEventListener(type, listener);
      return [type, listener] as const;
    });
    detach = () => guarded.forEach(([type, listener]) => media.removeEventListener(type, listener));
    setState("loading");
    media.src = playlist[next]!.url;
    // 一時停止中は再生を始めず、resume に任せる
    if (!paused) play(true);
  };

  return {
    start() {
      if (started || disposed) return;
      started = true;
      media.muted = true;
      media.defaultMuted = true;
      media.volume = 0;
      media.loop = false;
      media.playsInline = true;
      if (playlist.length === 0) giveUp();
      else if (!paused) open(0);
    },
    pause() {
      if (paused || disposed) return;
      paused = true;
      clearTimer();
      media.pause();
    },
    resume() {
      if (!paused || disposed) return;
      paused = false;
      if (!started || state === "fallback") return;
      if (!detach) open(index);
      // 再生し終えたあとに止めていたら、同じ素材を流し直さず次へ進む
      else if (state === "fading") advance();
      // 表示中の素材は続きから再生する（読み込みの時間制限はかけない）
      else play(state === "loading");
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      release();
    },
  };
}
