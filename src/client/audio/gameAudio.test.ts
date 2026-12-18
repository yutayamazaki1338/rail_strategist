import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** 音量の検証用の偽 Audio。再生位置（currentTime）と音量だけを持つ。 */
class FakeAudio {
  static instances: FakeAudio[] = [];
  volume = 1;
  currentTime = 0;
  loop = false;
  preload = "";
  paused = true;
  constructor(public src: string) {
    FakeAudio.instances.push(this);
  }
  play() {
    this.paused = false;
    return Promise.resolve();
  }
  pause() {
    this.paused = true;
  }
}

class FakeGain {
  gain = { value: 1, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() };
  connect = vi.fn();
}

class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  state = "running";
  currentTime = 0;
  destination = {};
  gains: FakeGain[] = [];
  oscillators = 0;
  constructor() {
    FakeAudioContext.instances.push(this);
  }
  createGain() {
    const g = new FakeGain();
    this.gains.push(g);
    return g;
  }
  createOscillator() {
    this.oscillators++;
    return {
      type: "sine",
      frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      connect: (node: unknown) => node,
      start: vi.fn(),
      stop: vi.fn(),
    };
  }
  resume() {
    return Promise.resolve();
  }
}

const KEY = "rail_strategist.audioVolumes";

/** localStorage の代わり。throwing を指定すると、アクセスのたびに例外を投げる。 */
function makeStorage(initial: Record<string, string> = {}, throwing = false) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => {
      if (throwing) throw new Error("denied");
      return data.get(k) ?? null;
    },
    setItem: (k: string, v: string) => {
      if (throwing) throw new Error("denied");
      data.set(k, v);
    },
  };
}

type Storage = ReturnType<typeof makeStorage>;

/** 各テストで新しいモジュール（音量の状態を初期化した gameAudio）を読み込む。 */
async function load(storage: Storage | "none" = makeStorage()) {
  vi.resetModules();
  FakeAudio.instances = [];
  FakeAudioContext.instances = [];
  const win: Record<string, unknown> = {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  if (storage !== "none") win.localStorage = storage;
  vi.stubGlobal("window", win);
  vi.stubGlobal("Audio", FakeAudio);
  vi.stubGlobal("AudioContext", FakeAudioContext);
  return import("./gameAudio");
}

beforeEach(() => {
  vi.unstubAllGlobals();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("音量の初期値と範囲", () => {
  it("BGMと効果音の初期値は各100%", async () => {
    const audio = await load();
    expect(audio.getAudioVolumes()).toEqual({ bgm: 100, sfx: 100 });
  });

  it("0〜100の整数にそろえ、数値でない指定は無視する", async () => {
    const audio = await load();
    audio.setAudioVolume("bgm", 150);
    expect(audio.getAudioVolumes().bgm).toBe(100);
    audio.setAudioVolume("bgm", -5);
    expect(audio.getAudioVolumes().bgm).toBe(0);
    audio.setAudioVolume("sfx", 33.6);
    expect(audio.getAudioVolumes().sfx).toBe(34);
    audio.setAudioVolume("sfx", Number.NaN);
    expect(audio.getAudioVolumes().sfx).toBe(34);
  });

  it("getAudioVolumes は内部の値の写しを返す", async () => {
    const audio = await load();
    const v = audio.getAudioVolumes();
    v.bgm = 1;
    expect(audio.getAudioVolumes().bgm).toBe(100);
  });
});

describe("BGMと効果音の独立", () => {
  it("BGMだけ変えても効果音は変わらず、効果音だけ変えてもBGMは変わらない", async () => {
    const audio = await load();
    audio.setAudioVolume("bgm", 20);
    expect(audio.getAudioVolumes()).toEqual({ bgm: 20, sfx: 100 });
    audio.setAudioVolume("sfx", 70);
    expect(audio.getAudioVolumes()).toEqual({ bgm: 20, sfx: 70 });
  });

  it("作成済みのBGMはBGMの音量だけに従い、汽笛には影響しない", async () => {
    const audio = await load();
    audio.setBgm("title");
    audio.playWhistle();
    const [bgm, whistle] = FakeAudio.instances;
    audio.setAudioVolume("bgm", 30);
    expect(bgm!.volume).toBeCloseTo(0.3);
    expect(whistle!.volume).toBe(1);
    audio.setAudioVolume("sfx", 40);
    expect(bgm!.volume).toBeCloseTo(0.3);
    expect(whistle!.volume).toBeCloseTo(0.4);
  });

  it("次に作成するBGM・汽笛にも、設定済みの音量が反映される", async () => {
    const audio = await load();
    audio.setAudioVolume("bgm", 25);
    audio.setAudioVolume("sfx", 55);
    audio.setBgm("coop");
    audio.playWhistle();
    const [bgm, whistle] = FakeAudio.instances;
    expect(bgm!.volume).toBeCloseTo(0.25);
    expect(whistle!.volume).toBeCloseTo(0.55);
  });

  it("Web Audio の効果音は共通の出力ゲインで調整され、作成前の設定も引き継ぐ", async () => {
    const audio = await load();
    audio.setAudioVolume("sfx", 60);
    audio.playClick();
    const ctx = FakeAudioContext.instances[0]!;
    expect(ctx.gains[0]!.gain.value).toBeCloseTo(0.6);
    expect(ctx.oscillators).toBe(1);
    audio.setAudioVolume("sfx", 10);
    expect(ctx.gains[0]!.gain.value).toBeCloseTo(0.1);
    // BGMの変更は効果音の出力ゲインに影響しない
    audio.setAudioVolume("bgm", 0);
    expect(ctx.gains[0]!.gain.value).toBeCloseTo(0.1);
  });
});

describe("0%（消音）", () => {
  it("BGMを0%にすると音量0になり、効果音は鳴る", async () => {
    const audio = await load();
    audio.setBgm("title");
    audio.setAudioVolume("bgm", 0);
    expect(FakeAudio.instances[0]!.volume).toBe(0);
    audio.playClick();
    expect(FakeAudioContext.instances[0]!.oscillators).toBe(1);
  });

  it("効果音を0%にすると、生成音は鳴らさず汽笛は音量0になり、BGMは鳴る", async () => {
    const audio = await load();
    audio.setAudioVolume("sfx", 0);
    audio.playClick();
    audio.playSwitch();
    audio.playPhaseChange();
    audio.playPenalty();
    expect(FakeAudioContext.instances.flatMap((c) => c.oscillators)).toEqual(FakeAudioContext.instances.map(() => 0));
    audio.playWhistle();
    expect(FakeAudio.instances[0]!.volume).toBe(0);
    audio.setBgm("title");
    expect(FakeAudio.instances[1]!.volume).toBe(1);
    expect(FakeAudio.instances[1]!.paused).toBe(false);
  });
});

describe("BGMの再生位置", () => {
  it("音量を変えても、再生位置と再生状態は変わらない", async () => {
    const audio = await load();
    audio.setBgm("title");
    const bgm = FakeAudio.instances[0]!;
    bgm.currentTime = 42.5;
    audio.setAudioVolume("bgm", 10);
    audio.setAudioVolume("bgm", 0);
    audio.setAudioVolume("bgm", 80);
    expect(bgm.currentTime).toBe(42.5);
    expect(bgm.paused).toBe(false);
    expect(FakeAudio.instances).toHaveLength(1);
  });
});

describe("保存と復元", () => {
  it("変更した音量を保存し、再読み込み後の最初の再生より前に復元する", async () => {
    const storage = makeStorage();
    const first = await load(storage);
    first.setAudioVolume("bgm", 35);
    first.setAudioVolume("sfx", 0);
    expect(JSON.parse(storage.data.get(KEY)!)).toEqual({ bgm: 35, sfx: 0 });

    const second = await load(storage);
    second.setBgm("title");
    second.playWhistle();
    const [bgm, whistle] = FakeAudio.instances;
    expect(bgm!.volume).toBeCloseTo(0.35);
    expect(whistle!.volume).toBe(0);
    expect(second.getAudioVolumes()).toEqual({ bgm: 35, sfx: 0 });
  });

  it("壊れた保存値は既定値に戻し、使える項目だけ採用する", async () => {
    for (const raw of ["{not json", "null", "123", '"x"', "[]"]) {
      const audio = await load(makeStorage({ [KEY]: raw }));
      expect(audio.getAudioVolumes(), raw).toEqual({ bgm: 100, sfx: 100 });
    }
    const partial = await load(makeStorage({ [KEY]: JSON.stringify({ bgm: "loud", sfx: 250 }) }));
    expect(partial.getAudioVolumes()).toEqual({ bgm: 100, sfx: 100 });
    const mixed = await load(makeStorage({ [KEY]: JSON.stringify({ bgm: 40, sfx: null }) }));
    expect(mixed.getAudioVolumes()).toEqual({ bgm: 40, sfx: 100 });
  });

  it("保存先へアクセスできなくても例外にならず、そのタブ内では調整できる", async () => {
    const audio = await load(makeStorage({}, true));
    expect(audio.getAudioVolumes()).toEqual({ bgm: 100, sfx: 100 });
    expect(() => audio.setAudioVolume("bgm", 15)).not.toThrow();
    audio.setBgm("title");
    expect(audio.getAudioVolumes().bgm).toBe(15);
    expect(FakeAudio.instances[0]!.volume).toBeCloseTo(0.15);
  });

  it("localStorage が存在しない環境でも動作する", async () => {
    const audio = await load("none");
    expect(() => audio.setAudioVolume("sfx", 5)).not.toThrow();
    expect(audio.getAudioVolumes().sfx).toBe(5);
  });
});

describe("window がない環境", () => {
  it("読み込みと音量の読み書きで window に触れない", async () => {
    vi.resetModules();
    vi.stubGlobal("window", undefined);
    const audio = await import("./gameAudio");
    expect(audio.getAudioVolumes()).toEqual({ bgm: 100, sfx: 100 });
    expect(() => audio.setAudioVolume("bgm", 10)).not.toThrow();
    expect(audio.getAudioVolumes().bgm).toBe(10);
  });
});

describe("起動時の再生制御（音量注意画面から「了解」まで）", () => {
  // 失敗しても play のスパイを次のテストへ残さない
  afterEach(() => vi.restoreAllMocks());
  const listenerCalls = (fn: unknown) => vi.mocked(fn as typeof window.addEventListener).mock.calls;

  it("無音の指定中は、音声を作らず再生も再試行の登録もしない", async () => {
    const audio = await load();
    const playSpy = vi.spyOn(FakeAudio.prototype, "play");
    audio.setBgm(null);
    await Promise.resolve();
    expect(FakeAudio.instances).toHaveLength(0);
    expect(playSpy).not.toHaveBeenCalled();
    expect(listenerCalls(window.addEventListener)).toHaveLength(0);
  });

  it("タイトル曲を連続で指定しても、音声は1つで再生は1回にとどまる", async () => {
    const audio = await load();
    const playSpy = vi.spyOn(FakeAudio.prototype, "play");
    audio.setBgm("title");
    audio.setBgm("title");
    await Promise.resolve();
    expect(FakeAudio.instances).toHaveLength(1);
    expect(playSpy).toHaveBeenCalledTimes(1);
  });

  it("再生が拒否されても例外にならず、次の操作で再試行できる（再試行の登録は拒否の後だけ）", async () => {
    const audio = await load();
    const playSpy = vi.spyOn(FakeAudio.prototype, "play").mockRejectedValueOnce(new Error("NotAllowedError"));
    expect(() => audio.setBgm("title")).not.toThrow();
    // 拒否されるまでは再試行を登録しない
    expect(listenerCalls(window.addEventListener)).toHaveLength(0);
    await vi.waitFor(() => expect(listenerCalls(window.addEventListener)).toHaveLength(2));
    const calls = listenerCalls(window.addEventListener);
    expect(calls.map((c) => c[0]).sort()).toEqual(["keydown", "pointerdown"]);
    expect(FakeAudio.instances[0]!.paused).toBe(true);

    // 次の操作（登録された処理）で、同じ曲の再生を再度試みる
    const fire = calls[0]![1] as () => void;
    fire();
    expect(playSpy).toHaveBeenCalledTimes(2);
    expect(FakeAudio.instances).toHaveLength(1);
    await Promise.resolve();
    expect(FakeAudio.instances[0]!.paused).toBe(false);
    // 再試行の登録は外れる
    expect(listenerCalls(window.removeEventListener).map((c) => c[0]).sort()).toEqual(["keydown", "pointerdown"]);
  });

  it("BGMが0%なら、再生を試みても音量0のまま（保存済みの音量を最初から適用する）", async () => {
    const audio = await load(makeStorage({ [KEY]: JSON.stringify({ bgm: 0, sfx: 100 }) }));
    audio.setBgm("title");
    expect(FakeAudio.instances[0]!.volume).toBe(0);
    expect(FakeAudio.instances[0]!.paused).toBe(false);
  });
});

describe("ストーリーのBGM", () => {
  const first = { url: "/assets/first.mp3", loop: true };
  const second = { url: "/assets/second.mp3", loop: true };
  const playing = () => FakeAudio.instances.filter((a) => !a.paused);

  it("指定した曲のURLとループ設定で再生し、保存した音量を反映する", async () => {
    const audio = await load(makeStorage({ [KEY]: JSON.stringify({ bgm: 40, sfx: 100 }) }));
    audio.setBgm({ url: "/assets/once.mp3", loop: false });
    const bgm = FakeAudio.instances[0]!;
    expect(bgm.src).toBe("/assets/once.mp3");
    expect(bgm.loop).toBe(false);
    expect(bgm.paused).toBe(false);
    expect(bgm.volume).toBeCloseTo(0.4);
    audio.setAudioVolume("bgm", 70);
    expect(bgm.volume).toBeCloseTo(0.7);
  });

  it("同じ曲の指定は再生位置を保ち、ループ設定だけを反映する", async () => {
    const audio = await load();
    const playSpy = vi.spyOn(FakeAudio.prototype, "play");
    audio.setBgm(first);
    const bgm = FakeAudio.instances[0]!;
    bgm.currentTime = 12;
    audio.setBgm({ ...first, loop: false });
    expect(bgm.currentTime).toBe(12);
    expect(bgm.loop).toBe(false);
    expect(FakeAudio.instances).toHaveLength(1);
    expect(playSpy).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  });

  it("曲を切り替えると前の曲を止め、同時に2曲は流れない", async () => {
    const audio = await load();
    audio.setBgm("title");
    audio.setBgm(first);
    audio.setBgm(second);
    await Promise.resolve();
    expect(playing().map((a) => a.src)).toEqual([second.url]);
  });

  it("停止後はタイトル曲へ切り替えられ、同じ曲を指定し直すと先頭から流れる", async () => {
    const audio = await load();
    audio.setBgm(first);
    const bgm = FakeAudio.instances[0]!;
    bgm.currentTime = 30;
    audio.setBgm(null);
    expect(playing()).toHaveLength(0);
    expect(bgm.currentTime).toBe(0);
    audio.setBgm("title");
    expect(playing()).toHaveLength(1);
    expect(playing()[0]!.src).toContain("audio/evening-commute.mp3");
    expect(playing()[0]!.loop).toBe(true);
    audio.setBgm(first);
    expect(playing().map((a) => a.src)).toEqual([first.url]);
    expect(bgm.currentTime).toBe(0);
  });
});

describe("BGMは最大1曲（切り替え後に届く以前の要求）", () => {
  const stage = { url: "/assets/stage.mp3", loop: true, session: 1 };
  const other = { url: "/assets/other.mp3", loop: true, session: 2 };
  const playing = () => FakeAudio.instances.filter((a) => !a.paused).map((a) => a.src);

  /** play() の完了を手動で決める。要求の時点で再生状態になり、拒否したら停止に戻る。 */
  function controlPlay() {
    const requests: { resolve: () => void; reject: () => Promise<void> }[] = [];
    vi.spyOn(FakeAudio.prototype, "play").mockImplementation(function (this: FakeAudio) {
      this.paused = false;
      return new Promise<void>((resolve, reject) => {
        requests.push({
          resolve: () => resolve(),
          reject: async () => {
            this.paused = true;
            reject(new Error("NotAllowedError"));
            await Promise.resolve();
          },
        });
      });
    });
    return requests;
  }

  /** 登録中の再試行を実際に保持する window。gesture() はユーザー操作にあたる。 */
  async function loadWithListeners() {
    const audio = await load();
    const listeners = new Set<() => void>();
    vi.mocked(window.addEventListener).mockImplementation((_type, fn) => void listeners.add(fn as () => void));
    vi.mocked(window.removeEventListener).mockImplementation((_type, fn) => void listeners.delete(fn as () => void));
    return { audio, listeners, gesture: () => [...listeners].forEach((fn) => fn()) };
  }

  afterEach(() => vi.restoreAllMocks());

  it("入場・退出を繰り返しても、タイトル曲かステージの曲の1曲だけが流れる", async () => {
    const audio = await load();
    audio.setBgm("title");
    for (let run = 0; run < 3; run++) {
      audio.setBgm(null);
      expect(playing()).toEqual([]);
      audio.setBgm(stage);
      expect(playing()).toEqual([stage.url]);
      audio.setBgm("title");
      expect(playing()).toHaveLength(1);
      expect(playing()[0]).toContain("evening-commute");
    }
    // 同じ曲の要素は使い回し、増えない
    expect(FakeAudio.instances).toHaveLength(2);
  });

  it("切り替え後に以前の再生が完了しても、前の曲は流れない", async () => {
    const audio = await load();
    const requests = controlPlay();
    audio.setBgm("title");
    audio.setBgm(stage);
    FakeAudio.instances[0]!.paused = false; // 遅れて再生が始まった状態
    requests[0]!.resolve();
    await Promise.resolve();
    expect(playing()).toEqual([stage.url]);
  });

  it("切り替え後に届く以前の拒否では、再試行を登録しない", async () => {
    const { audio, listeners, gesture } = await loadWithListeners();
    const requests = controlPlay();
    audio.setBgm("title");
    audio.setBgm(stage);
    await requests[0]!.reject();
    expect(listeners.size).toBe(0);
    gesture();
    expect(playing()).toEqual([stage.url]);
    expect(requests).toHaveLength(2);
  });

  it("切り替え前に登録した再試行は外れ、後から呼ばれても旧曲を再生しない", async () => {
    const { audio, listeners } = await loadWithListeners();
    const requests = controlPlay();
    audio.setBgm("title");
    await requests[0]!.reject();
    const stale = [...listeners];
    expect(stale).not.toHaveLength(0);
    audio.setBgm(stage);
    expect(listeners.size).toBe(0);
    stale.forEach((fn) => fn());
    expect(playing()).toEqual([stage.url]);
    expect(requests).toHaveLength(2);
  });

  it("同じURLへの再入場には、前回の要求の拒否が干渉しない", async () => {
    const { audio, listeners } = await loadWithListeners();
    const requests = controlPlay();
    audio.setBgm(stage);
    audio.setBgm(null);
    audio.setBgm(stage);
    // 前回の拒否では再試行を登録せず、今回の要求の完了もそのまま反映する
    await requests[0]!.reject();
    expect(listeners.size).toBe(0);
    FakeAudio.instances[0]!.paused = false;
    requests[1]!.resolve();
    await Promise.resolve();
    expect(playing()).toEqual([stage.url]);
  });

  it("再生区間が変わると同じ曲でも先頭から流し、同じ区間では位置を保つ", async () => {
    const audio = await load();
    audio.setBgm(stage);
    const bgm = FakeAudio.instances[0]!;
    bgm.currentTime = 20;
    audio.setBgm({ ...stage });
    expect(bgm.currentTime).toBe(20);
    audio.setBgm({ ...stage, session: 5 });
    expect(bgm.currentTime).toBe(0);
    expect(playing()).toEqual([stage.url]);
    audio.setBgm(other);
    expect(playing()).toEqual([other.url]);
  });

  it("disposeBgm は曲と再試行を破棄する（開発サーバーの更新）", async () => {
    const { audio, listeners } = await loadWithListeners();
    const requests = controlPlay();
    audio.setBgm("title");
    await requests[0]!.reject();
    const stale = [...listeners];
    audio.disposeBgm();
    expect(listeners.size).toBe(0);
    stale.forEach((fn) => fn());
    expect(requests).toHaveLength(1);
    audio.setBgm(stage);
    audio.disposeBgm();
    expect(playing()).toEqual([]);
  });
});
