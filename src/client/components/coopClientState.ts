/**
 * 協力プレイのクライアント側の同期状態と操作下書きの管理（docs/15 5章・6章、docs/14 4章・5章）。
 *
 * React・Colyseus に依存しない純粋な状態更新。通信・画面・タイマーとの接続は useCoopBoardTurn.ts が担当する。
 * - サーバーから受信した確定状態（ClientGameView）を正とし、操作下書きとは分けて持つ。クライアントでターン解決はしない。
 * - 状態の新旧は revision で判定する。古い通知・応答、重複した解決通知は適用しない。
 * - 時刻は引数 now（performance.now() の値）で受け取り、内部で時計を読まない。
 * - 終了（正常・中断・切断・退出）の後は、古い通知や要求結果で状態を戻さない。
 * - 自社の操作の開始前・操作中・締切済みは、サーバーが通知する自社の操作状態（CoopSyncInfo.operation）で決める。
 *   第1ターンだけ Ready で始め、第2ターン以降は解決演出の終了後に開始要求（beginTurn）を自動で送る。
 *   相手の開始・締切には依存しない。
 */

import { collectTurnActions } from "../../shared/engine/turnActions";
import type {
  ClientTurnResolution,
  CoopAbortReason,
  CoopAbortedMessage,
  CoopOperationStatus,
  CoopRejection,
  CoopRequestAccepted,
  CoopStateMessage,
  CoopTurnResolvedMessage,
  TurnActions,
} from "../../shared/messages/protocol";
import type { EdgeId, NodeId, TrainId } from "../../shared/types/board";
import { buildExitReservation, isFacility } from "../../shared/types/board";
import type { ClientGameView, CompanyId } from "../../shared/types/game";
import type { TrainControl } from "../../shared/types/train";

/** 終了の理由。最初の1つだけを残す（理由の表示を一度だけにする）。 */
export type CoopEnd =
  | { kind: "finished" }
  | { kind: "aborted"; reason: CoopAbortReason | null }
  | { kind: "disconnected" }
  | { kind: "viewerMismatch" }
  | { kind: "left" };

export interface CoopClientState {
  /** マッチで割り当てられた担当会社。 */
  company: CompanyId;
  /** 最新の確定状態（サーバーから受信したものだけで更新する）。受信前は null。 */
  confirmed: ClientGameView | null;
  /** confirmed の revision。受信前は -1。 */
  revision: number;
  /** 自社の操作の締切の時刻（performance.now() 基準）。自社が操作中でないときは null。 */
  deadlineAt: number | null;
  /** サーバーが最後に通知した、自社の現在のターンの操作状態（開始前・操作中・締切済み）。受信前は notStarted。 */
  operation: CoopOperationStatus;
  /** 自社の操作下書き（自社が操作できる列車・拠点だけ）。クリックの変更はここだけに入る。 */
  draft: TurnActions | null;
  /** Ready 要求の状態（第1ターンのみ）。sent は受付済み（確定状態に反映されるまでの重複防止）。 */
  ready: "idle" | "pending" | "sent";
  /**
   * 操作開始要求（第2ターン以降）の状態。sent は受付済み、rejected はサーバーが拒否した（同じターンへ再送しない）。
   * ターンが変わると idle に戻る。
   */
  begin: "idle" | "pending" | "sent" | "rejected";
  /** 操作確定の状態。unknown は通信結果が不明（自動再送しない）。 */
  commit: "idle" | "pending" | "accepted" | "closed" | "unknown";
  /** 直近の拒否理由（表示用）。 */
  rejection: CoopRejection | null;
  /** 未再生の解決結果。先頭が再生中。再生中でも確定状態は最新に保つ。 */
  resolutions: ClientTurnResolution[];
  /** 最後に取り込んだ解決のターン（重複した解決通知の除外用）。0 は未受信。 */
  lastResolvedTurn: number;
  ended: CoopEnd | null;
}

export type CoopClientAction =
  | { type: "stateReceived"; message: CoopStateMessage; now: number }
  | { type: "resolved"; message: CoopTurnResolvedMessage; now: number }
  | { type: "aborted"; message: CoopAbortedMessage }
  | { type: "disconnected" }
  | { type: "left" }
  | { type: "readySent" }
  | { type: "readyAccepted"; accepted: CoopRequestAccepted }
  | { type: "readyRejected"; rejection: CoopRejection | null }
  | { type: "beginSent" }
  | { type: "beginAccepted"; accepted: CoopRequestAccepted }
  | { type: "beginRejected"; rejection: CoopRejection | null }
  | { type: "commitSent"; now: number }
  | { type: "commitAccepted"; accepted: CoopRequestAccepted }
  | { type: "commitRejected"; rejection: CoopRejection | null; now: number }
  | { type: "editTrain"; trainId: TrainId; control: TrainControl; now: number }
  | { type: "editExit"; nodeId: NodeId; edgeIds: EdgeId[]; now: number }
  | { type: "resolutionFinished" };

export function createCoopClientState(company: CompanyId): CoopClientState {
  return {
    company,
    confirmed: null,
    revision: -1,
    deadlineAt: null,
    operation: "notStarted",
    draft: null,
    ready: "idle",
    begin: "idle",
    commit: "idle",
    rejection: null,
    resolutions: [],
    lastResolvedTurn: 0,
    ended: null,
  };
}

// ---------------------------------------------------------------------------
// 選択関数
// ---------------------------------------------------------------------------

/** 自社の操作の残り時間（ms）。自社が操作中でないときは null。0 になっても状態は進めない。 */
export function getRemainingMs(state: CoopClientState, now: number): number | null {
  return state.deadlineAt === null ? null : Math.max(0, state.deadlineAt - now);
}

/** 自社が確定状態の同じターンで操作中（サーバー通知）で、まだ提出しておらず、自社の締切前か。 */
function isOpenForSubmission(state: CoopClientState, now: number): boolean {
  const { confirmed, draft, deadlineAt } = state;
  return (
    !!confirmed &&
    !!draft &&
    confirmed.status === "playing" &&
    state.operation === "operating" &&
    confirmed.turnState.turn === draft.turn &&
    !confirmed.turnState.submittedByCompany[state.company] &&
    deadlineAt !== null &&
    now < deadlineAt
  );
}

/** 列車・出庫予約を編集できるか。 */
export function canEdit(state: CoopClientState, now: number): boolean {
  return state.ended === null && state.resolutions.length === 0 && state.commit === "idle" && isOpenForSubmission(state, now);
}

/** 操作を確定できるか（編集できるときと同じ条件）。 */
export function canCommit(state: CoopClientState, now: number): boolean {
  return canEdit(state, now);
}

/** Ready を送れるか。第1ターンで自社が未 Ready の Ready フェーズであること（第2ターン以降は Ready を使わない）。 */
export function canReady(state: CoopClientState): boolean {
  const { confirmed } = state;
  return (
    state.ended === null &&
    state.resolutions.length === 0 &&
    state.ready === "idle" &&
    !!confirmed &&
    confirmed.status === "playing" &&
    confirmed.turnState.turn === 1 &&
    confirmed.turnState.timer.phase === "ready" &&
    state.operation === "notStarted" &&
    !confirmed.turnState.readyByCompany[state.company]
  );
}

/**
 * 操作開始要求を送れるか。第2ターン以降で、前ターンの解決演出がすべて終わり、自社の操作がまだ始まっておらず、
 * このターンの要求を送っていない（または拒否されていない）こと。相手会社の状態には依存しない。
 */
export function canBegin(state: CoopClientState): boolean {
  const { confirmed } = state;
  return (
    state.ended === null &&
    state.resolutions.length === 0 &&
    state.begin === "idle" &&
    !!confirmed &&
    confirmed.status === "playing" &&
    confirmed.turnState.turn >= 2 &&
    state.operation === "notStarted"
  );
}

/** 操作開始要求の内容。送れないときは null（状態は変えない）。 */
export function prepareBegin(state: CoopClientState): { turn: number } | null {
  return canBegin(state) && state.confirmed ? { turn: state.confirmed.turnState.turn } : null;
}

/**
 * 自社から見た、現在のターンの進行段階。画面の表示・操作ボタンの出し分けに使う。
 * - syncing:   確定状態の受信前
 * - presenting: 解決演出の再生中（持ち時間は始まっていない）
 * - ready:     第1ターンの Ready 待ち
 * - starting:  第2ターン以降の、開始要求の受付前
 * - operating: 自社の操作中
 * - submitted: 自社の操作を確定済み（相手の確定・時間切れ待ち）
 * - timedOut:  自社の締切に到達（相手の確定・時間切れ待ち）
 * - ended:     ゲーム終了・中断・退出
 */
export type CoopTurnPhase = "syncing" | "presenting" | "ready" | "starting" | "operating" | "submitted" | "timedOut" | "ended";

export function getTurnPhase(state: CoopClientState, now: number): CoopTurnPhase {
  const { confirmed } = state;
  if (state.ended) return "ended";
  if (!confirmed) return "syncing";
  if (state.resolutions.length > 0) return "presenting";
  if (state.operation === "notStarted") return confirmed.turnState.turn === 1 ? "ready" : "starting";
  if (confirmed.turnState.submittedByCompany[state.company] || state.commit === "accepted") return "submitted";
  if (state.operation === "closed" || (state.deadlineAt !== null && now >= state.deadlineAt)) return "timedOut";
  return "operating";
}

/** Ready 要求の内容。送れないときは null（状態は変えない）。 */
export function prepareReady(state: CoopClientState): { turn: number } | null {
  return canReady(state) && state.confirmed ? { turn: state.confirmed.turnState.turn } : null;
}

/** 操作確定の要求の内容（下書きの複製）。送れないときは null（状態は変えない）。 */
export function prepareCommit(state: CoopClientState, now: number): TurnActions | null {
  return canCommit(state, now) && state.draft ? structuredClone(state.draft) : null;
}

/** 確定状態に下書きを反映した表示用の複製。確定状態は変えない。確定状態の受信前は null。 */
export function getDisplayView(state: CoopClientState): ClientGameView | null {
  const { confirmed, draft } = state;
  if (!confirmed) return null;
  const view = structuredClone(confirmed);
  if (!draft || draft.turn !== view.turnState.turn) return view;
  for (const [trainId, control] of Object.entries(draft.trains)) {
    const train = view.trains[trainId];
    if (train) train.control = { ...control };
  }
  for (const [nodeId, edgeIds] of Object.entries(draft.exitReservations)) {
    const node = view.board.nodes[nodeId];
    if (node && isFacility(node) && "exitReservation" in node) node.exitReservation = buildExitReservation(view.board, edgeIds);
  }
  return view;
}

// ---------------------------------------------------------------------------
// 状態の更新
// ---------------------------------------------------------------------------

/** 拒否コードのうち、同じ操作を続けて再送・再操作してはいけないもの以外（操作内容の不正のみ再操作できる）。 */
function isRetryableRejection(rejection: CoopRejection | null): boolean {
  return rejection?.code === "invalidActions";
}

/** 結果不明だった操作確定を、確定状態の再取得で整理する。 */
function reconcileUnknownCommit(state: CoopClientState, now: number): CoopClientState {
  const { confirmed } = state;
  if (state.commit !== "unknown" || !confirmed) return state;
  if (confirmed.turnState.submittedByCompany[state.company]) return { ...state, commit: "accepted" };
  return { ...state, commit: isOpenForSubmission({ ...state, commit: "idle" }, now) ? "idle" : "closed" };
}

/**
 * 確定状態を適用する。ターンが変わったら下書きと要求の状態を作り直し、同じターンなら下書きを保つ。
 * 自社の締切は同じターンで操作中の間は前の値を超えて延ばさない（再通知・重複受付で残り時間を逆戻りさせない）。
 * 操作の可否と残り時間は、サーバーが通知した自社の操作状態（operation）と remainingMs だけで決める。
 */
function applyConfirmed(
  state: CoopClientState,
  view: ClientGameView,
  revision: number,
  operation: CoopOperationStatus,
  remainingMs: number | null,
  now: number,
): CoopClientState {
  const prev = state.confirmed;
  const turnChanged = !prev || prev.turnState.turn !== view.turnState.turn;
  const operating = view.status === "playing" && operation === "operating" && remainingMs !== null;

  let deadlineAt: number | null = null;
  if (operating) {
    const candidate = now + remainingMs;
    const samePhase = !turnChanged && state.operation === "operating" && state.deadlineAt !== null;
    deadlineAt = samePhase ? Math.min(state.deadlineAt!, candidate) : candidate;
  }

  const next: CoopClientState = {
    ...state,
    confirmed: view,
    revision,
    deadlineAt,
    operation,
    draft: turnChanged || !state.draft ? collectTurnActions(view, state.company) : state.draft,
    ...(turnChanged ? { ready: "idle" as const, begin: "idle" as const, commit: "idle" as const, rejection: null } : {}),
  };
  if (view.status === "finished") return { ...next, ended: { kind: "finished" } };
  if (view.status === "aborted") return { ...next, ended: { kind: "aborted", reason: null } };
  return reconcileUnknownCommit(next, now);
}

/** 受信した確定状態が、このセッションのものとして取り込めるか。 */
function accepts(state: CoopClientState, view: ClientGameView): boolean {
  return view.viewer === state.company && (!state.confirmed || view.gameId === state.confirmed.gameId);
}

function end(state: CoopClientState, ended: CoopEnd): CoopClientState {
  return state.ended ? state : { ...state, ended };
}

function receiveState(state: CoopClientState, message: CoopStateMessage, now: number): CoopClientState {
  const { view } = message;
  if (!state.confirmed && view.viewer !== state.company) return end(state, { kind: "viewerMismatch" });
  if (!accepts(state, view)) return state;
  if (message.revision < state.revision) return state;
  // 同じ版は確定状態を置き換えない。結果不明の操作確定だけ、再取得の結果で整理する
  if (message.revision === state.revision) return reconcileUnknownCommit(state, now);
  return applyConfirmed(state, view, message.revision, message.operation, message.remainingMs, now);
}

function receiveResolution(state: CoopClientState, message: CoopTurnResolvedMessage, now: number): CoopClientState {
  const { resolution } = message;
  if (!state.confirmed && resolution.state.viewer !== state.company) return end(state, { kind: "viewerMismatch" });
  if (!accepts(state, resolution.state)) return state;
  if (resolution.turn <= state.lastResolvedTurn) return state;
  const marked = { ...state, lastResolvedTurn: resolution.turn };
  // 確定状態がすでに先へ進んでいる（再取得など）なら、古い解決結果で戻さず演出もしない
  if (message.revision <= state.revision) return marked;
  const next = applyConfirmed(marked, resolution.state, message.revision, message.operation, message.remainingMs, now);
  return { ...next, resolutions: [...state.resolutions, resolution] };
}

export function reduceCoopClient(state: CoopClientState, action: CoopClientAction): CoopClientState {
  // 演出の終了は、最終ターンの演出（finished 後）にも必要なので終了後も受け付ける
  if (action.type === "resolutionFinished") {
    return state.resolutions.length === 0 ? state : { ...state, resolutions: state.resolutions.slice(1) };
  }
  if (state.ended) return state;

  switch (action.type) {
    case "stateReceived":
      return receiveState(state, action.message, action.now);
    case "resolved":
      return receiveResolution(state, action.message, action.now);
    case "aborted":
      if (state.confirmed && action.message.gameId !== state.confirmed.gameId) return state;
      return end(state, { kind: "aborted", reason: action.message.reason });
    case "disconnected":
      return end(state, { kind: "disconnected" });
    case "left":
      return end(state, { kind: "left" });

    case "readySent":
      return canReady(state) ? { ...state, ready: "pending", rejection: null } : state;
    case "readyAccepted":
      return state.ready === "pending" && state.confirmed?.turnState.turn === action.accepted.turn
        ? { ...state, ready: "sent" }
        : state;
    case "readyRejected":
      // Ready は重複しても無害なので、拒否・結果不明のどちらも押し直せるように戻す
      return state.ready === "pending" ? { ...state, ready: "idle", rejection: action.rejection } : state;

    case "beginSent":
      return canBegin(state) ? { ...state, begin: "pending", rejection: null } : state;
    case "beginAccepted":
      return state.begin === "pending" && state.confirmed?.turnState.turn === action.accepted.turn
        ? { ...state, begin: "sent" }
        : state;
    case "beginRejected":
      // 結果不明（通信失敗）は同じターンの再送を許し、サーバーの拒否は同じターンへ再送しない（状態の再取得で整理する）
      return state.begin === "pending"
        ? { ...state, begin: action.rejection === null ? "idle" : "rejected", rejection: action.rejection }
        : state;

    case "commitSent":
      return canCommit(state, action.now) ? { ...state, commit: "pending", rejection: null } : state;
    case "commitAccepted":
      return (state.commit === "pending" || state.commit === "unknown") && state.draft?.turn === action.accepted.turn
        ? { ...state, commit: "accepted" }
        : state;
    case "commitRejected": {
      if (state.commit !== "pending") return state;
      // 通信結果が不明のときは、自動再送せず確定状態の再取得で整理する
      if (action.rejection === null) return { ...state, commit: "unknown" };
      const reopen = isRetryableRejection(action.rejection) && isOpenForSubmission({ ...state, commit: "idle" }, action.now);
      return { ...state, commit: reopen ? "idle" : "closed", rejection: action.rejection };
    }

    case "editTrain":
      if (!canEdit(state, action.now) || !state.draft || !(action.trainId in state.draft.trains)) return state;
      return {
        ...state,
        draft: { ...state.draft, trains: { ...state.draft.trains, [action.trainId]: { ...action.control } } },
      };
    case "editExit":
      if (!canEdit(state, action.now) || !state.draft || !(action.nodeId in state.draft.exitReservations)) return state;
      return {
        ...state,
        draft: { ...state.draft, exitReservations: { ...state.draft.exitReservations, [action.nodeId]: [...action.edgeIds] } },
      };
  }
}
