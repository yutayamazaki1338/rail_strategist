/**
 * ゲーム開始時の処理（docs/07 2.1章）。
 * 初期状態（カード表の並びの山札）を受け取り、種で乱数を始めて山札をシャッフルする。
 */

import type { GameState } from "../types/game";
import { COMPANY_IDS } from "../types/game";
import { DECK_KINDS } from "../types/passenger";
import { shuffle } from "./random";

/**
 * 乱数の状態を seed で始め、各社の山札を（会社 → 通常・緑・青・黄の順に）シャッフルした新しい状態を返す。
 * 同じ初期状態と同じ seed からは同じ結果になる。入力は変更しない。
 */
export function shuffleInitialDecks(prev: GameState, seed: number): GameState {
  const state = structuredClone(prev);
  let rngState = seed >>> 0;
  for (const company of COMPANY_IDS) {
    for (const kind of DECK_KINDS) {
      const deck = state.decks[company][kind];
      const shuffled = shuffle(deck.drawPile, rngState);
      deck.drawPile = shuffled.items;
      rngState = shuffled.state;
    }
  }
  state.rngState = rngState;
  return state;
}
