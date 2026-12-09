/**
 * 運行画面の右側パネル（減点・操作ボタン・要請・警告・ヘルプ・ログ）。
 * BoardCanvas.tsx から切り出した表示専用コンポーネント。ターン進行の状態と処理は useBoardTurn.ts が持ち、
 * ここには表示に必要な値と操作用のコールバックだけを渡す。スタイルは BoardCanvas.css のクラスを使う。
 */

import type { PenaltyKind, RequestState, ScoreState } from "../../shared/types/game";
import { PENALTY_KINDS, REQUEST_KINDS } from "../../shared/types/game";
import { RESOLUTION_STEPS } from "../../shared/engine/resolveSampleTurn";
import type { RouteWarning } from "./boardOrders";
import type { TurnLog } from "./resolutionFx";
import { STEP_LABEL } from "./resolutionFx";
import type { ScreenPhase } from "./screenPhase";

const PENALTY_LABEL: Record<PenaltyKind, string> = {
  overCapacity: "定員超過",
  blockedAhead: "閉塞",
  royalTrainStopped: "王宮列車停止",
  freightNotArrived: "貨物未到着",
  yellowNotDelivered: "黄色未輸送",
};

export function BoardSidePanel({
  score,
  phase,
  busy,
  requests,
  turn,
  warnings,
  commitError,
  log,
  onReady,
  onNext,
  onReset,
  onExit,
}: {
  score: ScoreState;
  phase: ScreenPhase;
  busy: boolean;
  requests: RequestState;
  turn: number;
  warnings: RouteWarning[];
  /** 操作確定に失敗したときのメッセージ（なければ表示しない）。 */
  commitError?: string | null;
  log: TurnLog | null;
  onReady: () => void;
  onNext: () => void;
  /** 省略すると「最初からやり直す」を出さない（確定状態がサーバー側にあるソロ）。 */
  onReset?: () => void;
  onExit?: () => void;
}) {
  return (
    <aside className="bc-side">
      <ScorePanel score={score} />
      <TurnControls phase={phase} busy={busy} onReady={onReady} onNext={onNext} onReset={onReset} onExit={onExit} />
      <RequestPanel requests={requests} turn={turn} />
      <CommitErrorPanel message={commitError} />
      <WarningPanel warnings={warnings} />
      <HelpPanel />
      <LogPanel log={log} />
    </aside>
  );
}

/** チーム減点の合計と、種類ごとの件数（A社・B社の合算）。 */
function ScorePanel({ score }: { score: ScoreState }) {
  return (
    <section className="bc-card bc-score">
      <span className="bc-caption">チーム減点</span>
      <strong className="bc-score__value">{score.teamTotal}</strong>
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

/** Ready／次のターン・やり直し・タイトルへ戻るのボタン。 */
function TurnControls({
  phase,
  busy,
  onReady,
  onNext,
  onReset,
  onExit,
}: {
  phase: ScreenPhase;
  busy: boolean;
  onReady: () => void;
  onNext: () => void;
  onReset?: () => void;
  onExit?: () => void;
}) {
  return (
    <>
      {phase === "ready" ? (
        <button type="button" className="bc-next" onClick={onReady}>
          準備完了（Ready）
        </button>
      ) : (
        <button type="button" className="bc-next" onClick={onNext} disabled={busy}>
          {phase === "finished" ? "ゲーム終了" : busy ? "解決中…" : "次のターンへ進む ▶"}
        </button>
      )}
      {onReset && (
        <button type="button" className="bc-sub" onClick={onReset}>
          ⟲ 最初からやり直す
        </button>
      )}
      {onExit && (
        <button type="button" className="bc-sub" onClick={onExit}>
          ⌂ タイトルへ戻る
        </button>
      )}
    </>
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

function HelpPanel() {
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
