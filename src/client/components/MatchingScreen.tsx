/**
 * 協力プレイのマッチング画面（docs/13_matchmaking_requirements.md）。
 * 1. 画面を開くと待機用ルームに接続して検索を始め、残り時間（searchAccepted の remainingMs から）を表示する。
 *    0秒になったら、サーバーの結果（人同士のマッチ・Bot 案内・満室）を待つ。
 * 2. マッチ成立で担当会社と「運行開始」を表示する。Bot 相手なら「Botとマッチングします」と「タイトルへ戻る」も表示する。
 * 3. 「運行開始」で席予約を使って協力プレイ用ルームに入室し、onStart に担当会社と接続の引き渡し口を渡す。
 *    引き渡し口は担当会社・相手種別（人間または Bot）も持つ。引き取る前に届いた入室期限切れ・切断の通知は、引き取り時に順に渡す。
 * 入室期限はサーバーに従い、期限切れ通知と失効した席予約は、どちらも「入室期限が切れました」と表示する。
 * 取消後や画面を離れたあとに届く通知では画面を更新しない。古い検索・前のマッチ宛ての通知は無視する。
 */

import { useEffect, useReducer, useRef, useState } from "react";
import type {
  EntryExpiredMessage,
  MatchFoundMessage,
  RoomsFullMessage,
  SearchAcceptedMessage,
  SearchId,
} from "../../shared/messages/protocol";
import type { CompanyId, ParticipantKind } from "../../shared/types/game";
import { MATCH_WAIT_LIMIT_SEC } from "../mocks/mockMatchmaking";
import type { CoopRoomHandlers, CoopRoomSession, MatchmakingSession } from "../network/roomClient";
import { joinCoopRoom, joinMatchmakingRoom, SeatReservationExpiredError } from "../network/roomClient";
import { SatireNotes } from "./MenuSatire";
import type { SatireState } from "./menuSatireContent";
import "./Screens.css";

/** 残り時間の表示を更新する間隔（ms）。1秒の切り替わりを取りこぼさないよう細かめにする。 */
const TICK_MS = 200;

/**
 * 入室した協力プレイ用ルームの接続の引き渡し口。onStart の中で takeOver を呼ぶと接続を引き取れる。
 * 呼ばなければ、マッチング画面を離れる際に接続を閉じる。
 */
export interface CoopRoomHandoff {
  /** マッチで割り当てられた担当会社（onStart の第1引数と同じ）。 */
  company: CompanyId;
  /** 相手の種類。マッチ通知で省略されていたら "human"。 */
  opponent: ParticipantKind;
  /** 接続を引き取り、入室後の通知（入室期限切れ・切断）の受け取り先を設定する。引き取る前に届いた通知もここで届いた順に渡す。 */
  takeOver(handlers: CoopRoomHandlers): CoopRoomSession;
}

type View =
  /** 待機用ルームへ接続中、または検索の受付待ち。 */
  | { status: "connecting" }
  /** 検索中。deadline は受信時刻（performance.now()）に remainingMs を足した時刻。 */
  | { status: "searching"; searchId: SearchId; deadline: number }
  | { status: "matched"; match: MatchFoundMessage; joining: boolean }
  | { status: "roomsFull" }
  | { status: "expired" }
  | { status: "error"; message: string };

type Action =
  | { type: "accepted"; message: SearchAcceptedMessage; now: number }
  | { type: "found"; message: MatchFoundMessage }
  | { type: "roomsFull"; message: RoomsFullMessage }
  | { type: "entryExpired"; message: EntryExpiredMessage }
  | { type: "joining" }
  | { type: "joinExpired" }
  | { type: "disconnected" }
  | { type: "failed"; message: string };

/** 現在の検索・マッチに宛てた通知だけで画面を進める（それ以外はそのまま返して無視する）。 */
function reducer(view: View, action: Action): View {
  switch (action.type) {
    case "accepted":
      return view.status === "connecting"
        ? { status: "searching", searchId: action.message.searchId, deadline: action.now + action.message.remainingMs }
        : view;
    case "found":
      return view.status === "searching" && view.searchId === action.message.searchId
        ? { status: "matched", match: action.message, joining: false }
        : view;
    case "roomsFull": {
      // 検索開始時の満室は searchId: null で届く
      const current = view.status === "connecting" ? null : view.status === "searching" ? view.searchId : undefined;
      return action.message.searchId === current ? { status: "roomsFull" } : view;
    }
    case "entryExpired":
      return view.status === "matched" && view.match.entry.roomId === action.message.roomId ? { status: "expired" } : view;
    case "joining":
      return view.status === "matched" ? { ...view, joining: true } : view;
    case "joinExpired":
      return view.status === "matched" ? { status: "expired" } : view;
    case "disconnected":
      // マッチ成立後は席予約だけで入室できるので、待機用接続が切れても表示を保つ（失効していれば入室時に分かる）
      return view.status === "matched" ? view : reducer(view, { type: "failed", message: "サーバーとの接続が切れました" });
    case "failed":
      // 満室・期限切れの表示は、そのあとの切断などで上書きしない
      return view.status === "roomsFull" || view.status === "expired" ? view : { status: "error", message: action.message };
  }
}

/** 取り消す検索（検索中、または Bot 案内中）。人同士のマッチ成立後や結果表示中は null。 */
function cancellableSearchId(view: View): SearchId | null {
  if (view.status === "searching") return view.searchId;
  if (view.status === "matched" && view.match.opponent === "bot") return view.match.searchId;
  return null;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** joinCoopRoom に渡す通知を、接続を引き取った側へ転送する。引き取られる前に届いた通知は届いた順に保留し、引き取り時に渡す。 */
function createCoopRelay() {
  let target: CoopRoomHandlers | undefined;
  const pending: ((handlers: CoopRoomHandlers) => void)[] = [];
  const forward = (deliver: (handlers: CoopRoomHandlers) => void) => {
    if (target) deliver(target);
    else pending.push(deliver);
  };
  const handlers: CoopRoomHandlers = {
    onEntryExpired: (message) => forward((h) => h.onEntryExpired?.(message)),
    onDisconnected: (code) => forward((h) => h.onDisconnected?.(code)),
  };
  const attach = (next: CoopRoomHandlers) => {
    target = next;
    const queued = pending.splice(0);
    if (queued.length > 0) queueMicrotask(() => queued.forEach((deliver) => deliver(next)));
  };
  return { handlers, attach };
}

export function MatchingScreen({
  onCancel,
  onStart,
  onMatchedChange,
}: {
  onCancel: () => void;
  onStart: (company: CompanyId, handoff: CoopRoomHandoff) => void;
  /** マッチング成立後（成立・入室期限切れの表示中）かどうかが変わったときに通知する。画面を離れるときは false を通知する。 */
  onMatchedChange?: (matched: boolean) => void;
}) {
  const [view, dispatch] = useReducer(reducer, { status: "connecting" });
  const matched = view.status === "matched" || view.status === "expired";
  const onMatchedChangeRef = useRef(onMatchedChange);
  useEffect(() => {
    onMatchedChangeRef.current = onMatchedChange;
  });
  useEffect(() => {
    onMatchedChangeRef.current?.(matched);
  }, [matched]);
  // 画面を離れたら、前回の成立状態を残さない
  useEffect(() => () => onMatchedChangeRef.current?.(false), []);
  /** 残り時間の計算に使う現在時刻（performance.now()）。 */
  const [now, setNow] = useState(() => performance.now());
  // 非同期の完了時に、最新の表示を参照する
  const viewRef = useRef(view);
  useEffect(() => {
    viewRef.current = view;
  });

  /** 待機用接続。閉じたら null。 */
  const matchmakingRef = useRef<MatchmakingSession | null>(null);
  /** 待機用接続を閉じた（取消・画面離脱・入室成功）。以降の待機用ルームの通知で画面を更新しない。 */
  const closedRef = useRef(false);
  /** 画面を表示中か。 */
  const mountedRef = useRef(false);
  /** 「運行開始」の入室処理中。連打を同期的に防ぐ。 */
  const joiningRef = useRef(false);
  /** 入室済みで、まだ引き取られていない協力プレイ用ルームの接続。 */
  const unclaimedCoopRef = useRef<CoopRoomSession | null>(null);
  /** 待機用ルームから入室期限切れを受け取ったルーム（viewRef は再描画まで古いままなので別に持つ）。 */
  const expiredRoomIdRef = useRef<string | null>(null);

  /** 待機用接続を閉じる。cancel なら、検索中・Bot 案内中の検索の取消も送る（取消通知は待たない）。 */
  const closeMatchmaking = (cancel: boolean) => {
    closedRef.current = true;
    const session = matchmakingRef.current;
    matchmakingRef.current = null;
    if (!session) return;
    const searchId = cancel ? cancellableSearchId(viewRef.current) : null;
    if (searchId !== null) session.cancelSearch(searchId);
    void session.leave();
  };

  /** 引き取られなかった協力プレイ用ルームの接続を閉じる。 */
  const releaseUnclaimedCoop = () => {
    const session = unclaimedCoopRef.current;
    unclaimedCoopRef.current = null;
    void session?.leave();
  };

  // 画面を開いたら待機用ルームに接続して検索を始め、画面を離れるときに接続を閉じる
  useEffect(() => {
    let active = true;
    mountedRef.current = true;
    closedRef.current = false;
    const whileOpen =
      <T,>(handle: (message: T) => void) =>
      (message: T) => {
        if (active && !closedRef.current) handle(message);
      };

    joinMatchmakingRoom({
      onSearchAccepted: whileOpen((message) => {
        // 受信時刻を表示用の現在時刻にもそろえ、最初の表示から remainingMs どおりにする
        const receivedAt = performance.now();
        setNow(receivedAt);
        dispatch({ type: "accepted", message, now: receivedAt });
      }),
      onMatchFound: whileOpen((message) => dispatch({ type: "found", message })),
      onRoomsFull: whileOpen((message) => dispatch({ type: "roomsFull", message })),
      onEntryExpired: whileOpen((message) => {
        // 入室処理の完了時に再描画を待たずに判定できるよう、同期的に記録する
        expiredRoomIdRef.current = message.roomId;
        dispatch({ type: "entryExpired", message });
      }),
      onDisconnected: whileOpen(() => dispatch({ type: "disconnected" })),
    }).then(
      (session) => {
        // 接続完了より先に画面を離れた・取り消したなら、そのまま閉じる
        if (!active || closedRef.current) {
          void session.leave();
          return;
        }
        matchmakingRef.current = session;
        session.startSearch();
      },
      (error: unknown) => {
        if (active && !closedRef.current) dispatch({ type: "failed", message: messageOf(error) });
      },
    );

    return () => {
      active = false;
      mountedRef.current = false;
      closeMatchmaking(true);
      releaseUnclaimedCoop();
    };
    // 画面を開いたときに一度だけ接続する
  }, []);

  // 検索中だけ残り時間の表示を更新する
  const deadline = view.status === "searching" ? view.deadline : null;
  useEffect(() => {
    if (deadline === null) return;
    const timer = window.setInterval(() => {
      const t = performance.now();
      setNow(t);
      // 0秒に達したら、結果を待つ間は更新しない
      if (t >= deadline) window.clearInterval(timer);
    }, TICK_MS);
    return () => window.clearInterval(timer);
  }, [deadline]);
  const remainingSec = deadline === null ? null : Math.max(0, Math.ceil((deadline - now) / 1000));

  /** タイトルへ戻る。検索中・Bot 案内中なら取消を送り、待機用接続を閉じる。 */
  const exitToTitle = () => {
    closeMatchmaking(true);
    releaseUnclaimedCoop();
    onCancel();
  };

  const start = (match: MatchFoundMessage) => {
    if (joiningRef.current) return;
    joiningRef.current = true;
    dispatch({ type: "joining" });
    const relay = createCoopRelay();
    joinCoopRoom(match.entry, relay.handlers).then(
      (session) => {
        // 入室完了より先に画面を離れた・期限切れになったなら、入室した接続を閉じる
        if (
          !mountedRef.current ||
          viewRef.current.status !== "matched" ||
          expiredRoomIdRef.current === match.entry.roomId
        ) {
          void session.leave();
          return;
        }
        closeMatchmaking(false);
        unclaimedCoopRef.current = session;
        onStart(match.company, {
          company: match.company,
          opponent: match.opponent ?? "human",
          takeOver: (handlers) => {
            if (unclaimedCoopRef.current === session) unclaimedCoopRef.current = null;
            relay.attach(handlers);
            return session;
          },
        });
      },
      (error: unknown) => {
        joiningRef.current = false;
        if (!mountedRef.current) return;
        dispatch(
          error instanceof SeatReservationExpiredError
            ? { type: "joinExpired" }
            : { type: "failed", message: messageOf(error) },
        );
      },
    );
  };

  // 風刺は確定している表示の状態から選ぶ（状態の説明は下の各パネルが行う）
  const satire: SatireState =
    view.status === "connecting"
      ? "matchingConnecting"
      : view.status === "searching"
        ? remainingSec === 0
          ? "matchingWaiting"
          : "matchingSearching"
        : view.status === "matched"
          ? view.joining
            ? "matchingJoining"
            : "matchingMatched"
          : view.status === "roomsFull"
            ? "matchingFull"
            : view.status === "expired"
              ? "matchingExpired"
              : "matchingError";

  return (
    <div className="sc-screen sc-satire-screen">
      <div className="sc-frame sc-frame--narrow">
        <header className="sc-board sc-board--small">
          <span className="sc-board__kind">協力プレイ</span>
          <h1 className="sc-board__title sc-board__title--small">RAIL STRATEGIST</h1>
        </header>

        {view.status === "matched" ? (
          <MatchedPanel match={view.match} joining={view.joining} onStart={() => start(view.match)} onExit={exitToTitle} />
        ) : view.status === "connecting" || view.status === "searching" ? (
          <section className="sc-search" aria-live="polite">
            <p className="sc-search__label">
              {remainingSec === null ? "サーバーに接続しています" : remainingSec > 0 ? "相手を探しています" : "結果を待っています"}
              <span className="sc-dots" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
            </p>
            <div className="sc-flap" aria-label={remainingSec === null ? "残り時間を確認中" : `残り${remainingSec}秒`}>
              {(remainingSec === null ? "--" : String(remainingSec).padStart(2, "0")).split("").map((d, i) => (
                <span key={i} className="sc-flap__digit">
                  {d}
                </span>
              ))}
              <span className="sc-flap__unit">秒</span>
            </div>
            <p className="sc-search__note">待機の上限は {MATCH_WAIT_LIMIT_SEC} 秒です。</p>
            <button type="button" className="sc-secondary" onClick={exitToTitle}>
              キャンセルしてタイトルへ
            </button>
          </section>
        ) : (
          <section className="sc-search" aria-live="polite">
            <span className="sc-board__kind">お知らせ</span>
            <p className="sc-search__label">
              {view.status === "roomsFull"
                ? "空きがありません"
                : view.status === "expired"
                  ? "入室期限が切れました"
                  : "通信できませんでした"}
            </p>
            {view.status === "error" && <p className="sc-search__note">{view.message}</p>}
            <button type="button" className="sc-secondary" onClick={exitToTitle}>
              タイトルへ戻る
            </button>
          </section>
        )}

        <SatireNotes state={satire} />
      </div>
    </div>
  );
}

/** マッチ成立（人同士、または Bot 案内）の表示。 */
function MatchedPanel({
  match,
  joining,
  onStart,
  onExit,
}: {
  match: MatchFoundMessage;
  joining: boolean;
  onStart: () => void;
  onExit: () => void;
}) {
  const bot = match.opponent === "bot";
  const partner = bot ? "Bot" : "相手";
  return (
    <section className="sc-match" aria-live="polite">
      <div className="sc-match__stamp">マッチ成立</div>
      <p className="sc-match__role">
        あなたは{" "}
        <span className={`sc-board__tag sc-board__tag--${match.company === "A" ? "a" : "b"}`}>{match.company}社</span>
      </p>
      {bot && <p className="sc-search__note">Botとマッチングします</p>}
      <ul className="sc-match__list">
        <li>
          <span>A社</span>
          <b>{match.company === "A" ? "あなた" : partner}</b>
        </li>
        <li>
          <span>B社</span>
          <b>{match.company === "B" ? "あなた" : partner}</b>
        </li>
      </ul>
      <button type="button" className="sc-primary" onClick={onStart} disabled={joining}>
        {joining ? "入室しています…" : "運行開始 ▶"}
      </button>
      {bot && (
        <button type="button" className="sc-secondary" onClick={onExit} disabled={joining}>
          タイトルへ戻る
        </button>
      )}
    </section>
  );
}
