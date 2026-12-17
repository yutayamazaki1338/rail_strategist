/**
 * 乗客・山札に関する共通型定義。
 *
 * - 乗客は個別のデータを持たず、色（属性）ごとの人数で管理する。
 *   駅の待機乗客は board.ts の Station.waiting（PassengerCounts）で持つ。
 * - 列車は基本的に乗客を保持しない。緑・青の乗客は回収した時点で消化され、山札を引く契機になる。
 *   黄色の乗客のみ train.ts の LocalTrain.yellowPassengers に人数を保持し、
 *   直通境界ブロックで受け渡されたら、受け取る側が人数分だけ黄色の山札を引いて 0 に戻す。
 * - 山札は会社ごとに持つ。各社の山札は全体デッキをカードの発生駅の所属会社で分けたもので、
 *   自社の山札には自社の駅のカードのみが含まれる。ドロー・乗客発生・定員オーバー判定も会社ごとに行う。
 * - 通常の山札のドロー枚数（TBD-08）は型に固定せず、プリセットや定数で与える。
 *
 * 参照: docs/07_passenger_and_deck_rules.md, docs/01_requirements..md（FR-25, FR-30, FR-34）
 */

import type { Board, LineColor, StationId, TrainId } from "./board";
import { OUTBOUND_LINE_BY_COMPANY } from "./board";
import type { CompanyId, PerCompany, TurnNumber } from "./game";

// ---------------------------------------------------------------------------
// 乗客の色（属性）
// ---------------------------------------------------------------------------

/**
 * 乗客の色（07 1.1章）。
 * - green:  緑線方向（右→左 `←`）への移動需要
 * - blue:   青線方向（左→右 `→`）への移動需要
 * - yellow: 他社エリアへの直通輸送が必要な乗客
 *
 * green / blue は board.ts の路線カラー（LineColor）と同じ値を使う。
 */
export type PassengerColor = LineColor | "yellow";

/** すべての乗客の色（ループ・初期化用）。 */
export const PASSENGER_COLORS: readonly PassengerColor[] = ["green", "blue", "yellow"] as const;

/** 色ごとの乗客数。 */
export type PassengerCounts = Record<PassengerColor, number>;

// ---------------------------------------------------------------------------
// 山札（07 2章）
// ---------------------------------------------------------------------------

/**
 * 山札の種別（カードの枠色）。
 * - normal: 通常の山札（白枠）。毎ターン定数枚を引く
 * - green:  緑の山札（緑枠）。緑の乗客を回収した人数分だけ引く
 * - blue:   青の山札（青枠）。青の乗客を回収した人数分だけ引く
 * - yellow: 黄色の山札（黄枠）。黄色の乗客を保持した列車を直通境界ブロックで受け取った際に、その人数分だけ引く
 */
export type DeckKind = "normal" | "green" | "blue" | "yellow";

/** すべての山札種別（ループ・初期化用）。 */
export const DECK_KINDS: readonly DeckKind[] = ["normal", "green", "blue", "yellow"] as const;

/** 山札種別ごとに、カードに記載される乗客の色（07 2.1章）。 */
export const DECK_CARD_COLORS: Readonly<Record<DeckKind, readonly PassengerColor[]>> = {
  normal: ["green", "blue"],
  green: ["blue"],
  blue: ["green"],
  yellow: ["yellow"],
};

/**
 * 会社 company の駅で、路線 line のホームに停車した普通列車が回収できる乗客の色（07 4章、TBD-09）。
 * 停車したホームの路線と同じ色に加え、相手会社へ向かう線（OUTBOUND_LINE_BY_COMPANY）なら黄色も回収できる。
 */
export function getCollectableColors(company: CompanyId, line: LineColor): PassengerColor[] {
  return line === OUTBOUND_LINE_BY_COMPANY[company] ? [line, "yellow"] : [line];
}

/** 回収した乗客の色ごとに、引く山札（黄色は回収ではなく直通受け取りで引くため対象外）。 */
export const COLLECTION_DRAW_DECK: Readonly<Partial<Record<PassengerColor, DeckKind>>> = {
  green: "green",
  blue: "blue",
};

/** 通常の山札を各社が毎ターン引く枚数の既定値（TBD-08。プリセットで上書きできる）。 */
export const DEFAULT_NORMAL_DRAWS_PER_TURN = 2;

/** カードID（会社内で一意）。 */
export type CardId = string;

/** 山札のカード1枚。 */
export interface PassengerCard {
  id: CardId;
  /** 所属する山札の種別（枠色）。 */
  deck: DeckKind;
  /** 発生駅（カードを持つ会社の駅）。 */
  stationId: StationId;
  /** 発生する乗客の色（向き）。 */
  color: PassengerColor;
  /** 発生人数（現行のカードはすべて 1）。 */
  count: number;
}

/**
 * 1つの山札（山と捨て札）。
 * 山が空になったら捨て札をシャッフルして山に戻す。
 */
export interface Deck {
  kind: DeckKind;
  /** 山（先頭が次に引くカード）。 */
  drawPile: PassengerCard[];
  /** 捨て札（引いたカード）。 */
  discardPile: PassengerCard[];
}

/** 1社が持つ山札一式（4種類）。 */
export type CompanyDecks = Record<DeckKind, Deck>;

/** 全社の山札（会社ごと）。 */
export type DeckSet = PerCompany<CompanyDecks>;

/**
 * 山札の構成の定義（プリセットのカード表の1行分）。
 * 同じ内容のカードを copies 枚作る。
 */
export interface DeckCardSpec {
  deck: DeckKind;
  stationId: StationId;
  color: PassengerColor;
  /** 枚数。 */
  copies: number;
  /** 1枚あたりの発生人数（省略時は 1）。 */
  count?: number;
}

/**
 * 全体デッキの構成（全10駅分のカード表。07 2.2章）。
 * 各社の山札は filterSpecsByCompany で自社の駅の行だけを取り出して作る。
 */
export type DeckComposition = readonly DeckCardSpec[];

// ---------------------------------------------------------------------------
// ドロー・乗客発生・回収の記録（ターン解決・ログ用）
// ---------------------------------------------------------------------------

/**
 * ドローの契機。
 * - turn:      毎ターンの定数枚ドロー（通常の山札）
 * - collected: 緑・青の乗客の回収に伴うドロー
 * - received:  黄色の乗客を乗せた列車の直通受け取りに伴うドロー
 */
export type DrawReason = "turn" | "collected" | "received";

/** 引くべき枚数の要求（乗客発生ステップでまとめて処理する）。 */
export interface DrawRequest {
  company: CompanyId;
  deck: DeckKind;
  /** 引く枚数。 */
  cards: number;
  reason: DrawReason;
}

/** カード1枚による乗客発生の結果（FR-30 の減点判定・NFR-05 のログ用）。 */
export interface PassengerSpawnResult {
  turn: TurnNumber;
  company: CompanyId;
  card: PassengerCard;
  reason: DrawReason;
  /** 駅に追加できた人数。 */
  added: number;
  /** 最大旅客待機数に達していて追加できず、溢れて消滅した人数（減点対象）。 */
  overflowed: number;
}

/**
 * 普通列車による乗客の回収（1回の停止分）。
 * 緑・青は山札ドローの契機、黄色は列車の yellowPassengers に加算する。
 */
export interface PassengerCollection {
  turn: TurnNumber;
  trainId: TrainId;
  stationId: StationId;
  /** 回収した人数（色ごと）。 */
  collected: PassengerCounts;
}

/** 黄色の乗客の受け渡し（直通境界ブロックへ進入した列車1編成分）。 */
export interface YellowHandover {
  turn: TurnNumber;
  trainId: TrainId;
  /** 受け取る側の会社（黄色の山札を引く会社）。 */
  receiver: CompanyId;
  /** 受け渡した黄色の乗客数（= 黄色の山札を引く枚数）。 */
  passengers: number;
}

// ---------------------------------------------------------------------------
// ヘルパー
// ---------------------------------------------------------------------------

/** すべての色が 0 の PassengerCounts を生成する。 */
export function createEmptyPassengerCounts(): PassengerCounts {
  return { green: 0, blue: 0, yellow: 0 };
}

/** 色に関係なく合計した乗客数。 */
export function getTotalPassengers(counts: PassengerCounts): number {
  return counts.green + counts.blue + counts.yellow;
}

/** 空の山札を生成する。 */
export function createEmptyDeck(kind: DeckKind): Deck {
  return { kind, drawPile: [], discardPile: [] };
}

/** 4種類すべてが空の山札一式を生成する。 */
export function createEmptyCompanyDecks(): CompanyDecks {
  return {
    normal: createEmptyDeck("normal"),
    green: createEmptyDeck("green"),
    blue: createEmptyDeck("blue"),
    yellow: createEmptyDeck("yellow"),
  };
}

/**
 * 全体デッキのカード表から、指定会社の駅のカードだけを取り出す。
 * 各社の山札は全体デッキを発生駅の所属会社で分けたものになる（07 2章）。
 */
export function filterSpecsByCompany(
  board: Board,
  company: CompanyId,
  specs: DeckComposition,
): DeckCardSpec[] {
  return specs.filter((s) => board.stations[s.stationId]?.company === company);
}

/** カード表の行の色が、山札種別に記載される色と一致しているか（07 2.1章）。 */
export function isValidCardSpec(spec: DeckCardSpec): boolean {
  return DECK_CARD_COLORS[spec.deck].includes(spec.color) && spec.copies >= 0;
}

/**
 * カード表から、山札種別ごとのカード（シャッフル前）を生成する。
 * シャッフル（乱数）はサーバ側のロジックで行う。カードIDは `${idPrefix}-${連番}`。
 */
export function createCardsFromSpecs(
  specs: DeckComposition,
  idPrefix: string,
): Record<DeckKind, PassengerCard[]> {
  const cards: Record<DeckKind, PassengerCard[]> = { normal: [], green: [], blue: [], yellow: [] };
  let seq = 0;
  for (const spec of specs) {
    for (let i = 0; i < spec.copies; i++) {
      cards[spec.deck].push({
        id: `${idPrefix}-${++seq}`,
        deck: spec.deck,
        stationId: spec.stationId,
        color: spec.color,
        count: spec.count ?? 1,
      });
    }
  }
  return cards;
}

/** 黄色の乗客の受け渡しから、受け取る側が黄色の山札を引く要求を作る（人数分）。0 人なら null。 */
export function createHandoverDrawRequest(handover: YellowHandover): DrawRequest | null {
  if (handover.passengers <= 0) return null;
  return {
    company: handover.receiver,
    deck: "yellow",
    cards: handover.passengers,
    reason: "received",
  };
}

/**
 * 会社単位のターン集計（その会社の駅で、このターンに全編成が回収した乗客数）から、
 * 引くべき枚数の要求を作る。緑・青はそれぞれ1人以上なら対応する山札を1枚だけ引く（人数分ではない）。
 * 黄色は直通境界ブロックでの受け渡し（createHandoverDrawRequest）で引くため、ここでは要求を作らない。
 */
export function createCollectionDrawRequests(
  company: CompanyId,
  collectedInTurn: PassengerCounts,
): DrawRequest[] {
  const requests: DrawRequest[] = [];
  for (const color of PASSENGER_COLORS) {
    const deck = COLLECTION_DRAW_DECK[color];
    if (deck && collectedInTurn[color] > 0) {
      requests.push({ company, deck, cards: 1, reason: "collected" });
    }
  }
  return requests;
}
