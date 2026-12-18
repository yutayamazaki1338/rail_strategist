/**
 * メニューの背景動画（docs/22）。装飾専用で、操作もフォーカスもできない。
 * 動画の読み込みと再生はマウント後に始め、アンマウントで解放する。
 * 動きを減らす設定では動画を使わず、タブが非表示の間は再生と切り替えを止める。
 */

import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  createMenuVideoPlayback,
  MENU_VIDEO_FADE_MS,
  type MenuVideoPlayback,
  type MenuVideoState,
} from "./menuVideoPlayback";
import { MENU_VIDEOS } from "./menuVideoPlaylist";
import "./MenuBackground.css";

export function MenuBackground() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<MenuVideoState>("loading");

  useEffect(() => {
    const media = videoRef.current;
    if (!media) return;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let playback: MenuVideoPlayback | null = null;

    const stop = () => {
      playback?.dispose();
      playback = null;
      setState("loading");
    };
    const followVisibility = () => {
      if (document.visibilityState === "hidden") playback?.pause();
      else playback?.resume();
    };
    const followMotion = () => {
      if (reducedMotion.matches) {
        stop();
      } else if (!playback) {
        playback = createMenuVideoPlayback({ media, playlist: MENU_VIDEOS, onStateChange: setState });
        // 非表示で始まる場合に読み込まないよう、開始より先に表示状態を反映する
        followVisibility();
        playback.start();
      }
    };

    followMotion();
    reducedMotion.addEventListener("change", followMotion);
    document.addEventListener("visibilitychange", followVisibility);
    return () => {
      reducedMotion.removeEventListener("change", followMotion);
      document.removeEventListener("visibilitychange", followVisibility);
      stop();
    };
  }, []);

  return (
    <div
      className={`sc-menu-bg is-${state}`}
      style={{ "--menu-video-fade": `${MENU_VIDEO_FADE_MS}ms` } as CSSProperties}
      aria-hidden="true"
    >
      <video ref={videoRef} muted playsInline preload="none" tabIndex={-1} disablePictureInPicture />
    </div>
  );
}
