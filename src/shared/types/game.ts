/**
 * ゲーム進行（ターン・フェーズ）、難易度、減点、要請に関する共通型定義。
 *
 * クライアントUI・サーバロジックの双方から参照される。
 * 永続化（DB）や通信（Colyseus 等）の実装詳細はここに含めない。
 *
 * 参照: docs/00_gamedesign_abstract.md, docs/01_requirements..md
 */

// ---------------------------------------------------------------------------
// 会社（プレイヤーロール）
// ---------------------------------------------------------------------------

/** 運行指令を担当する会社。2人プレイでは各プレイヤーに1社ずつ割り当てる（FR-01）。 */
export type CompanyId = "A" | "B";

/** すべての会社ID（ループ・初期化用）。 */
export const COMPANY_IDS: readonly CompanyId[] = ["A", "B"] as const;

/** 会社ごとに値を持つマップ。 */
export type PerCompany<T> = Record<CompanyId, T>;

// ---------------------------------------------------------------------------
// ターン
// ---------------------------------------------------------------------------

/** 1ゲームの総ターン数（FR-11）。 */
export const TOTAL_TURNS = 25;

/**
 * ターン番号（1始まり、1〜TOTAL_TURNS）。
 * 型レベルでは number だが、意図を明示するためのエイリアス。
 */
export type TurnNumber = number;

// ---------------------------------------------------------------------------
// フェーズ（ステートマシン）
// ---------------------------------------------------------------------------

/**
 * ゲームのフェーズ（FR-13）。
 * - ready:     Ready待ち（次ターン開始準備・要請送信可）
 * - operation: 操作フェーズ（制限時間あり）
 * - resolving: 自動解決フェーズ（サーバ一括処理）
 * - finished:  ゲーム終了（リザルト）
 */
export type GamePhase = "ready" | "operation" | "resolving" | "finished";

/** 操作フェーズの制限時間（秒）（FR-14）。 */
export const OPERATION_TIME_LIMIT_SEC = 60;

/**
 * ゲーム進行状態のスナップショット。
 * サイドバー表示（残りターン・フェーズ・残り時間）やサーバのステートマシンで使用する。
 */
export interface GameProgress {
  /** 現在のターン番号（1〜TOTAL_TURNS）。 */
  turn: TurnNumber;
  /** 総ターン数（通常は TOTAL_TURNS）。 */
  totalTurns: number;
  /** 現在のフェーズ。 */
  phase: GamePhase;
  /** 各社の Ready（スタート押下）状態。ready フェーズでのみ意味を持つ。 */
  ready: PerCompany<boolean>;
  /** 各社の操作確定状態。operation フェーズでのみ意味を持つ。 */
  operationCommitted: PerCompany<boolean>;
  /**
   * 操作フェーズの締切時刻（UNIX epoch ミリ秒）。operation フェーズ以外では null。
   * 秒単位のカウントダウンはクライアント側でこの値から描画する（NFR-03）。
   */
  operationDeadlineMs: number | null;
}

// ---------------------------------------------------------------------------
// 難易度プリセット
// ---------------------------------------------------------------------------

/**
 * 難易度プリセット識別子（FR-10）。
 * 実データは config/presets/<id>.json 等の外部定義から読み込む。
 */
export type DifficultyPresetId = "easy" | "normal" | "hard";

// ---------------------------------------------------------------------------
// 減点（ペナルティ）
// ---------------------------------------------------------------------------

/**
 * 減点要因の種別（FR-30〜FR-33）。
 * - overCapacity:      駅の最大旅客待機数超過で乗客を追加できなかった（1名ごと）
 * - blockedAhead:      進行先に別の列車が停止（占有）していた（1件ごと）
 * - royalTrainStopped: 自動進行中の王宮列車が停止した（1回ごと）
 * - freightNotArrived: ゲーム終了時に貨物列車が目的地に未到着（1編成ごと）
 * - yellowNotDelivered: ゲーム終了時に列車が黄色の乗客を保持したまま（1名ごと、FR-34）
 */
export type PenaltyKind =
  | "overCapacity"
  | "blockedAhead"
  | "royalTrainStopped"
  | "freightNotArrived"
  | "yellowNotDelivered";

/** すべての減点要因（ループ・初期化用）。 */
export const PENALTY_KINDS: readonly PenaltyKind[] = [
  "overCapacity",
  "blockedAhead",
  "royalTrainStopped",
  "freightNotArrived",
  "yellowNotDelivered",
] as const;

/** 減点要因ごとの発生回数（判定単位での件数）。 */
export type PenaltyCounts = Record<PenaltyKind, number>;

/** 減点要因ごとの1単位あたりの減点値。難易度プリセットから読み込む（A-02）。 */
export type PenaltyValues = Record<PenaltyKind, number>;

/**
 * 1社分の減点状況。
 * 各減点は発生した場所を管轄する会社（直通境界ブロックでは受け取る側）に集計する。
 * 評価は2社の合算（チームスコア）で行う（協力ゲーム、FR-12）。
 */
export interface PenaltySummary {
  /** この会社で発生した累積減点（ペナルティ合計）。 */
  total: number;
  /** 減点要因ごとの累積発生回数（ログ・リザルト表示用、NFR-05）。 */
  counts: PenaltyCounts;
}

/** 1件の減点イベント（自動解決フェーズで発生したものの記録・演出用）。 */
export interface PenaltyEvent {
  /** 発生したターン。 */
  turn: TurnNumber;
  /** 減点を受けた会社。 */
  company: CompanyId;
  /** 減点要因。 */
  kind: PenaltyKind;
  /** 発生件数（例：溢れた乗客数）。 */
  count: number;
  /** この件で加算された減点（count × 単位減点値）。 */
  points: number;
}

/** すべての要因が 0 の PenaltyCounts を生成する。 */
export function createEmptyPenaltyCounts(): PenaltyCounts {
  return {
    overCapacity: 0,
    blockedAhead: 0,
    royalTrainStopped: 0,
    freightNotArrived: 0,
    yellowNotDelivered: 0,
  };
}

/** 初期状態（減点 0）の PenaltySummary を生成する。 */
export function createEmptyPenaltySummary(): PenaltySummary {
  return { total: 0, counts: createEmptyPenaltyCounts() };
}

/** チームスコア（2社の累積減点の合算）。少ないほど良い（FR-12）。 */
export function getTeamPenaltyTotal(penalties: PerCompany<PenaltySummary>): number {
  return COMPANY_IDS.reduce((sum, company) => sum + penalties[company].total, 0);
}

// ---------------------------------------------------------------------------
// 要請（サイドバーの定型シグナル）
// ---------------------------------------------------------------------------

/**
 * 要請の種別（FR-23）。
 * - go:   「電車を送ってください！」（臨時列車要請）
 * - stop: 「電車を止めてください！」（運休要請）
 */
export type RequestKind = "go" | "stop";

/** 要請に添付できる任意コメントの最大文字数（仮値）。 */
export const REQUEST_COMMENT_MAX_LENGTH = 30;

/** 1ゲームで各社が送信できる要請の回数（FR-23）。 */
export const REQUEST_LIMIT_PER_GAME = 1;

/** 送信された要請。 */
export interface TrainRequest {
  /** 送信元の会社。 */
  from: CompanyId;
  /** 送信先の会社。 */
  to: CompanyId;
  /** 要請の種別。 */
  kind: RequestKind;
  /** 任意の短いコメント（最大 REQUEST_COMMENT_MAX_LENGTH 文字）。 */
  comment?: string;
  /** 送信したターン（Ready待ち中のみ送信可）。 */
  sentTurn: TurnNumber;
}

/** 1社分の要請の状態（サイドバーの送信/受信UI用）。 */
export interface RequestState {
  /** このゲームで要請を送信済みか（送信は1回まで）。 */
  sent: boolean;
  /** 自社が送信した要請。未送信なら null。 */
  sentRequest: TrainRequest | null;
  /** 相手から受信した要請。未受信なら null。 */
  receivedRequest: TrainRequest | null;
}

/** 要請の送信入力（クライアント → サーバ）。送信元・ターンはサーバ側で確定する。 */
export interface RequestDraft {
  kind: RequestKind;
  comment?: string;
}

/** 初期状態（未送信・未受信）の RequestState を生成する。 */
export function createEmptyRequestState(): RequestState {
  return { sent: false, sentRequest: null, receivedRequest: null };
}

// ---------------------------------------------------------------------------
// 結果
// ---------------------------------------------------------------------------

/** ゲーム終了時の結果（FR-12）。 */
export interface GameResult {
  /** 使用した難易度プリセット。 */
  difficulty: DifficultyPresetId;
  /** 実施ターン数。 */
  turnsPlayed: number;
  /** 各社の最終減点状況（内訳）。 */
  penalties: PerCompany<PenaltySummary>;
  /** チームスコア（2社の累積減点の合算。getTeamPenaltyTotal(penalties) と一致させる）。2人共通の結果として記録する。 */
  teamTotal: number;
}
