/**
 * 運行画面（docs/08_operation_screen.md、docs/15 2章）。
 *
 * 入口は2つあり、どちらも共通の描画部分（BoardScreen）へ表示データと操作関数を渡す。
 * - BoardCanvas：ソロ・Bot相手のモード。useBoardTurn のターン進行（ソロはサーバーの GameRoom に解決を依頼、
 *   協力プレイのモックはローカルで解決）。A社を担当する（docs/12）。ストーリーモードもこの入口に story を渡して使う（docs/20）
 * - CoopBoardCanvas：人同士のサーバー同期の協力プレイ。useCoopBoardTurn が通信・下書き・演出を持ち、
 *   担当会社は呼び出し側から受け取る。クライアントではターン解決をしない（docs/15）
 * 共通の描画部分は公開情報だけの BoardViewState を描く。入口ごとにフックの呼び出し順が変わらないよう、
 * モードで分岐せずコンポーネントを分けている。
 *
 * 列車本体のクリックで「進行先1 → 停止 → 進行先2 → 進行先1」と指示を切り替える（08 2章）。
 * 車両基地の「出庫」ボタンで「予約なし → 出庫先1 → 出庫先2 → 予約なし」と予約を切り替える（08 3章）。
 * 描画の重ね順（下から）：景観 → 駅（ホーム・駅舎・看板・待機スロット）→ 線路 → ブロック・拠点 → 進行先の矢印 → 列車
 * 移動の可否・候補は有向エッジのみで判定し、座標は描画にだけ使う。
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { getIntendedEdge, getMoveOptions } from "../../shared/engine/resolveSampleTurn";
import type { SampleMessage } from "../../shared/engine/resolveSampleTurn";
import type { LineColor, NodeId, TrainId } from "../../shared/types/board";
import { isFacility } from "../../shared/types/board";
import type { CompanyId, GameState } from "../../shared/types/game";
import { COMPANY_IDS } from "../../shared/types/game";
import { isPlayerControllable } from "../../shared/types/train";
import { playClick, playSwitch, playWhistle } from "../audio/gameAudio";
import type { CoopRoomSession } from "../network/roomClient";
import { computeWarnings } from "./boardOrders";
import { LAYOUT, computeBoardLayout } from "./boardLayout";
import { BlockShape, FacilityShape } from "./BoardNodes";
import { BoardRails } from "./BoardRails";
import { BoardScenery } from "./BoardScenery";
import type { SceneryContext } from "./boardSceneryProfiles";
import { RouteArrows } from "./BoardRouteArrows";
import type { PrimaryAction, SyncStatus } from "./BoardSidePanel";
import { BoardSidePanel } from "./BoardSidePanel";
import { BoardStations } from "./BoardStations";
import { StepBar, TopBar } from "./BoardTopBar";
import { TrainToken } from "./BoardTrains";
import type { BoardViewState } from "./boardView";
import { fromClientGameView, fromGameState, isHiddenBorder } from "./boardView";
import { forecastSpawns } from "./passengerForecast";
import type { FxFocus, ResolutionFx, TurnLog } from "./resolutionFx";
import { AFTER_PENALTY } from "./resolutionFx";
import type { BoardMode } from "./screenPhase";
import type { ResolveTurn, TurnControlOptions } from "./useBoardTurn";
import { useBoardTurn } from "./useBoardTurn";
import type { CoopScreenPhase } from "./useCoopBoardTurn";
import { useCoopBoardTurn } from "./useCoopBoardTurn";
import "./BoardCanvas.css";

export type { BoardMode } from "./screenPhase";

/** ソロ・Bot相手のモードで操作する会社（サンプル盤面は A社）。 */
const PLAYER: CompanyId = "A";

// ---------------------------------------------------------------------------
// 共通の描画部分
// ---------------------------------------------------------------------------

/** 盤面の枠線の太さ（BoardCanvas.css の .bc-board）。 */
const BOARD_BORDER = 3;
/** 対象がこの余白より内側に見えていれば、横スクロールしない。 */
const SCROLL_MARGIN = 80;

/** 個別演出の対象を囲み、理由や発生内容を添える。 */
export function FxMarker({ focus, boardWidth }: { focus: FxFocus; boardWidth: number }) {
  const text = `${focus.kind === "penalty" ? "👎" : "🧍"} ${focus.label}`;
  const w = text.length * 13 + 20;
  const x = Math.min(Math.max(focus.x, w / 2 + 2), boardWidth - w / 2 - 2);
  // 待機スロットを指すときは、駅名看板を隠さないように上の景観帯へ出す
  const y = focus.y === LAYOUT.slotsY ? LAYOUT.signTop - 16 : focus.y - 46;
  return (
    <g className={`bc-fx bc-fx--${focus.kind}`} pointerEvents="none">
      <rect x={focus.x - 58} y={focus.y - 20} width={116} height={40} rx={10} className="bc-fx__ring" />
      <rect x={x - w / 2} y={y - 14} width={w} height={28} rx={8} className="bc-fx__badge" />
      <text x={x} y={y + 5} textAnchor="middle" className="bc-fx__text">
        {text}
      </text>
    </g>
  );
}

/**
 * 解決演出の間、対象が見えるように盤面だけを横スクロールし、終わったら演出前の位置へ戻す。
 * 戻す処理は、呼び出し元の effect（次ターンの開始通知）より先に動く。
 */
function useFxScroll(resolving: boolean, focus: FxFocus | null | undefined) {
  const stage = useRef<HTMLElement>(null);
  const saved = useRef<number | null>(null);

  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    if (resolving) saved.current ??= el.scrollLeft;
    else if (saved.current !== null) {
      el.scrollLeft = saved.current;
      saved.current = null;
    }
  }, [resolving]);

  useEffect(() => {
    const el = stage.current;
    if (!el || !resolving || !focus) return;
    const x = BOARD_BORDER + focus.x;
    if (x >= el.scrollLeft + SCROLL_MARGIN && x <= el.scrollLeft + el.clientWidth - SCROLL_MARGIN) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ left: x - el.clientWidth / 2, behavior: reduced ? "auto" : "smooth" });
  }, [resolving, focus?.key]);

  return stage;
}

/**
 * Ready 待ちの1行の会社名。表示名が未設定または会社名と同じなら「A社」、別の表示名があれば「A社（表示名）」。
 * self のときだけ「（あなた）」を付ける（相手側には付けない）。
 */
function readyRowLabel(company: CompanyId, displayName: string | undefined, self: boolean): string {
  const named = displayName && displayName !== company && displayName !== `${company}社` ? `（${displayName}）` : "";
  return `${company}社${named}${self ? "（あなた）" : ""}`;
}

/** Ready 待ちの重ね表示に渡す内容。 */
interface ReadyCard {
  /** 自社の Ready を押せるか。 */
  canReady: boolean;
  onReady: () => void;
}

interface BoardScreenProps {
  view: BoardViewState;
  company: CompanyId;
  modeLabel: string;
  phase: CoopScreenPhase;
  /** 列車・出庫ボタンを押せない。 */
  locked: boolean;
  fx: ResolutionFx | null;
  pendingMessages: SampleMessage[];
  log: TurnLog | null;
  primary: PrimaryAction;
  ready: ReadyCard;
  onCycleTrain: (trainId: TrainId) => void;
  onCycleExit: (nodeId: NodeId, line: LineColor) => void;
  /** 操作残り時間（ms）。サーバー同期の協力プレイだけが渡す。 */
  remainingMs?: number | null;
  /** 景観の解決に使う文脈（ストーリーの練習盤面だけ）。描画にだけ使う。 */
  sceneryContext?: SceneryContext;
  /** 同期状況の表示（サーバー同期の協力プレイだけ）。 */
  sync?: SyncStatus;
  /** 直通境界の管轄を区別して表示する（サーバー同期の協力プレイだけ）。 */
  hideForeignBorders?: boolean;
  helpNote?: string;
  objective?: string;
  commitError?: string | null;
  onReset?: () => void;
  onExit?: () => void;
  /** 音量設定を開く（上部バーの「設定」ボタン）。押したボタンを渡す。 */
  onOpenSettings?: (trigger: HTMLElement) => void;
  /** 発生予定の枠を人数欄を空欄にして表示する（ストーリー）。 */
  blankForecast?: boolean;
}

function BoardScreen({
  view,
  company,
  modeLabel,
  phase,
  locked,
  fx,
  pendingMessages,
  log,
  primary,
  ready,
  onCycleTrain,
  onCycleExit,
  remainingMs,
  sceneryContext,
  sync,
  hideForeignBorders,
  helpNote,
  objective,
  commitError,
  onReset,
  onExit,
  onOpenSettings,
  blankForecast = false,
}: BoardScreenProps) {
  const [hoveredTrainId, setHoveredTrainId] = useState<TrainId | null>(null);

  const { board } = view;
  const layout = useMemo(() => computeBoardLayout(board), [board]);
  /** 進行先の矢印・警告は操作フェーズだけ出す（解決中・Ready 待ちは出さない）。 */
  const showOrders = phase === "operation";

  const warnings = useMemo(() => (showOrders ? computeWarnings(view) : []), [view, showOrders]);
  const warnEdges = useMemo(() => new Set(warnings.map((w) => w.edgeId)), [warnings]);
  const occupiedBlocks = useMemo(
    () => new Set(Object.values(view.trains).flatMap((t) => (t.placement.where === "block" ? [t.placement.blockId] : []))),
    [view.trains],
  );

  // マウスを乗せた列車の、選んでいない進行先（切り替え候補）を薄く表示する
  const ghostEdges = useMemo(() => {
    if (!showOrders || locked || !hoveredTrainId) return [];
    const train = view.trains[hoveredTrainId];
    if (!train || !isPlayerControllable(train)) return [];
    const current = getIntendedEdge(view.board, train)?.id;
    return getMoveOptions(view.board, train)
      .map((e) => e.id)
      .filter((id) => id !== current);
  }, [showOrders, locked, hoveredTrainId, view]);

  // 解決を始めたら（操作が止まったら）、ホバー中の候補表示を消す
  useEffect(() => {
    if (locked) setHoveredTrainId(null);
  }, [locked]);

  const { readyByCompany } = view.turnState;

  // 発生予定：操作中は現在の指示から見込み、解決中は確定した値に置き換える。「操作終了」の間は直前の見込みを保つ
  const live = useMemo(() => forecastSpawns(view, company, view.normalDrawsPerTurn), [view, company]);
  const lastLive = useRef(live);
  if (phase !== "closing" && phase !== "resolving") lastLive.current = live;
  const forecast =
    phase === "resolving" ? (fx?.forecast ?? lastLive.current) : phase === "finished" ? (fx?.forecast ?? live) : lastLive.current;

  const resolving = phase === "closing" || phase === "resolving";
  const stageRef = useFxScroll(resolving, fx?.focus);

  return (
    <div className="bc-app">
      <TopBar
        view={view}
        company={company}
        phase={phase}
        modeLabel={modeLabel}
        remainingMs={remainingMs}
        onOpenSettings={onOpenSettings}
        forecast={forecast}
        blankForecast={blankForecast}
      />
      <StepBar fx={fx} messages={pendingMessages} />

      <div className="bc-body">
        <main className="bc-stage" ref={stageRef}>
          <div className="bc-board" style={{ width: layout.width, height: layout.height }}>
            <svg className="bc-svg" width={layout.width} height={layout.height} role="img" aria-label={`${company}社の路線図`}>
              <defs>
                {[
                  ["bc-head", "bc-head__fill"],
                  ["bc-head-warn", "bc-head__fill is-warn"],
                  ["bc-head-royal", "bc-head__fill is-royal"],
                  ["bc-head-ghost", "bc-head__fill is-ghost"],
                ].map(([id, cls]) => (
                  <marker key={id} id={id} viewBox="0 0 10 10" refX="6" refY="5" markerWidth="5" markerHeight="5" orient="auto">
                    <path d="M0,0 L10,5 L0,10 z" className={cls} />
                  </marker>
                ))}
              </defs>

              <BoardScenery board={board} layout={layout} context={sceneryContext} />
              {/* 個別演出のあとは強調を残さない（消えた「新しい客」の動きを繰り返さない） */}
              <BoardStations board={board} layout={layout} fx={fx?.step === "done" ? null : fx} />
              <BoardRails board={board} layout={layout} />
              <g className="bc-layer-blocks">
                {Object.values(board.nodes).map((node) => {
                  const nl = layout.nodes[node.id];
                  if (!nl) return null;
                  if (isFacility(node)) {
                    return (
                      <FacilityShape
                        key={node.id}
                        board={board}
                        facility={node}
                        node={nl}
                        blocked={!!fx && AFTER_PENALTY.has(fx.step) && fx.blockedFacilities.has(node.id)}
                        disabled={locked}
                        onCycleExit={(line) => {
                          playClick();
                          onCycleExit(node.id, line);
                        }}
                      />
                    );
                  }
                  return (
                    <BlockShape
                      key={node.id}
                      block={node}
                      node={nl}
                      occupied={occupiedBlocks.has(node.id)}
                      hidden={hideForeignBorders ? isHiddenBorder(node, company) : undefined}
                    />
                  );
                })}
              </g>
              {showOrders && <RouteArrows state={view} layout={layout} warnEdges={warnEdges} ghostEdges={ghostEdges} />}
              <g className="bc-layer-trains">
                {Object.values(view.trains).map((train) => {
                  if (train.placement.where !== "block") return null;
                  const nl = layout.nodes[train.placement.blockId];
                  if (!nl) return null;
                  return (
                    <TrainToken
                      key={train.id}
                      board={board}
                      train={train}
                      x={nl.cx}
                      y={nl.cy}
                      blocked={!!fx && AFTER_PENALTY.has(fx.step) && fx.blockedTrains.has(train.id)}
                      disabled={locked}
                      onCycle={() => {
                        playSwitch();
                        onCycleTrain(train.id);
                      }}
                      onHover={(h) => setHoveredTrainId(h ? train.id : null)}
                    />
                  );
                })}
              </g>
              {phase === "resolving" && fx?.focus && <FxMarker key={fx.focus.key} focus={fx.focus} boardWidth={layout.width} />}
            </svg>

            {phase === "closing" && (
              <div className="bc-curtain">
                <span>操作終了</span>
              </div>
            )}

            {phase === "matching" && (
              <div className="bc-ready" role="status" aria-label="相手の入室待ち">
                <div className="bc-ready__card">
                  <strong className="bc-ready__title">相手の入室待ち</strong>
                  <p className="bc-muted">相手が入室すると、第1ターンの Ready 待ちが始まります。</p>
                </div>
              </div>
            )}

            {phase === "ready" && (
              <div className="bc-ready" role="dialog" aria-label="Ready待ち">
                <div className="bc-ready__card">
                  <span className="bc-caption">第{view.turnState.turn}ターン</span>
                  <strong className="bc-ready__title">Ready 待ち</strong>
                  <ul className="bc-ready__list">
                    {COMPANY_IDS.map((c) => (
                      <li key={c} className={readyByCompany[c] ? "is-ready" : ""}>
                        <span>{readyRowLabel(c, view.participants[c].displayName, !!sync && c === company)}</span>
                        <b>{readyByCompany[c] ? "準備完了 ✓" : "未完了"}</b>
                      </li>
                    ))}
                  </ul>
                  <button type="button" className="bc-next bc-ready__btn" onClick={ready.onReady} disabled={!ready.canReady}>
                    {ready.canReady ? "準備完了（Ready）" : readyByCompany[company] ? "準備完了 ✓ 相手待ち" : "送信中…"}
                  </button>
                  <p className="bc-muted">全員が準備完了になると操作フェーズが始まります。</p>
                </div>
              </div>
            )}
          </div>

          <BoardLegend>
            <span className="bc-legend__item bc-legend__item--arrow">➜ 次のターンの進行先</span>
            {hideForeignBorders && (
              <span className="bc-legend__item bc-legend__item--hidden">▨ 相手管轄の境界（列車・占有は非公開）</span>
            )}
          </BoardLegend>
        </main>

        <BoardSidePanel
          score={view.score}
          primary={primary}
          requests={view.request}
          turn={view.turnState.turn}
          warnings={warnings}
          commitError={commitError}
          sync={sync}
          helpNote={helpNote}
          objective={objective}
          log={log}
          onReset={onReset}
          onExit={onExit}
        />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 入口1：ソロ・Bot相手（既存モード）
// ---------------------------------------------------------------------------

/** ストーリー進行から盤面を操作するための指定（docs/20 5章）。 */
export interface StoryBoardControl extends TurnControlOptions {
  /** 今こなす操作の説明。 */
  objective?: string;
  /** 練習盤面の景観を解決する文脈。ターン進行には渡さない。 */
  sceneryContext?: SceneryContext;
  /** 確定済みの盤面状態を書き出す先（再試行の開始時点の保存に使う）。 */
  stateRef?: { current: GameState | null };
}

export function BoardCanvas({
  mode = "solo",
  initialState,
  resolveTurn,
  story,
  onExit,
  onOpenSettings,
}: {
  mode?: BoardMode;
  /** 初期状態（ソロはサーバーから受け取ったもの、協力プレイはモック）。「最初からやり直す」もこの状態に戻す。 */
  initialState: GameState;
  /**
   * 操作を確定して1ターン解決する（ソロはサーバーの GameRoom）。省略するとローカルのモックで解決する。
   * 渡されたときは、確定状態がサーバー側にあるため「最初からやり直す」は出さない。
   */
  resolveTurn?: ResolveTurn;
  /** 渡すとストーリーの盤面になる。やり直しは出さない。設定と退出はストーリー側の画面で扱うので onExit・onOpenSettings は渡さない。 */
  story?: StoryBoardControl;
  onExit?: () => void;
  /** 音量設定を開く。押したボタンを渡す。 */
  onOpenSettings?: (trigger: HTMLElement) => void;
}) {
  const { sceneryContext, stateRef, onResolved, ...turnControl } = story ?? {};
  /** 解決演出が終わり、ストーリー側へまだ渡していない結果。 */
  const [resolved, setResolved] = useState<Parameters<NonNullable<TurnControlOptions["onResolved"]>> | null>(null);
  const { state, display, phase, busy, locked, fx, pendingMessages, log, commitError, cycleTrain, cycleExit, next, ready, reset } = useBoardTurn(
    mode,
    PLAYER,
    {
      initialState,
      resolveTurn,
      ...turnControl,
      // 結果を渡し終えるまで、次の操作を受け付けない
      inputLocked: turnControl.inputLocked || !!resolved,
      onResolved: onResolved && ((...result) => setResolved(result)),
      individualFx: true,
    },
  );
  const view = useMemo(() => fromGameState(display, PLAYER), [display]);
  // 子の効果は親より先に実行されるので、ストーリー側の効果ではこの描画の状態を読める
  useEffect(() => {
    if (stateRef) stateRef.current = state;
  }, [stateRef, state]);
  // 盤面側のスクロール復帰（子のレイアウト効果）と上の状態の書き出しの後に、一度だけ渡す
  useEffect(() => {
    if (!resolved) return;
    setResolved(null);
    onResolved?.(...resolved);
  }, [resolved]);

  const primary: PrimaryAction =
    phase === "ready"
      ? { label: "準備完了（Ready）", disabled: false, onClick: ready }
      : {
          label: phase === "finished" ? "ゲーム終了" : busy ? "解決中…" : "次のターンへ進む ▶",
          disabled: locked || !!story?.turnLocked,
          exclusiveSound: true,
          onClick: () => {
            if (next()) playWhistle();
          },
        };

  return (
    <BoardScreen
      view={view}
      company={PLAYER}
      modeLabel={story ? "ストーリー" : mode === "coop" ? "協力プレイ" : "ソロプレイ"}
      phase={phase}
      locked={locked}
      fx={fx}
      pendingMessages={pendingMessages}
      log={log}
      primary={primary}
      ready={{ canReady: true, onReady: ready }}
      onCycleTrain={cycleTrain}
      onCycleExit={cycleExit}
      commitError={commitError}
      objective={story?.objective}
      sceneryContext={sceneryContext}
      onReset={story ? undefined : reset}
      onExit={onExit}
      onOpenSettings={onOpenSettings}
      blankForecast={!!story}
    />
  );
}

// ---------------------------------------------------------------------------
// 入口2：人同士のサーバー同期の協力プレイ
// ---------------------------------------------------------------------------

type CoopTurn = ReturnType<typeof useCoopBoardTurn>;

/**
 * 同期モードの主ボタン。サーバーの確定状態・要求の状態から、文言と押せるかを決める。
 * Ready を押せるのは第1ターンだけ。第2ターン以降は演出の終了後に操作開始が自動で通知され、
 * 開始待ち・操作中・確定済み・締切のいずれかを自社の状態として示す（相手の状態には依存しない）。
 */
function coopPrimary(t: CoopTurn, company: CompanyId): PrimaryAction {
  const wait = (label: string): PrimaryAction => ({ label, disabled: true, onClick: () => undefined });
  switch (t.phase) {
    case "loading":
      return wait("読込中…");
    case "matching":
      return wait("相手の入室待ち");
    case "closing":
    case "resolving":
      return wait("解決中…");
    case "finished":
      return wait(t.ended?.kind === "finished" ? "ゲーム終了" : "終了しました");
    case "ready":
      if (t.canReady) return { label: "準備完了（Ready）", disabled: false, onClick: t.sendReady };
      return wait(t.confirmed?.turnState.readyByCompany[company] ? "準備完了 ✓ 相手待ち" : "送信中…");
    case "operation":
      if (t.turnPhase === "starting") return wait(t.begin === "rejected" ? "操作を開始できません" : "操作開始を待っています…");
      if (t.canCommit) {
        return {
          label: "操作を確定する ▶",
          disabled: false,
          exclusiveSound: true,
          onClick: () => {
            playWhistle();
            t.sendCommit();
          },
        };
      }
      if (t.commit === "pending") return wait("送信中…");
      if (t.commit === "unknown") return wait("確認中…");
      if (t.turnPhase === "submitted") return wait("操作確定済み・相手待ち");
      if (t.turnPhase === "timedOut") return wait("締切・相手待ち");
      return wait(t.commit === "closed" ? "受付終了" : "締切・解決待ち");
  }
}

/** 終了の理由の表示文言（なければ null）。 */
function describeEnd(t: CoopTurn): string | null {
  const { ended, loadError } = t;
  if (loadError) return `ゲームの状態を取得できませんでした：${loadError}`;
  switch (ended?.kind) {
    case undefined:
      return null;
    case "finished":
      return `ゲーム終了：最終チーム減点 ${t.confirmed?.score.teamTotal ?? 0}（黄色の輸送 ${t.confirmed?.score.yellowTransported ?? 0}人を差し引き）で確定しました。`;
    case "aborted":
      return ended.reason === "participantLeft"
        ? "相手が退出したため、ゲームは中断されました。"
        : "問題が発生したため、ゲームは中断されました。";
    case "disconnected":
      return "サーバーとの接続が切れました。";
    case "viewerMismatch":
      return "担当会社の情報が一致しないため、同期を開始できませんでした。";
    case "left":
      return "退出しました。";
  }
}

export function CoopBoardCanvas({
  session,
  company,
  disconnected = false,
  onExit,
  onOpenSettings,
}: {
  /** マッチングで入室済みの協力プレイ用接続。この画面の間は変えない。 */
  session: CoopRoomSession;
  /** マッチングで割り当てられた担当会社。 */
  company: CompanyId;
  /** 予期しない切断を受けたら true にする（takeOver の onDisconnected から）。 */
  disconnected?: boolean;
  /** 退出（タイトルへ戻る）。接続の退出のあとに呼ぶ。 */
  onExit?: () => void;
  /** 音量設定を開く。押したボタンを渡す。 */
  onOpenSettings?: (trigger: HTMLElement) => void;
}) {
  const t = useCoopBoardTurn(session, company);
  const { notifyDisconnected, leave } = t;
  useEffect(() => {
    if (disconnected) notifyDisconnected();
  }, [disconnected, notifyDisconnected]);

  const view = useMemo(() => (t.view ? fromClientGameView(t.view) : null), [t.view]);
  const exit = () => {
    leave().catch(() => undefined);
    onExit?.();
  };

  if (!view || !t.confirmed) {
    const message = describeEnd(t);
    return (
      <div className="bc-app">
        <div className="bc-loading" role="status">
          <strong>{message ?? "ゲームの状態を読み込んでいます…"}</strong>
          {message && onExit && (
            <button type="button" className="bc-sub" onClick={exit}>
              ⌂ タイトルへ戻る
            </button>
          )}
        </div>
      </div>
    );
  }

  const { turnState } = t.confirmed;
  return (
    <BoardScreen
      view={view}
      company={company}
      modeLabel="協力プレイ"
      phase={t.phase}
      locked={!t.canEdit}
      fx={t.fx}
      pendingMessages={t.pendingMessages}
      log={t.log}
      primary={coopPrimary(t, company)}
      ready={{ canReady: t.canReady, onReady: t.sendReady }}
      onCycleTrain={t.cycleTrain}
      onCycleExit={t.cycleExit}
      remainingMs={t.remainingMs}
      sync={{
        company,
        ready: turnState.readyByCompany,
        submitted: turnState.submittedByCompany,
        rejection: t.rejection?.message ?? null,
        ended: describeEnd(t),
      }}
      hideForeignBorders
      helpNote="第1ターンは両社の Ready で始まります。第2ターン以降は、自社の演出が終わると自動で操作が始まり、自社だけ60秒の持ち時間が進みます（相手の開始は待ちません）。操作は「操作を確定する」を押すまで送信されません。確定しないまま自社の締切になると、前のターンの指示が引き継がれます。"
      onExit={onExit ? exit : undefined}
      onOpenSettings={onOpenSettings}
    />
  );
}

/** 盤面の下の凡例。画面ごとの項目は children で後ろに足す。 */
export function BoardLegend({ borderNote = "", children }: { borderNote?: string; children?: ReactNode }) {
  return (
    <div className="bc-legend">
      <span className="bc-legend__item bc-legend__item--green">緑線 ◀ 西行き</span>
      <span className="bc-legend__item bc-legend__item--blue">青線 ▶ 東行き</span>
      <span className="bc-legend__item">┃□┃ 閉塞区間（境界標の間が1マス）</span>
      <span className="bc-legend__item bc-legend__item--occupied">■ 列車がいる区間</span>
      <span className="bc-legend__item">↺ 引き返し線（待避線どうし）</span>
      <span className="bc-legend__item bc-legend__item--depot">┄ 車両基地への線</span>
      <span className="bc-legend__item">┈ 積み込み基地への線（茶）・━ 終点車庫への線（焦げ茶）</span>
      <span className="bc-legend__item">金の枕木・境界標 直通境界{borderNote}</span>
      {children}
    </div>
  );
}
