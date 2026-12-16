/**
 * サーバーでの難易度プリセットの読み込み（docs/16 4章）。
 *
 * 固定の設定ファイル（config/presets/normal.json）を読み、盤面に照らして検証した設定を返す。
 * ファイルがない・JSON が壊れている・検証に失敗したときは例外を投げる（検証用データへのフォールバックはしない）。
 * 呼び出し側（ルーム）は戻り値を自分のコピーとして保持する。読み込み後に JSON を書き換えても、保持した設定は変わらない。
 * クライアントへ設定ファイル全体は配信しない。
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createFullBoard } from "../../shared/board/fullBoard";
import { validatePreset } from "../../shared/engine/validatePreset";
import type { DifficultyPreset } from "../../shared/types/game";

/** 単一プリセット（normal）の設定ファイル。src/server/engine から見て、リポジトリ直下の config/presets 以下。 */
export const DEFAULT_PRESET_PATH = fileURLToPath(new URL("../../../config/presets/normal.json", import.meta.url));

/** プリセットを読み込んで検証する。失敗時は理由を含む Error を投げる。 */
export function loadPreset(path: string = DEFAULT_PRESET_PATH): DifficultyPreset {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (e) {
    throw new Error(`プリセットファイルを読み込めません: ${path}`, { cause: e });
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new Error(`プリセットファイルの JSON が不正です: ${path}`, { cause: e });
  }

  const result = validatePreset(raw, createFullBoard());
  if (!result.ok) {
    throw new Error(`プリセットの検証に失敗しました（${path}）:\n- ${result.errors.join("\n- ")}`);
  }
  return result.preset;
}
