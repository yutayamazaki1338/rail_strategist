/**
 * 種を固定できる乱数と、それを使ったシャッフル（docs/07 2.1章）。
 *
 * 乱数の状態は 32bit の整数1つで、GameState.rngState に持たせる。
 * 同じ状態からは同じ結果になるため、サーバーの解決結果をテストで再現できる。
 * 関数はどれも入力を変更せず、新しい値と次の状態を返す。
 */

/** 乱数を1つ取り出す（mulberry32）。value は [0, 1) の小数。 */
export function nextRandom(state: number): { value: number; state: number } {
  const next = (state + 0x6d2b79f5) >>> 0;
  let t = next;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return { value: ((t ^ (t >>> 14)) >>> 0) / 4294967296, state: next };
}

/** 配列をシャッフルした新しい配列を返す（Fisher–Yates）。 */
export function shuffle<T>(items: readonly T[], state: number): { items: T[]; state: number } {
  const result = [...items];
  let current = state;
  for (let i = result.length - 1; i > 0; i--) {
    const r = nextRandom(current);
    current = r.state;
    const j = Math.floor(r.value * (i + 1));
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return { items: result, state: current };
}
