/**
 * 運行画面の右側パネル（減点・操作ボタン・要請・警告・ヘルプ・ログ）。
 * BoardCanvas.tsx から切り出した表示専用コンポーネント。ターン進行の状態と処理は useBoardTurn.ts が持ち、
 * ここには表示に必要な値と操作用のコールバックだけを渡す。スタイルは BoardCanvas.css のクラスを使う。
 */

import { EXCLUSIVE_SOUND_ATTR } from "../audio/gameAudio";
import type { CompanyId, PenaltyKind, RequestState, ScoreState } from "../../shared/types/game";
import { COMPANY_IDS, PENALTY_KINDS, REQUEST_KINDS, getFinalTeamPenalty, getTeamPenaltyTotal } from "../../shared/types/game";
import { RESOLUTION_STEPS } from "../../shared/engine/resolveSampleTurn";
import type { RouteWarning } from "./boardOrders";
import type { TurnLog } from "./resolutionFx";
import { STEP_LABEL } from "./resolutionFx";

/** 主ボタン（Ready／次のターンへ／操作確定 など）。文言と押せるかは呼び出し側（モードごとの入口）が決める。 */
export interface PrimaryAction {
  label: string;
  disabled: boolean;
  /** true なら、呼び出し側が専用音（汽笛）を鳴らすので、共通クリック音の対象から外す。 */
  exclusiveSound?: boolean;
  onClick: () => void;
}

/** サーバー同期の協力プレイの同期状況（両社の Ready・操作確定、受付拒否、終了の理由）。 */
export interface SyncStatus {
  /** 自社の会社。「（あなた）」の表示に使う。 */
  company: CompanyId;
  ready: Record<CompanyId, boolean>;
  submitted: Record<CompanyId, boolean>;
  /** 直近の受付拒否の表示文言。 */
  rejection: string | null;
  /** 終了（正常・中断・切断）の表示文言。 */
  ended: string | null;
}

const PENALTY_LABEL: Record<PenaltyKind, string> = {
  overCapacity: "定員超過",
  blockedAhead: "閉塞",
  royalTrainStopped: "王宮列車停止",
  freightNotArrived: "貨物未到着",
  yellowNotDelivered: "黄色未輸送",
};

export function BoardSidePanel({
  score,
  primary,
  requests,
  turn,
  warnings,
  commitError,
  sync,
  helpNote,
  tutorialInstruction,
  log,
  onReset,
  onExit,
}: {
  score: ScoreState;
  primary: PrimaryAction;
  requests: RequestState;
  turn: number;
  warnings: RouteWarning[];
  /** 操作確定に失敗したときのメッセージ（なければ表示しない）。 */
  commitError?: string | null;
  /** サーバー同期の協力プレイだけが渡す。省略すると同期状況を表示しない。 */
  sync?: SyncStatus;
  /** 操作説明に加える補足。 */
  helpNote?: string;
  tutorialInstruction?: string;
  log: TurnLog | null;
  /** 省略すると「最初からやり直す」を出さない（確定状態がサーバー側にあるソロ・同期の協力プレイ）。 */
  onReset?: () => void;
  onExit?: () => void;
}) {
  return (
    <aside className="bc-side">
      {tutorialInstruction && (
        <section className="bc-card bc-help">
          <span className="bc-caption">この練習で試すこと</span>
          <p>{tutorialInstruction}</p>
        </section>
      )}
      <ScorePanel score={score} />
      <TurnControls primary={primary} onReset={onReset} onExit={onExit} exitToTutorial={Boolean(tutorialInstruction)} />
      {sync && <SyncPanel sync={sync} />}
      <RequestPanel requests={requests} turn={turn} />
      <CommitErrorPanel message={commitError} />
      <WarningPanel warnings={warnings} />
      <HelpPanel note={helpNote} />
      <LogPanel log={log} />
    </aside>
  );
}

/**
 * チーム減点と、種類ごとの件数（A社・B社の合算）。
 * 会社別の減点の合計から、黄色の輸送完了人数（1人につき1点）を差し引いた値（下限0）を内訳として示す。
 * 終了時の最終チーム減点（teamTotal）はこの差し引き後の値で、たとえば累積5点・輸送2人なら3点になる。
 */
function ScorePanel({ score }: { score: ScoreState }) {
  const { A, B } = score.byCompany;
  const total = getTeamPenaltyTotal(score.byCompany);
  const afterDeduction = getFinalTeamPenalty(score.byCompany, score.yellowTransported);
  return (
    <section className="bc-card bc-score">
      <span className="bc-caption">チーム減点</span>
      <strong className="bc-score__value">{score.teamTotal}</strong>
      <div className="bc-muted" aria-label="チーム減点の内訳">
        <p>
          A社 {A.total}点 ＋ B社 {B.total}点 ＝ {total}点
        </p>
        <p>
          黄色の輸送 {score.yellowTransported}人 → −{total - afterDeduction}点（下限0）
        </p>
        <p>差し引き後 {afterDeduction}点（終了時の最終減点）</p>
      </div>
      <div className="bc-score__chips">
        {PENALTY_KINDS.map((kind) => {
          const n = score.byCompany.A.counts[kind] + score.byCompany.B.counts[kind];
          return (
            <span key={kind} className={`bc-chip${n > 0 ? " is-hot" : ""}`}>
              {PENALTY_LABEL[kind]} {n}
            </span>
          );
        })}
      </div>
    </section>
  );
}

/** 主ボタン・やり直し・タイトルへ戻るのボタン。 */
function TurnControls({
  primary,
  onReset,
  onExit,
  exitToTutorial,
}: {
  primary: PrimaryAction;
  onReset?: () => void;
  onExit?: () => void;
  exitToTutorial: boolean;
}) {
  return (
    <>
      <button
        type="button"
        className="bc-next"
        onClick={primary.onClick}
        disabled={primary.disabled}
        {...{ [EXCLUSIVE_SOUND_ATTR]: primary.exclusiveSound ? "" : undefined }}
      >
        {primary.label}
      </button>
      {onReset && (
        <button type="button" className="bc-sub" onClick={onReset}>
          ⟲ 最初からやり直す
        </button>
      )}
      {onExit && (
        <button type="button" className="bc-sub" onClick={onExit}>
          {exitToTutorial ? "← 練習一覧へ戻る" : "⌂ タイトルへ戻る"}
        </button>
      )}
    </>
  );
}

/** 両社の Ready・操作確定の状況と、受付拒否・終了の理由（サーバー同期の協力プレイ）。 */
function SyncPanel({ sync }: { sync: SyncStatus }) {
  return (
    <section className="bc-card bc-sync" aria-live="polite">
      <span className="bc-caption">同期状況</span>
      {COMPANY_IDS.map((c) => (
        <div key={c} className={`bc-sync__row${c === sync.company ? " is-self" : ""}`}>
          <span>
            {c}社{c === sync.company ? "（あなた）" : ""}
          </span>
          <span className={sync.ready[c] ? "bc-sync__ok" : ""}>Ready {sync.ready[c] ? "✓" : "—"}</span>
          <span className={sync.submitted[c] ? "bc-sync__ok" : ""}>確定 {sync.submitted[c] ? "✓" : "—"}</span>
        </div>
      ))}
      {sync.rejection && <p className="bc-sync__rejection">⚠ {sync.rejection}</p>}
      {sync.ended && <p className="bc-sync__ended">{sync.ended}</p>}
    </section>
  );
}

/** このターンに受け取った要請。 */
function RequestPanel({ requests, turn }: { requests: RequestState; turn: number }) {
  const received = REQUEST_KINDS.map((kind) => requests.received[kind]).filter(
    (r): r is NonNullable<typeof r> => !!r && r.sentTurn === turn,
  );
  return (
    <section className="bc-card">
      <span className="bc-caption">受け取った要請</span>
      {received.length === 0 ? (
        <p className="bc-muted">このターンに受け取った要請はありません。</p>
      ) : (
        received.map((r) => (
          <div key={r.kind} className={`bc-request bc-request--${r.kind}`}>
            <strong>{r.kind === "go" ? "GO" : "STOP"}</strong>
            <span>{r.comment ?? "（コメントなし）"}</span>
          </div>
        ))
      )}
    </section>
  );
}

/** 操作確定に失敗した理由（あるときだけ表示）。 */
function CommitErrorPanel({ message }: { message?: string | null }) {
  if (!message) return null;
  return (
    <section className="bc-card bc-warnings" role="alert">
      <span className="bc-caption">操作確定に失敗しました</span>
      <p>⚠ {message}</p>
    </section>
  );
}

/** 進路の警告（あるときだけ表示）。 */
function WarningPanel({ warnings }: { warnings: RouteWarning[] }) {
  if (warnings.length === 0) return null;
  return (
    <section className="bc-card bc-warnings">
      <span className="bc-caption">注意</span>
      {warnings.map((w) => (
        <p key={w.edgeId}>⚠ {w.text}</p>
      ))}
    </section>
  );
}

function HelpPanel({ note }: { note?: string }) {
  return (
    <section className="bc-card bc-help">
      <span className="bc-caption">操作</span>
      <p>
        <b>列車をクリック</b>：進行先1 → 停止 → 進行先2 と切り替え
      </p>
      <p>
        <b>出庫ボタン</b>：予約なし → 出庫先1 → 出庫先2
      </p>
      <p className="bc-muted">列車にマウスを乗せると、ほかの進行先が薄く表示されます。</p>
      {note && <p className="bc-muted">{note}</p>}
    </section>
  );
}

/** 直前のターンの結果。開閉は <details> の標準動作に任せる。 */
function LogPanel({ log }: { log: TurnLog | null }) {
  return (
    <details className="bc-card bc-log">
      <summary>
        <span className="bc-caption">ログ</span>
        <span className="bc-log__latest">{log ? `ターン${log.turn}の結果（${log.messages.length}件）` : "まだターンを進めていません"}</span>
      </summary>
      {log &&
        RESOLUTION_STEPS.map((step) => {
          const items = log.messages.filter((m) => m.step === step);
          if (items.length === 0) return null;
          return (
            <div key={step} className="bc-log__group">
              <h4>{STEP_LABEL[step]}</h4>
              <ul>
                {items.map((m, i) => (
                  <li key={i}>{m.text}</li>
                ))}
              </ul>
            </div>
          );
        })}
    </details>
  );
}
