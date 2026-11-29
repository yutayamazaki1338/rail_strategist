/**
 * 協力プレイのマッチング画面（モック。通信なし）。
 * 1. 「相手を探しています」と残り時間（60 秒から1秒ずつ）を表示する。
 * 2. 検索開始から5秒で模擬マッチを成立させ、「マッチ成立」「あなたはA社」と「運行開始」を表示する。
 * 3. 検索中はキャンセルしてタイトルへ戻れる。キャンセルした検索は成立しない（mockMatchmaking.ts）。
 * 60 秒満了時の処理・Bot への切り替えは範囲外。
 */

import { useEffect, useReducer, useRef } from "react";
import type { CompanyId } from "../../shared/types/game";
import { MATCH_WAIT_LIMIT_SEC, initialMatchingState, matchingReducer } from "../mocks/mockMatchmaking";
import "./Screens.css";

/** タイマー通知の間隔（ms）。1秒の切り替わりを取りこぼさないよう細かめにする。 */
const TICK_MS = 200;

export function MatchingScreen({ onCancel, onStart }: { onCancel: () => void; onStart: (company: CompanyId) => void }) {
  const [state, dispatch] = useReducer(matchingReducer, initialMatchingState);
  const searchSeq = useRef(0);

  // 画面を開いたら検索を始める（開くたびに 60 秒からやり直す）
  useEffect(() => {
    searchSeq.current += 1;
    dispatch({ type: "start", searchId: searchSeq.current, now: Date.now() });
    return () => dispatch({ type: "cancel" });
  }, []);

  // 検索中だけタイマーを動かす。検索が変わる・終わるとタイマーを止める
  const activeSearchId = state.status === "searching" ? state.searchId : null;
  useEffect(() => {
    if (activeSearchId === null) return;
    const timer = window.setInterval(
      () => dispatch({ type: "tick", searchId: activeSearchId, now: Date.now() }),
      TICK_MS,
    );
    return () => window.clearInterval(timer);
  }, [activeSearchId]);

  const handleCancel = () => {
    dispatch({ type: "cancel" });
    onCancel();
  };

  return (
    <div className="sc-screen">
      <div className="sc-frame sc-frame--narrow">
        <header className="sc-board sc-board--small">
          <span className="sc-board__kind">協力プレイ</span>
          <h1 className="sc-board__title sc-board__title--small">RAIL STRATEGIST</h1>
        </header>

        {state.status === "matched" ? (
          <section className="sc-match" aria-live="polite">
            <div className="sc-match__stamp">マッチ成立</div>
            <p className="sc-match__role">
              あなたは <span className="sc-board__tag sc-board__tag--a">{state.company}社</span>
            </p>
            <ul className="sc-match__list">
              <li>
                <span>A社</span>
                <b>あなた</b>
              </li>
              <li>
                <span>B社</span>
                <b>相手（模擬）・準備完了</b>
              </li>
            </ul>
            <button type="button" className="sc-primary" onClick={() => onStart(state.company)}>
              運行開始 ▶
            </button>
          </section>
        ) : (
          <section className="sc-search" aria-live="polite">
            <p className="sc-search__label">
              相手を探しています
              <span className="sc-dots" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
            </p>
            <div className="sc-flap" aria-label={`残り${state.status === "searching" ? state.remainingSec : MATCH_WAIT_LIMIT_SEC}秒`}>
              {String(state.status === "searching" ? state.remainingSec : MATCH_WAIT_LIMIT_SEC)
                .padStart(2, "0")
                .split("")
                .map((d, i) => (
                  <span key={i} className="sc-flap__digit">
                    {d}
                  </span>
                ))}
              <span className="sc-flap__unit">秒</span>
            </div>
            <p className="sc-search__note">待機の上限は {MATCH_WAIT_LIMIT_SEC} 秒です。</p>
            <button type="button" className="sc-secondary" onClick={handleCancel}>
              キャンセルしてタイトルへ
            </button>
          </section>
        )}
      </div>
    </div>
  );
}
