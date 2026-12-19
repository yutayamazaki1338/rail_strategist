/**
 * ソロの入室画面（docs/12_solo_integration_design.md）。
 * 画面を開くと対戦ルームを作って入室し、初期状態を受け取ったら onJoined を呼ぶ。
 * 失敗したらエラーを表示し、タイトルへ戻れるようにする。
 */

import { useEffect, useState } from "react";
import type { RoomSession } from "../network/roomClient";
import { joinSoloRoom } from "../network/roomClient";
import { SatireNotes } from "./MenuSatire";
import "./Screens.css";

export function SoloJoinScreen({ onJoined, onCancel }: { onJoined: (session: RoomSession) => void; onCancel: () => void }) {
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    joinSoloRoom().then(
      (session) => {
        // 入室完了より先に画面を離れていたら、作ったルームから出る
        if (active) onJoined(session);
        else void session.leave();
      },
      (e: unknown) => {
        if (active) setError(e instanceof Error ? e.message : String(e));
      },
    );
    return () => {
      active = false;
    };
    // 画面を開いたときに一度だけ入室する
  }, []);

  return (
    <div className="sc-screen sc-satire-screen">
      <div className="sc-frame sc-frame--narrow">
        <header className="sc-board sc-board--small">
          <span className="sc-board__kind">ソロプレイ</span>
          <h1 className="sc-board__title sc-board__title--small">RAIL STRATEGIST</h1>
        </header>

        <section className="sc-search" aria-live="polite">
          {error === null ? (
            <p className="sc-search__label">
              入室しています
              <span className="sc-dots" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
            </p>
          ) : (
            <>
              <span className="sc-board__kind">お知らせ</span>
              <p className="sc-search__label">入室できませんでした</p>
              <p className="sc-search__note">{error}</p>
            </>
          )}
          <button type="button" className="sc-secondary" onClick={onCancel}>
            {error === null ? "キャンセルしてタイトルへ" : "タイトルへ戻る"}
          </button>
        </section>

        <SatireNotes state={error === null ? "joining" : "joinError"} />
      </div>
    </div>
  );
}
