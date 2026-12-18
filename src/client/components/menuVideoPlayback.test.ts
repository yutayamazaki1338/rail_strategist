/**
 * 背景動画の再生リストと再生制御の検証。偽の動画要素と偽タイマーを使う。
 * 実際のデコードやブラウザの自動再生制限はここでは再現せず、実ブラウザで確認する。
 */

import { existsSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMenuVideoPlayback,
  MENU_VIDEO_FADE_MS,
  MENU_VIDEO_LOAD_TIMEOUT_MS,
  type MenuMediaPort,
  type MenuVideoState,
} from "./menuVideoPlayback";
import { isMenuShellScreen, isMenuVideoScreen, MENU_VIDEOS } from "./menuVideoPlaylist";

type EventName = "playing" | "ended" | "error";

class FakeMedia implements MenuMediaPort {
  muted = false;
  defaultMuted = false;
  volume = 1;
  loop = true;
  playsInline = false;
  paused = true;
  /** src に設定した順。 */
  sources: string[] = [];
  /** src を設定した時点の音と再生の設定。 */
  settingsAtSource: unknown[] = [];
  private current = "";
  private listeners: Record<EventName, Set<() => void>> = { playing: new Set(), ended: new Set(), error: new Set() };

  get src() {
    return this.current;
  }
  set src(value: string) {
    this.current = value;
    this.sources.push(value);
    this.settingsAtSource.push([this.muted, this.defaultMuted, this.volume, this.loop, this.playsInline]);
  }
  play = vi.fn((): Promise<void> => {
    this.paused = false;
    return Promise.resolve();
  });
  pause = vi.fn(() => {
    this.paused = true;
  });
  load = vi.fn();
  removeAttribute = vi.fn((name: string) => {
    if (name === "src") this.current = "";
  });
  addEventListener(type: EventName, listener: () => void) {
    this.listeners[type].add(listener);
  }
  removeEventListener(type: EventName, listener: () => void) {
    this.listeners[type].delete(listener);
  }
  emit(type: EventName) {
    [...this.listeners[type]].forEach((listener) => listener());
  }
  listener(type: EventName) {
    return [...this.listeners[type]][0]!;
  }
  listenerCount() {
    return Object.values(this.listeners).reduce((sum, set) => sum + set.size, 0);
  }
}

const URLS = MENU_VIDEOS.map((video) => video.url);

function setup(media = new FakeMedia()) {
  const states: MenuVideoState[] = [];
  const playback = createMenuVideoPlayback({
    media,
    playlist: MENU_VIDEOS,
    onStateChange: (state) => states.push(state),
  });
  return { media, playback, states, state: () => states.at(-1) };
}

/** 再生を始めて、最後まで流し、次の素材へ移るまで進める。 */
function finish(media: FakeMedia) {
  media.emit("playing");
  media.emit("ended");
  vi.advanceTimersByTime(MENU_VIDEO_FADE_MS);
}

/** 再生 Promise の結果が反映されるのを待つ。 */
const settle = () => vi.advanceTimersByTimeAsync(0);

const rejection = (name: string) => Object.assign(new Error(name), { name });

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("再生リストと対象画面", () => {
  it("駅・田園・客車・港の順に、配置済みの4本を指す", () => {
    expect(MENU_VIDEOS.map((video) => video.id)).toEqual(["aed4e817", "7daa13b1", "13162bac", "8cc51fbe"]);
    expect(new Set(URLS).size).toBe(4);
    for (const url of URLS) {
      const file = url.slice(url.indexOf("video/menu/"));
      expect(existsSync(new URL(`../../../public/${file}`, import.meta.url))).toBe(true);
    }
  });

  it("動画を流す画面と、静的背景だけの画面を区別する", () => {
    for (const name of ["title", "soloMenu", "storyStages", "joining", "matching"]) {
      expect([isMenuVideoScreen(name), isMenuShellScreen(name)]).toEqual([true, true]);
    }
    for (const name of ["startupWarning", "coopExpired"]) {
      expect([isMenuVideoScreen(name), isMenuShellScreen(name)]).toEqual([false, true]);
    }
    for (const name of ["story", "game", "boardPreview"]) {
      expect([isMenuVideoScreen(name), isMenuShellScreen(name)]).toEqual([false, false]);
    }
  });
});

describe("連続再生", () => {
  it("音を消してから先頭を読み込み、再生が始まるまで動画を見せない", async () => {
    const { media, playback, state } = setup();
    playback.start();
    await settle();
    expect(media.sources).toEqual([URLS[0]]);
    expect(media.settingsAtSource[0]).toEqual([true, true, 0, false, true]);
    expect(state()).toBe("loading");
    media.emit("playing");
    expect(state()).toBe("visible");
  });

  it("フェードアウトしてから1本ずつ順に読み込み、最後の次は先頭に戻る", () => {
    const { media, playback, state } = setup();
    playback.start();
    media.emit("playing");
    media.emit("ended");
    expect(state()).toBe("fading");
    vi.advanceTimersByTime(MENU_VIDEO_FADE_MS - 1);
    expect(media.sources).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(state()).toBe("loading");
    finish(media);
    finish(media);
    finish(media);
    expect(media.sources).toEqual([...URLS, URLS[0]]);
    expect(media.listenerCount()).toBe(3);
  });

  it("再生中の素材は読み込みの時間制限で打ち切らない", () => {
    const { media, playback } = setup();
    playback.start();
    media.emit("playing");
    vi.advanceTimersByTime(MENU_VIDEO_LOAD_TIMEOUT_MS * 3);
    expect(media.sources).toHaveLength(1);
  });
});

describe("障害", () => {
  it("失敗した素材は、次の周でも読み込まない", () => {
    const { media, playback } = setup();
    playback.start();
    finish(media);
    media.emit("error");
    finish(media);
    finish(media);
    finish(media);
    expect(media.sources).toEqual([URLS[0], URLS[1], URLS[2], URLS[3], URLS[0], URLS[2]]);
  });

  it("全件失敗したら静的背景で止まり、再試行しない", () => {
    const { media, playback, state } = setup();
    playback.start();
    URLS.forEach(() => media.emit("error"));
    expect(state()).toBe("fallback");
    expect(media.src).toBe("");
    expect(media.listenerCount()).toBe(0);
    vi.advanceTimersByTime(MENU_VIDEO_LOAD_TIMEOUT_MS * 8);
    playback.pause();
    playback.resume();
    expect(media.sources).toEqual(URLS);
  });

  it("再生が始まらないまま時間が過ぎたら次へ進む", () => {
    const { media, playback } = setup();
    playback.start();
    vi.advanceTimersByTime(MENU_VIDEO_LOAD_TIMEOUT_MS);
    expect(media.sources).toEqual([URLS[0], URLS[1]]);
  });

  it("play() の失敗は次の素材へ進み、自動再生の拒否は静的背景にする", async () => {
    const broken = setup();
    broken.media.play.mockReturnValueOnce(Promise.reject(rejection("NotSupportedError")));
    broken.playback.start();
    await settle();
    expect(broken.media.sources).toEqual([URLS[0], URLS[1]]);

    const blocked = setup();
    blocked.media.play.mockReturnValueOnce(Promise.reject(rejection("NotAllowedError")));
    blocked.playback.start();
    await settle();
    expect(blocked.state()).toBe("fallback");
    expect(blocked.media.sources).toEqual([URLS[0]]);
  });

  it("切り替え前の Promise・イベントが遅れて届いても、現在の素材に影響しない", async () => {
    const { media, playback, state } = setup();
    let reject!: (error: Error) => void;
    media.play.mockReturnValueOnce(new Promise<void>((_, r) => (reject = r)));
    playback.start();
    const staleError = media.listener("error");
    media.emit("error");
    media.emit("playing");
    reject(rejection("NotSupportedError"));
    await settle();
    staleError();
    expect(state()).toBe("visible");
    expect(media.sources).toEqual([URLS[0], URLS[1]]);
  });
});

describe("一時停止と破棄", () => {
  it("開始前に止めると、再開するまで読み込まない", () => {
    const { media, playback } = setup();
    playback.pause();
    playback.start();
    expect(media.sources).toHaveLength(0);
    playback.resume();
    expect(media.sources).toEqual([URLS[0]]);
    expect(media.paused).toBe(false);
  });

  it("再生中に止めて再開すると、同じ素材を続ける", () => {
    const { media, playback, state } = setup();
    playback.start();
    media.emit("playing");
    playback.pause();
    expect(media.paused).toBe(true);
    playback.resume();
    expect(media.paused).toBe(false);
    expect(state()).toBe("visible");
    vi.advanceTimersByTime(MENU_VIDEO_LOAD_TIMEOUT_MS);
    expect(media.sources).toEqual([URLS[0]]);
  });

  it("切り替え途中で止めると進まず、再開で次へ進む", () => {
    const { media, playback } = setup();
    playback.start();
    media.emit("playing");
    media.emit("ended");
    playback.pause();
    vi.advanceTimersByTime(MENU_VIDEO_LOAD_TIMEOUT_MS);
    expect(media.sources).toHaveLength(1);
    playback.resume();
    expect(media.sources).toEqual([URLS[0], URLS[1]]);
  });

  it("読み込み中に止めると時間を数えず、中断された play() を失敗にしない", async () => {
    const { media, playback } = setup();
    media.play.mockReturnValueOnce(Promise.reject(rejection("AbortError")));
    playback.start();
    playback.pause();
    await settle();
    vi.advanceTimersByTime(MENU_VIDEO_LOAD_TIMEOUT_MS * 2);
    expect(media.sources).toEqual([URLS[0]]);
    playback.resume();
    vi.advanceTimersByTime(MENU_VIDEO_LOAD_TIMEOUT_MS);
    expect(media.sources).toEqual([URLS[0], URLS[1]]);
  });

  it("破棄すると解放し、二重破棄や遅れた解決で何も起きない", async () => {
    const { media, playback, states } = setup();
    let reject!: (error: Error) => void;
    media.play.mockReturnValueOnce(new Promise<void>((_, r) => (reject = r)));
    playback.start();
    playback.dispose();
    const count = states.length;
    playback.dispose();
    reject(rejection("NotSupportedError"));
    await settle();
    playback.start();
    playback.resume();
    vi.advanceTimersByTime(MENU_VIDEO_LOAD_TIMEOUT_MS);
    expect(states).toHaveLength(count);
    expect(media.src).toBe("");
    expect(media.paused).toBe(true);
    expect(media.listenerCount()).toBe(0);
    expect(media.load).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("同じ要素で破棄して作り直しても、イベントが重複しない", () => {
    const first = setup();
    first.playback.start();
    first.playback.dispose();
    const second = setup(first.media);
    second.playback.start();
    expect(first.media.listenerCount()).toBe(3);
    finish(first.media);
    expect(first.media.sources).toEqual([URLS[0], URLS[0], URLS[1]]);
  });
});
