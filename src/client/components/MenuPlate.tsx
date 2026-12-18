/**
 * メニューの選択項目（docs/22 M-03、M-06）。タイトル、ソロのモード選択・ステージ選択で使う。
 * スタイルは Screens.css。
 */

export function MenuPlate({
  name,
  reading,
  description,
  enabled = true,
  onClick,
}: {
  name: string;
  /** 英字などの添え書き。 */
  reading?: string;
  description: string;
  /** false なら押せない「準備中」の表示にする。 */
  enabled?: boolean;
  onClick?: () => void;
}) {
  return (
    <button type="button" className={`sc-plate${enabled ? "" : " is-disabled"}`} onClick={onClick} disabled={!enabled}>
      <span className="sc-plate__body">
        <span className="sc-plate__name">{name}</span>
        {reading && <span className="sc-plate__reading">{reading}</span>}
      </span>
      <span className="sc-plate__desc">{description}</span>
      {enabled ? (
        <span className="sc-plate__go" aria-hidden="true">
          ▶
        </span>
      ) : (
        <span className="sc-plate__badge">準備中</span>
      )}
    </button>
  );
}
