/**
 * 画面の操作フェーズ（モック内の表示用）。
 * ready は協力プレイの Ready 待ち（列車の操作はできない）。ソロプレイは従来どおり ready を使わない。
 */
export type ScreenPhase = "ready" | "operation" | "closing" | "resolving" | "finished";

/** 盤面を開くモード。solo は従来の運行モック、coop は Ready 待ちから始める協力プレイ（模擬）。 */
export type BoardMode = "solo" | "coop";
