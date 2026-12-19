/**
 * 1ゲーム（全50ターン）の進行に関する共通型定義。
 *
 * 盤面（board.ts）・列車（train.ts）・乗客/山札（passenger.ts）の各ドメイン型を束ね、
 * ターン・フェーズ・タイマー、要請、減点集計、プレイモード・参加者、難易度プリセット、
 * サーバ側のゲーム状態とクライアント向けの表示状態、プレイ履歴・ログを表す。
 *
 * - 本ゲームは2人の協力ゲーム（対戦ではない）。評価は2社の減点の合算（チームスコア）で行う（FR-12）。
 * - 他ファイルの型は import type で参照し、ここでは再定義しない
 *   （board.ts / train.ts / passenger.ts は本ファイルの CompanyId 等を参照するため、型のみの相互参照とする）。
 * - 未確定事項（TBD）はオプショナル項目・ユニオン型で表し、値を決め打ちしない。
 * - 永続化（DB）や通信（Colyseus 等）の実装詳細はここに含めない。
 *
 * 参照: docs/00_gamedesign_abstract.md, docs/01_requirements..md, docs/05_turn_rules.md,
 *       docs/06_board_data_model.md, docs/07_passenger_and_deck_rules.md
 */

import type { Board, NodeId, StationId, TrainId } from "./board";
import type {
  DeckComposition,
  DeckKind,
  DeckSet,
  PassengerCollection,
  PassengerCounts,
  PassengerSpawnResult,
  YellowHandover,
} from "./passenger";
import type { Train } from "./train";

// ---------------------------------------------------------------------------
// 会社（プレイヤーロール）
// ---------------------------------------------------------------------------

/** 運行指令を担当する会社。2人プレイでは各プレイヤーに1社ずつ割り当てる（FR-01）。 */
export type CompanyId = "A" | "B";

/** すべての会社ID（ループ・初期化用）。 */
export const COMPANY_IDS: readonly CompanyId[] = ["A", "B"] as const;

/** 会社ごとに値を持つマップ。 */
export type PerCompany<T> = Record<CompanyId, T>;

/** 相手の会社を返す。 */
export function getOtherCompany(company: CompanyId): CompanyId {
  return company === "A" ? "B" : "A";
}

// ---------------------------------------------------------------------------
// 時刻・ターン
// ---------------------------------------------------------------------------

/** 時刻（UNIX epoch ミリ秒）。 */
export type UnixTimeMs = number;

/** 1ゲームの総ターン数（FR-11）。 */
export const TOTAL_TURNS = 50;

/**
 * ターン番号（1始まり、1〜TOTAL_TURNS）。
 * 型レベルでは number だが、意図を明示するためのエイリアス。
 */
export type TurnNumber = number;

// ---------------------------------------------------------------------------
// フェーズ・タイマー（ステートマシン）
// ---------------------------------------------------------------------------

/**
 * ゲームのフェーズ（FR-13）。
 * - ready:     Ready待ち（次ターン開始準備・スタート押下待ち。要請送信可）
 * - operation: 操作フェーズ（制限時間内の操作入力）
 * - resolving: 自動解決フェーズ（サーバ一括処理中）
 * - finished:  ゲーム終了（50ターン完了・リザルト）
 */
export type GamePhase = "ready" | "operation" | "resolving" | "finished";

/** 操作フェーズの制限時間（秒）の既定値（FR-14）。プリセットで上書きできる。 */
export const OPERATION_TIME_LIMIT_SEC = 60;

/**
 * フェーズのタイマー状態。
 * サーバは毎秒のティックを配信せず、終了時刻を配信する。残り時間はクライアントが
 * endsAt から描画する（NFR-03）。
 */
export interface PhaseTimerState {
  phase: GamePhase;
  /** このフェーズに入った時刻。 */
  startedAt: UnixTimeMs;
  /** 制限時間で終わる時刻。制限時間のないフェーズ（ready / resolving / finished）では null。 */
  endsAt: UnixTimeMs | null;
  /** 制限時間（秒）。制限時間のないフェーズでは null。 */
  durationSec: number | null;
}

/** ターンの進行状態（サイドバー表示・サーバのステートマシン用）。 */
export interface TurnState {
  /** 現在のターン番号（1〜totalTurns）。 */
  turn: TurnNumber;
  /** 総ターン数（通常は TOTAL_TURNS）。 */
  totalTurns: number;
  timer: PhaseTimerState;
  /** 各社の Ready（スタート押下）状態。ready フェーズでのみ意味を持つ。 */
  readyByCompany: PerCompany<boolean>;
  /** 各社の操作確定状態。operation フェーズでのみ意味を持つ。 */
  submittedByCompany: PerCompany<boolean>;
}

/** 残りターン数（現在のターンを含む）。 */
export function getRemainingTurns(state: TurnState): number {
  return Math.max(0, state.totalTurns - state.turn + 1);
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

/** すべての要請の種別（ループ・初期化用）。 */
export const REQUEST_KINDS: readonly RequestKind[] = ["go", "stop"] as const;

/** 要請の種別ごとに値を持つマップ。 */
export type PerRequestKind<T> = Record<RequestKind, T>;

/** 1ゲームで各社が送信できる、要請の種別ごとの回数（GO・STOP それぞれ1回、FR-23）。 */
export const REQUEST_LIMIT_PER_KIND = 1;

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
  /** 送信した時刻（サーバ確定）。 */
  sentAt?: UnixTimeMs;
}

/**
 * 1社分の要請の状態（サイドバーの送信/受信UI用）。
 * GO・STOP はそれぞれ1ゲームに1回まで送信できるため、種別ごとに持つ。
 */
export interface RequestState {
  /** 自社が送信した要請（種別ごと）。未送信なら null（= まだ送信できる）。 */
  sent: PerRequestKind<TrainRequest | null>;
  /** 相手から受信した要請（種別ごと）。未受信なら null。 */
  received: PerRequestKind<TrainRequest | null>;
}

/** 要請の送信入力（クライアント → サーバ）。送信元・ターン・時刻はサーバ側で確定する。 */
export interface RequestDraft {
  kind: RequestKind;
  comment?: string;
}

/** 初期状態（GO・STOP とも未送信・未受信）の RequestState を生成する。 */
export function createEmptyRequestState(): RequestState {
  return {
    sent: { go: null, stop: null },
    received: { go: null, stop: null },
  };
}

/** まだ送信できる要請の種別。 */
export function getAvailableRequestKinds(state: RequestState): RequestKind[] {
  return REQUEST_KINDS.filter((kind) => state.sent[kind] === null);
}

/** 指定したターンに、いずれかの種別の要請をすでに送信しているか。 */
export function hasSentRequestInTurn(state: RequestState, turn: TurnNumber): boolean {
  return REQUEST_KINDS.some((kind) => state.sent[kind]?.sentTurn === turn);
}

/**
 * 指定した種別の要請を送信できるか（FR-23）。
 * - Ready待ちフェーズ中であること
 * - その種別が未送信であること（GO・STOP それぞれ1ゲームに1回）
 * - そのターンにまだ要請を送信していないこと（1回のReady待ちで送れるのは片方のみ）
 */
export function canSendRequest(
  state: RequestState,
  kind: RequestKind,
  phase: GamePhase,
  turn: TurnNumber,
): boolean {
  return phase === "ready" && state.sent[kind] === null && !hasSentRequestInTurn(state, turn);
}

// ---------------------------------------------------------------------------
// 減点（ペナルティ）
// ---------------------------------------------------------------------------

/**
 * 減点要因の種別（FR-30〜FR-34）。
 * - overCapacity:       駅の最大旅客待機数超過で乗客を追加できなかった（1名ごと）
 * - blockedAhead:       移動先ブロックの占有・玉突きで移動できなかった（1編成ごと）
 * - royalTrainStopped:  自動進行中の王宮列車が停止した（1回ごと。blockedAhead とは重複しない）
 * - freightNotArrived:  ゲーム終了時に貨物列車が目的地に未到着（1編成ごと）
 * - yellowNotDelivered: ゲーム終了時に列車が黄色の乗客を保持したまま（1名ごと）
 *
 * 要因を追加する場合は PENALTY_KINDS と createEmptyPenaltyCounts も更新する。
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

/** 減点要因ごとの減点量（点数）。 */
export type PenaltyPoints = Record<PenaltyKind, number>;

/**
 * 減点要因ごとの1単位あたりの減点値。難易度プリセットから読み込み、型側では固定しない
 * （A-02, TBD-03）。
 */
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
  /** 減点要因ごとの累積減点量（内訳表示用）。 */
  points: PenaltyPoints;
}

/** 会社別の減点とチームスコア。 */
export interface ScoreState {
  /** 会社別の減点（内訳）。 */
  byCompany: PerCompany<PenaltySummary>;
  /**
   * チームスコア（少ないほど良い）。ゲーム中は2社の累積減点の合算（getTeamPenaltyTotal(byCompany) と一致）。
   * 終了時は輸送完了人数を差し引いた最終減点（getFinalTeamPenalty）で確定する。
   */
  teamTotal: number;
  /** チームの黄色の輸送完了人数（相手会社管轄の直通境界へ進入して受け渡した黄色の乗客の累計）。 */
  yellowTransported: number;
}

/** 1件の減点イベント（自動解決フェーズで発生したものの記録・演出用）。 */
export interface PenaltyEvent {
  /** 発生したターン。 */
  turn: TurnNumber;
  /** 減点を集計する会社（発生した場所を管轄する会社）。 */
  company: CompanyId;
  /** 減点要因。 */
  kind: PenaltyKind;
  /** 発生件数（例：溢れた乗客数）。 */
  count: number;
  /** この件で加算された減点（count × 単位減点値）。 */
  points: number;
  /** 関係する駅（定員オーバー等）。 */
  stationId?: StationId;
  /** 関係する列車（閉塞・王宮列車停止・未到着等）。 */
  trainId?: TrainId;
  /** 発生した場所（ブロック・拠点）。 */
  nodeId?: NodeId;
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
  return { total: 0, counts: createEmptyPenaltyCounts(), points: createEmptyPenaltyCounts() };
}

/** チームスコア（2社の累積減点の合算）。少ないほど良い（FR-12）。 */
export function getTeamPenaltyTotal(penalties: PerCompany<PenaltySummary>): number {
  return COMPANY_IDS.reduce((sum, company) => sum + penalties[company].total, 0);
}

/**
 * 終了時の最終チーム減点。max(0, A社減点 + B社減点 − 黄色の輸送完了人数)。
 * 輸送1人につき1点を差し引くが、0点未満にはならない。会社別の減点内訳は変更しない。
 */
export function getFinalTeamPenalty(penalties: PerCompany<PenaltySummary>, yellowTransported: number): number {
  return Math.max(0, getTeamPenaltyTotal(penalties) - yellowTransported);
}

/** 初期状態（両社とも減点 0・輸送実績 0 人）の ScoreState を生成する。 */
export function createEmptyScoreState(): ScoreState {
  return {
    byCompany: { A: createEmptyPenaltySummary(), B: createEmptyPenaltySummary() },
    teamTotal: 0,
    yellowTransported: 0,
  };
}

/** 減点イベントを ScoreState に反映する（破壊的に更新し、同じオブジェクトを返す）。 */
export function applyPenaltyEvent(score: ScoreState, event: PenaltyEvent): ScoreState {
  const summary = score.byCompany[event.company];
  summary.counts[event.kind] += event.count;
  summary.points[event.kind] += event.points;
  summary.total += event.points;
  score.teamTotal = getTeamPenaltyTotal(score.byCompany);
  return score;
}

// ---------------------------------------------------------------------------
// プレイモード・参加者・ルーム
// ---------------------------------------------------------------------------

/**
 * プレイモード（FR-01〜FR-03）。
 * - multi: 2人マルチプレイ（野良マッチング）
 * - solo:  1人プレイ（相手会社は簡易Botが担当し、Botと協力する）
 */
export type PlayMode = "multi" | "solo";

/** 参加者の種別。 */
export type ParticipantKind = "human" | "bot";

/** 人間プレイヤーのアカウント区分（戦歴の保存可否、FR-50）。 */
export type AccountKind = "registered" | "guest";

/** 1社を担当する参加者。 */
export interface Participant {
  company: CompanyId;
  kind: ParticipantKind;
  /** 人間プレイヤーのアカウント区分。Bot では null。 */
  account: AccountKind | null;
  /** 登録ユーザーのID。ゲスト・Bot では null。 */
  userId: string | null;
  /** 表示名（任意）。 */
  displayName?: string;
}

/** 戦歴を保存できる参加者か（ゲスト・Bot は保存しない、FR-50）。 */
export function isHistoryRecordable(participant: Participant): boolean {
  return (
    participant.kind === "human" && participant.account === "registered" && participant.userId !== null
  );
}

/**
 * ルームの状態。
 * - matching: マッチング待ち
 * - playing:  ゲーム進行中
 * - finished: 正常終了（50ターン完了）
 * - aborted:  中断（切断等。扱いの詳細は未定）
 */
export type RoomStatus = "matching" | "playing" | "finished" | "aborted";

// ---------------------------------------------------------------------------
// 難易度プリセット（外部 JSON / DB、FR-10）
// ---------------------------------------------------------------------------

/**
 * 難易度プリセット識別子（FR-10）。
 * 実データは config/presets/<id>.json 等の外部定義から読み込む。
 */
export type DifficultyPresetId = "easy" | "normal" | "hard";

/**
 * 特殊列車（貨物・王宮）の出現タイミング。
 * 発生条件の詳細（TBD-02）が決まったら種別を追加する。
 * - atTurn: 指定ターンに出現する（プリセットで受理するのはこの種別のみ）
 * - every:  startTurn から interval ターンごとに出現する（未対応。プリセットの検証で拒否する）
 */
export type SpawnTiming =
  | { type: "atTurn"; turn: TurnNumber }
  | { type: "every"; interval: number; startTurn?: TurnNumber };

/** 貨物列車の出現設定（発生元・目的地はシナリオで指定。どちらの積み込み基地にもなり得る）。 */
export interface FreightSpawnSpec {
  timing: SpawnTiming;
  /** 発生元の積み込み基地（CargoBaseNode の id）。 */
  originId: NodeId;
  /** 目的地の積み込み基地（CargoBaseNode の id。発生元とは別の基地）。 */
  destinationId: NodeId;
  /** この回に発生する貨物列車の編成数（1以上）。暫定仕様（docs/17 4章）。 */
  count: number;
}

/** 王宮列車の出現設定（1件につき1編成。経路はシステムが目的地へ向けて自動で決める）。 */
export interface RoyalSpawnSpec {
  timing: SpawnTiming;
  /** 出現するブロック（BlockNode の id）。 */
  spawnBlockId: NodeId;
  /** 到着して盤面から消える車両基地（DepotNode の id）。暫定仕様（docs/17 4章）。 */
  destinationId: NodeId;
}

/** まだ発車していない特殊列車の予定（サーバー専用。発車した予定は取り除く）。 */
export interface SpecialSchedule {
  freight: FreightSpawnSpec[];
  royal: RoyalSpawnSpec[];
}

/** 山札・乗客発生の設定。 */
export interface DeckPresetConfig {
  /** 全体デッキのカード表（各社の山札は駅の所属会社で分けて作る）。 */
  composition: DeckComposition;
  /** 通常の山札を各社が毎ターン引く枚数（省略時は passenger.ts の既定値。TBD-08）。 */
  normalDrawsPerTurn?: number;
}

/** 未登場の特殊車両のストック（盤面に出ていない王宮列車・貨物列車の編成数）。 */
export interface VehicleStock {
  royal: number;
  freight: number;
}

/** 車両カードの総数（ゲーム共通の固定条件。初期配置の配分は調整できるが、総数は変えない）。 */
export interface VehicleTotals {
  /** 各社の普通列車。 */
  local: PerCompany<number>;
  /** 王宮列車（特別仕様車）。 */
  royal: number;
  /** 貨物列車。 */
  freight: number;
}

/** 車両カードの総数（docs/16 2章）：A社・B社の普通列車18編成ずつ、王宮列車2編成、貨物列車4編成。 */
export const VEHICLE_TOTALS: VehicleTotals = {
  local: { A: 18, B: 18 },
  royal: 2,
  freight: 4,
};

/** 車両カードの総数の合計（42）。 */
export function getTotalVehicles(totals: VehicleTotals = VEHICLE_TOTALS): number {
  return totals.local.A + totals.local.B + totals.royal + totals.freight;
}

/** 初期盤面（ゲーム開始時の配置）。 */
export interface InitialSetup {
  /** 初期配置の列車（ブロック上・車両基地・終点車庫内を含む）。 */
  trains: Train[];
  /** 駅ごとの初期待機乗客（省略した駅は 0 人）。 */
  stationPassengers?: Partial<Record<StationId, PassengerCounts>>;
  /** 未登場の特殊車両のストック（省略時は未登場なし）。 */
  vehicleStock?: VehicleStock;
}

/** 難易度プリセット。 */
export interface DifficultyPreset {
  id: DifficultyPresetId;
  /** 表示名。 */
  name: string;
  description?: string;
  /** 操作フェーズの制限時間（秒）。省略時は OPERATION_TIME_LIMIT_SEC。 */
  operationTimeLimitSec?: number;
  /** 減点要因ごとの1単位あたりの減点値（TBD-03）。 */
  penaltyValues: PenaltyValues;
  initialSetup: InitialSetup;
  deck: DeckPresetConfig;
  /** 貨物列車の出現スケジュール。 */
  freightSchedule: FreightSpawnSpec[];
  /** 王宮列車の出現スケジュール。 */
  royalSchedule: RoyalSpawnSpec[];
}

/** 特殊列車の出現カウントダウン（サイドバー表示用）。 */
export interface SpawnCountdown {
  kind: "freight" | "royal";
  /** 次に出現するターン。予定がなければ null。 */
  nextTurn: TurnNumber | null;
}

// ---------------------------------------------------------------------------
// ゲーム状態（サーバ）・クライアント表示状態
// ---------------------------------------------------------------------------

/** ゲームID（ルームID）。 */
export type GameId = string;

/**
 * サーバが保持するゲーム全体の状態（両社の盤面を含む。そのままクライアントへ送らない）。
 */
export interface GameState {
  gameId: GameId;
  status: RoomStatus;
  mode: PlayMode;
  difficulty: DifficultyPresetId;
  participants: PerCompany<Participant>;
  turnState: TurnState;
  /** 盤面全体（両社・境界ブロック）。 */
  board: Board;
  /** すべての列車。 */
  trains: Record<TrainId, Train>;
  /** 会社ごとの山札（山の並びはサーバのみが知る）。 */
  decks: DeckSet;
  /**
   * 山札のシャッフルに使う乱数の状態（32bit の整数。shared/engine/random.ts）。
   * 山札の並びと同じく、サーバのみが知るべき値（秘匿は ROOM-04 で扱う）。
   */
  rngState: number;
  requests: PerCompany<RequestState>;
  score: ScoreState;
  countdowns: SpawnCountdown[];
  /** 各社が毎ターン引く通常の山札の枚数（発生予定の表示用）。プリセットから生成した状態のみ持つ。 */
  normalDrawsPerTurn?: number;
  /** 未登場の特殊車両のストック。プリセットから生成した状態のみ持つ（クライアントへは配信しない）。 */
  vehicleStock?: VehicleStock;
  /** 未発車の特殊列車の予定。プリセットから生成した状態のみ持つ（クライアントへは配信しない）。 */
  specialSchedule?: SpecialSchedule;
  /** これまでのターンのログ（NFR-05）。 */
  turnLogs: TurnLogRecord[];
  startedAt: UnixTimeMs;
  endedAt: UnixTimeMs | null;
}

/** 山札の枚数のみ（山の並び・中身は公開しない）。 */
export type DeckCounts = Record<DeckKind, { drawPile: number; discardPile: number }>;

/**
 * クライアントへ配信する表示状態（閲覧する会社ごとにフィルタリングしたもの、FR-04）。
 * 相手会社の未公開の盤面（ブロック・駅・列車・拠点）は含めない。
 * 境界ブロックの扱いは TBD-06。
 */
export interface ClientGameView {
  gameId: GameId;
  /** 閲覧している会社。 */
  viewer: CompanyId;
  status: RoomStatus;
  mode: PlayMode;
  difficulty: DifficultyPresetId;
  participants: PerCompany<Participant>;
  turnState: TurnState;
  /** 閲覧する会社に公開される範囲だけに絞った盤面。 */
  board: Board;
  /** 閲覧する会社に公開される列車のみ。 */
  trains: Record<TrainId, Train>;
  /** 自社の山札の枚数。 */
  deckCounts: DeckCounts;
  /** 自社の要請の状態（種別ごとの送信済み・受信した要請）。 */
  request: RequestState;
  /** スコア（協力ゲームのため、チームスコアと両社の内訳を表示する）。 */
  score: ScoreState;
  countdowns: SpawnCountdown[];
  /** 自社が毎ターン引く通常の山札の枚数（山札の内容は含まない）。ない場合は既定値で表示する。 */
  normalDrawsPerTurn?: number;
  /** 直前の自動解決で自社に共有された結果（受け渡し・減点など）。 */
  lastResolution: ResolutionSummary | null;
}

/** 1回の自動解決で閲覧する会社に共有する結果。 */
export interface ResolutionSummary {
  turn: TurnNumber;
  /** 自社で発生した減点。 */
  penaltyEvents: PenaltyEvent[];
  /** 自社が受け取った黄色の乗客の受け渡し。 */
  handoversReceived: YellowHandover[];
  /** 直通境界ブロックで受け取った列車。 */
  trainsReceived: TrainId[];
}

// ---------------------------------------------------------------------------
// プレイ履歴・ログ（登録ユーザーのみ保存、FR-50 / NFR-05）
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

/** プレイ履歴のサマリ（戦歴一覧用）。 */
export interface MatchHistorySummary extends GameResult {
  gameId: GameId;
  mode: PlayMode;
  participants: PerCompany<Participant>;
  startedAt: UnixTimeMs;
  endedAt: UnixTimeMs;
  /** 正常終了か中断か。 */
  status: Extract<RoomStatus, "finished" | "aborted">;
}

/** 1ターン分のログ（NFR-05）。 */
export interface TurnLogRecord {
  turn: TurnNumber;
  /** ターン終了時点の駅ごとの待機乗客（色ごと）。 */
  stationWaiting: Record<StationId, PassengerCounts>;
  /** このターンの減点要因ごとの発生回数（会社ごと）。 */
  penaltyCounts: PerCompany<PenaltyCounts>;
  /** このターンの減点イベント。 */
  penaltyEvents: PenaltyEvent[];
  /** このターンの乗客発生（カード1枚ごと）。 */
  spawns: PassengerSpawnResult[];
  /** このターンの乗客回収。 */
  collections: PassengerCollection[];
  /** このターンの黄色の乗客の受け渡し。 */
  handovers: YellowHandover[];
  /** このターンに送信された要請。 */
  requests: TrainRequest[];
}

/** 1ゲーム分の詳細ログ（サマリ＋ターンごとのログ）。 */
export interface GameLogEntry {
  summary: MatchHistorySummary;
  turns: TurnLogRecord[];
}
