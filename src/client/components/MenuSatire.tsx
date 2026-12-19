/**
 * メニューの風刺文の表示（docs/22 9章）。読み物だけで、操作・フォーカス・ライブ通知は持たない。
 * 印や見出しの飾りは CSS（MenuSatire.css）で付ける。
 */

import { SCREEN_SATIRE, TITLE_SATIRE, type SatireNote, type SatireRegionName, type SatireState } from "./menuSatireContent";
import "./MenuSatire.css";

function Note({ note, lead = false }: { note: SatireNote; lead?: boolean }) {
  return (
    <p className={`sat sat--${note.kind}${lead ? " sat--lead" : ""}`} data-satire-id={note.id}>
      {note.struck && <del>{note.struck}</del>}
      {note.text}
    </p>
  );
}

/** タイトル画面の、指定した領域の掲示物。 */
export function SatireRegion({ region }: { region: SatireRegionName }) {
  return (
    <div className={`sat-region sat-region--${region}`}>
      {TITLE_SATIRE.filter((note) => note.region === region).map((note) => (
        <Note key={note.id} note={note} lead={note.priority === 1} />
      ))}
    </div>
  );
}

/** タイトル以外の画面の、状態に応じた書き込み。 */
export function SatireNotes({ state }: { state: SatireState }) {
  return (
    <div className="sat-notes">
      {SCREEN_SATIRE[state].map((note) => (
        <Note key={note.id} note={note} />
      ))}
    </div>
  );
}
