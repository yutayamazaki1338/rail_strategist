import { describe, expect, it } from "vitest";
import { createInitialSampleBoardState } from "../fixtures/sampleBoardState";
import type { GameState } from "../types/game";
import { shuffleInitialDecks } from "./startGame";

const normalIds = (s: GameState) => s.decks.A.normal.drawPile.map((c) => c.id);

describe("shuffleInitialDecks", () => {
  it("山札をシャッフルし、同じ種なら同じ並びになる（カードの内訳は変わらない）", () => {
    const plain = createInitialSampleBoardState();
    const a = shuffleInitialDecks(plain, 123);
    expect(shuffleInitialDecks(plain, 123)).toEqual(a);
    expect(normalIds(a)).not.toEqual(normalIds(plain));
    expect([...normalIds(a)].sort()).toEqual([...normalIds(plain)].sort());
    expect(a.rngState).not.toBe(0);
  });

  it("違う種なら違う並びになり、入力は変更しない", () => {
    const plain = createInitialSampleBoardState();
    const before = structuredClone(plain);
    expect(normalIds(shuffleInitialDecks(plain, 1))).not.toEqual(normalIds(shuffleInitialDecks(plain, 2)));
    expect(plain).toEqual(before);
  });

  it("サンプル盤面はシャッフル前のカード表の並びで、乱数の状態は 0 で始まる", () => {
    expect(createInitialSampleBoardState().rngState).toBe(0);
  });
});
