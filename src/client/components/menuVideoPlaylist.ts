/**
 * メニュー背景動画の再生リストと、背景を使う画面の判定（docs/22）。
 * 読み込み処理は持たない。
 */

export interface MenuVideo {
  id: string;
  url: string;
}

const video = (id: string): MenuVideo => ({
  id,
  url: `${import.meta.env.BASE_URL}video/menu/gemini_generated_video_${id}.mp4`,
});

/** 再生順。駅 → 田園 → 客車 → 港。最後まで再生したら先頭に戻る。 */
export const MENU_VIDEOS: readonly MenuVideo[] = [
  video("aed4e817"),
  video("7daa13b1"),
  video("13162bac"),
  video("8cc51fbe"),
];

/** 背景動画を流す画面。この画面どうしの移動では再生を続ける。 */
const VIDEO_SCREENS: readonly string[] = ["title", "soloMenu", "storyStages", "joining", "matching"];
/** 動画は流さないが、同じ背景の枠（静的背景）を使う画面。 */
const STATIC_SCREENS: readonly string[] = ["startupWarning", "coopExpired"];

export function isMenuVideoScreen(screenName: string): boolean {
  return VIDEO_SCREENS.includes(screenName);
}

export function isMenuShellScreen(screenName: string): boolean {
  return isMenuVideoScreen(screenName) || STATIC_SCREENS.includes(screenName);
}
