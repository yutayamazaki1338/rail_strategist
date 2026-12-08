/**
 * 画面の操作フェーズ（モック内の表示用）。
 * ready は協力プレイの Ready 待ち（列車の操作はできない）。ソロプレイは従来どおり ready を使わない。
 */
export type ScreenPhase = "ready" | "operation" | "closing" | "resolving" | "finished";
