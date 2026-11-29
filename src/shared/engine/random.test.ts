import { describe, expect, it } from "vitest";
import { nextRandom, shuffle } from "./random";

const ITEMS = Array.from({ length: 20 }, (_, i) => i);

describe("random", () => {
  it("同じ状態からは同じ乱数が出て、値は [0, 1) に収まる", () => {
    const a = nextRandom(42);
    const b = nextRandom(42);
    expect(a).toEqual(b);
    expect(a.value).toBeGreaterThanOrEqual(0);
    expect(a.value).toBeLessThan(1);
    expect(nextRandom(a.state).value).not.toBe(a.value);
  });

  it("同じ種なら同じ並びになり、違う種なら違う並びになる", () => {
    expect(shuffle(ITEMS, 1)).toEqual(shuffle(ITEMS, 1));
    expect(shuffle(ITEMS, 1).items).not.toEqual(shuffle(ITEMS, 2).items);
  });

  it("要素の過不足なく並べ替え、入力は変更しない", () => {
    const input = [...ITEMS];
    const { items, state } = shuffle(input, 7);
    expect([...items].sort((x, y) => x - y)).toEqual(ITEMS);
    expect(input).toEqual(ITEMS);
    expect(state).not.toBe(7);
  });

  it("空の配列と1要素の配列は、状態を進めずにそのまま返す", () => {
    expect(shuffle([], 5)).toEqual({ items: [], state: 5 });
    expect(shuffle(["x"], 5)).toEqual({ items: ["x"], state: 5 });
  });
});
