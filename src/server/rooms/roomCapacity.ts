/**
 * 対戦ルームの枠管理（docs/13_matchmaking_requirements.md 4章、docs/03 工程1）。
 *
 * - 対戦ルームは同時に最大10室。そのうち Bot を相手とするルームは最大5室。
 * - 対戦ルーム1室につき1枠を確保する（人同士のマッチは2人で1枠）。待機用ルームは枠を確保しない。
 * - 枠は入室前に確保し、確保した時点から上限に数える。Bot 用の枠は、全体枠と Bot 枠の両方に1室として数える。
 * - 空きの判定と確保は tryReserve の中で同期的に一度に行う（途中で await しない）。
 *   そのため、最後の1枠への申込みが重なっても、先に処理した1件だけが確保でき、上限を超えない。
 * - 作成失敗・取消・ルームの破棄時は、確保した枠の release() を呼ぶ。二重に呼んでも最初の1回だけ計上を戻す。
 *
 * インスタンスは呼び出し側（同じサーバーの各ルーム）で1つ作って共有する。
 */

/** 対戦ルームの同時最大数（全体）。 */
export const MAX_GAME_ROOMS = 10;
/** Bot を相手とする対戦ルームの同時最大数（全体枠の内数）。 */
export const MAX_BOT_GAME_ROOMS = 5;

/** 枠の種類。"standard" は全体枠だけ、"bot" は全体枠と Bot 枠の両方に1室として数える。 */
export type RoomSlotKind = "standard" | "bot";

/** 上限値。テストでは小さな値に差し替えられる。 */
export interface RoomCapacityLimits {
  maxRooms: number;
  maxBotRooms: number;
}

/** 確保した枠。release() は何度呼んでも、最初の1回だけ計上を戻す。 */
export interface RoomSlot {
  readonly kind: RoomSlotKind;
  release(): void;
}

/** 枠を確保できなかった理由。全体が満室か、Bot 枠だけが満杯か。 */
export type RoomReservationFailure = "roomsFull" | "botRoomsFull";

export type RoomReservation = { ok: true; slot: RoomSlot } | { ok: false; reason: RoomReservationFailure };

/** 使用中の枠数（確保済みで入室前の枠を含む）。 */
export interface RoomCapacityUsage {
  rooms: number;
  botRooms: number;
}

export interface RoomCapacity {
  /** 空きの判定と確保を一度に行う。空きがなければ何も計上せずに失敗を返す。 */
  tryReserve(kind: RoomSlotKind): RoomReservation;
  usage(): RoomCapacityUsage;
}

function assertLimit(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 0) throw new RangeError(`${name} は 0 以上の整数にしてください（${value}）`);
}

/** 枠管理を作る。上限を省略すると全体10室・Bot 用5室。 */
export function createRoomCapacity(limits: Partial<RoomCapacityLimits> = {}): RoomCapacity {
  const resolved: RoomCapacityLimits = {
    maxRooms: limits.maxRooms ?? MAX_GAME_ROOMS,
    maxBotRooms: limits.maxBotRooms ?? MAX_BOT_GAME_ROOMS,
  };
  assertLimit("maxRooms", resolved.maxRooms);
  assertLimit("maxBotRooms", resolved.maxBotRooms);
  if (resolved.maxBotRooms > resolved.maxRooms) {
    throw new RangeError(`maxBotRooms（${resolved.maxBotRooms}）は maxRooms（${resolved.maxRooms}）以下にしてください`);
  }

  let rooms = 0;
  let botRooms = 0;

  const tryReserve = (kind: RoomSlotKind): RoomReservation => {
    if (rooms >= resolved.maxRooms) return { ok: false, reason: "roomsFull" };
    if (kind === "bot" && botRooms >= resolved.maxBotRooms) return { ok: false, reason: "botRoomsFull" };

    rooms++;
    if (kind === "bot") botRooms++;

    let released = false;
    const slot: RoomSlot = {
      kind,
      release() {
        if (released) return;
        released = true;
        rooms--;
        if (kind === "bot") botRooms--;
      },
    };
    return { ok: true, slot };
  };

  return { tryReserve, usage: () => ({ rooms, botRooms }) };
}
