/**
 * 担当会社別の表示状態と解決結果の組み立て（docs/14 3章、FR-04 / NFR-04 / ROOM-04）。
 *
 * サーバーの確定状態（GameState）は両社の盤面・山札・乱数を持つため、そのまま送らない。
 * 閲覧する会社（viewer）ごとに、公開してよい範囲だけを明示的に組み立てる。
 * - ノード・駅・列車・拠点：自社の管轄のみ。直通境界ブロックは静的な定義だけを両社に公開し、
 *   境界上の列車は受け取る側（ブロックの company）のみに見える。列車は所有者ではなく操作権（位置）で判定する
 * - エッジ：両端が公開ノードのもの（自社から相手の境界へ進む経路は残り、相手の内部へ至る経路は除く）
 * - 山札：自社の枚数のみ。乱数の状態・ターンログ・要請の相手側は含めない
 * - ターン情報：共通の局面（ターン番号・フェーズ・Ready/提出状況）だけを含める。操作の開始時刻・締切は会社別
 *   （各社の開始通知をサーバーが受理した時刻から数える）なので、ビューには含めない。自社の操作状態と残り時間は
 *   同期情報（CoopSyncInfo の operation・remainingMs）で受け取る
 * - 解決結果：途中経過は個別の ClientGameView に変換し、イベントは自社分と受け取った列車のみ。文字列ログは送らない
 *
 * 入力は変更せず、返す値は元の状態と参照を共有しない。
 */

import { getTrainNodeId } from "../../shared/engine/resolveSampleTurn";
import type { SampleTurnResolution } from "../../shared/engine/resolveSampleTurn";
import type { ClientResolutionEvents, ClientTurnResolution } from "../../shared/messages/protocol";
import type { Board, EdgeId, NodeId, TrainId } from "../../shared/types/board";
import { isBlock } from "../../shared/types/board";
import type {
  ClientGameView,
  CompanyId,
  DeckCounts,
  GameState,
  ResolutionSummary,
  TurnNumber,
  TurnState,
} from "../../shared/types/game";
import { DECK_KINDS } from "../../shared/types/passenger";
import type { Train } from "../../shared/types/train";

// ---------------------------------------------------------------------------
// 盤面・列車
// ---------------------------------------------------------------------------

/** 閲覧会社に公開するノードのID（自社のノードと、両社の直通境界ブロック）。 */
export function getVisibleNodeIds(board: Board, viewer: CompanyId): Set<NodeId> {
  const ids = new Set<NodeId>();
  for (const node of Object.values(board.nodes)) {
    if (node.company === viewer || (isBlock(node) && node.location === "border")) ids.add(node.id);
  }
  return ids;
}

/** 閲覧会社に公開する範囲に絞った盤面（元の盤面とは別のオブジェクト）。 */
export function buildClientBoard(board: Board, viewer: CompanyId): Board {
  const visible = getVisibleNodeIds(board, viewer);
  return structuredClone({
    nodes: Object.fromEntries(Object.entries(board.nodes).filter(([id]) => visible.has(id))),
    edges: Object.fromEntries(
      Object.entries(board.edges).filter(([, e]) => visible.has(e.from) && visible.has(e.to)),
    ),
    stations: Object.fromEntries(Object.entries(board.stations).filter(([, s]) => s.company === viewer)),
  });
}

/** 列車の現在位置を操作する会社（直通境界ブロックでは受け取る側）。盤面外・不明な位置は null。 */
function getPositionCompany(board: Board, train: Train): CompanyId | null {
  const nodeId = getTrainNodeId(train);
  return (nodeId ? board.nodes[nodeId]?.company : undefined) ?? null;
}

/** 閲覧会社に公開しない拠点を指す貨物列車の発生元・目的地の表示値（相手会社の拠点IDは配信しない）。 */
export const HIDDEN_NODE_ID = "";

/**
 * 閲覧会社に公開する列車。公開エッジにない移動先の選択は null にする。
 * 相手会社の拠点を指す情報は配信しない：王宮列車の目的地（システムが決める）は含めず、
 * 貨物列車の発生元・目的地が閲覧会社に公開されていない拠点なら HIDDEN_NODE_ID にする。
 */
function buildClientTrains(state: GameState, clientBoard: Board, viewer: CompanyId): Record<TrainId, Train> {
  const trains: Record<TrainId, Train> = {};
  for (const train of Object.values(state.trains)) {
    if (getPositionCompany(state.board, train) !== viewer) continue;
    const selected: EdgeId | null = train.control.selectedEdgeId;
    const copy: Train = structuredClone({
      ...train,
      control: { ...train.control, selectedEdgeId: selected && selected in clientBoard.edges ? selected : null },
    });
    if (copy.kind === "royal") delete copy.destinationId;
    if (copy.kind === "freight") {
      if (!(copy.originId in clientBoard.nodes)) copy.originId = HIDDEN_NODE_ID;
      if (!(copy.destinationId in clientBoard.nodes)) copy.destinationId = HIDDEN_NODE_ID;
    }
    trains[train.id] = copy;
  }
  return trains;
}

function buildDeckCounts(state: GameState, viewer: CompanyId): DeckCounts {
  const counts = {} as DeckCounts;
  for (const kind of DECK_KINDS) {
    const deck = state.decks[viewer][kind];
    counts[kind] = { drawPile: deck.drawPile.length, discardPile: deck.discardPile.length };
  }
  return counts;
}

/**
 * 閲覧会社に共有するターン情報。操作フェーズの開始時刻・締切は会社別の値で、相手のものを推測できてしまうため、
 * 締切は常に null、操作フェーズの開始時刻は 0 にする（残り時間は同期情報の remainingMs を使う）。
 * それ以外のフェーズの開始時刻は両社に共通なのでそのまま残す。
 */
function buildTurnState(turnState: TurnState): TurnState {
  const { timer } = turnState;
  return {
    ...turnState,
    timer: { ...timer, startedAt: timer.phase === "operation" ? 0 : timer.startedAt, endsAt: null },
  };
}

/**
 * 閲覧会社向けの表示状態を組み立てる。
 * lastResolution は、その会社に公開できる直近の解決結果（なければ null）。
 */
export function buildClientGameView(
  state: GameState,
  viewer: CompanyId,
  lastResolution: ResolutionSummary | null = null,
): ClientGameView {
  const board = buildClientBoard(state.board, viewer);
  return structuredClone({
    gameId: state.gameId,
    viewer,
    status: state.status,
    mode: state.mode,
    difficulty: state.difficulty,
    participants: state.participants,
    turnState: buildTurnState(state.turnState),
    board,
    trains: buildClientTrains(state, board, viewer),
    deckCounts: buildDeckCounts(state, viewer),
    request: state.requests[viewer],
    score: state.score,
    countdowns: state.countdowns,
    // 公開するのは枚数だけで、山札の内容と順序は送らない
    normalDrawsPerTurn: state.normalDrawsPerTurn,
    lastResolution,
  });
}

// ---------------------------------------------------------------------------
// 解決結果
// ---------------------------------------------------------------------------

/** 移動後に閲覧会社の直通境界ブロックへ到達した列車（解決前にそのブロックにいなかったもの）。 */
function getTrainsReceived(prev: GameState, afterMove: GameState, viewer: CompanyId): TrainId[] {
  const received: TrainId[] = [];
  for (const train of Object.values(afterMove.trains)) {
    if (train.placement.where !== "block") continue;
    const { blockId } = train.placement;
    const block = afterMove.board.nodes[blockId];
    if (!block || !isBlock(block) || block.location !== "border" || block.company !== viewer) continue;
    const before = prev.trains[train.id]?.placement;
    if (!(before?.where === "block" && before.blockId === blockId)) received.push(train.id);
  }
  return received;
}

function buildEvents(prev: GameState, resolution: SampleTurnResolution, viewer: CompanyId): ClientResolutionEvents {
  const { log } = resolution;
  const stations = prev.board.stations;
  return structuredClone({
    penaltyEvents: log.penaltyEvents.filter((e) => e.company === viewer),
    collections: log.collections.filter((c) => stations[c.stationId]?.company === viewer),
    spawns: log.spawns
      .filter((s) => s.company === viewer)
      .map(({ turn, company, card, reason, added, overflowed }) => ({
        turn,
        company,
        stationId: card.stationId,
        color: card.color,
        count: card.count,
        reason,
        added,
        overflowed,
      })),
    handoversReceived: log.handovers.filter((h) => h.receiver === viewer),
    trainsReceived: getTrainsReceived(prev, resolution.stages.afterMove, viewer),
  });
}

/** 閲覧会社に共有する直近の解決結果（ClientGameView.lastResolution 用）。 */
export function buildResolutionSummary(
  prev: GameState,
  resolution: SampleTurnResolution,
  viewer: CompanyId,
): ResolutionSummary {
  return toSummary(resolution.log.turn, buildEvents(prev, resolution, viewer));
}

function toSummary(turn: TurnNumber, events: ClientResolutionEvents): ResolutionSummary {
  const { penaltyEvents, handoversReceived, trainsReceived } = events;
  return { turn, penaltyEvents, handoversReceived, trainsReceived };
}

/**
 * 解決結果を閲覧会社向けに変換する。生の state / stages / log / messages は含めない。
 * prev は解決前の確定状態（受け取った列車の判定に使う）。
 */
export function buildClientTurnResolution(
  prev: GameState,
  resolution: SampleTurnResolution,
  viewer: CompanyId,
): ClientTurnResolution {
  const events = buildEvents(prev, resolution, viewer);
  return {
    turn: resolution.log.turn,
    viewer,
    state: buildClientGameView(resolution.state, viewer, toSummary(resolution.log.turn, events)),
    stages: {
      afterMove: buildClientGameView(resolution.stages.afterMove, viewer),
      afterCollect: buildClientGameView(resolution.stages.afterCollect, viewer),
    },
    events,
  };
}
