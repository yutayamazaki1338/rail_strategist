/**
 * Colyseus のゲームサーバーを、既存の http サーバーに載せる（docs/10 WEB-02）。
 * 起動（index.ts）とテストで共有する。
 *
 * 対戦ルームの枠管理（rooms/roomCapacity.ts）は、サーバーを作るたびに1つ作り、同じサーバーの対戦ルームで共有する。
 * 協力プレイ用ルームはマッチング処理がサーバー内部から作成・席予約するもので、ブラウザからの作成・入室要求は拒否する。
 * Bot 相手の協力プレイ用ルームも同じく拒否する。
 * 待機用ルーム（相手検索）は枠管理を空きの確認だけに使い、入室では枠を消費しない。
 */

import type { Server as HttpServer } from "node:http";
import { defineRoom, defineServer, ErrorCode, ServerError } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { COOP_BOT_GAME_ROOM, COOP_GAME_ROOM, GAME_ROOM, MATCHMAKING_ROOM } from "../shared/messages/protocol";
import { CoopGameRoom } from "./rooms/CoopGameRoom";
import { GameRoom } from "./rooms/GameRoom";
import { MatchmakingRoom } from "./rooms/MatchmakingRoom";
import { createRoomCapacity } from "./rooms/roomCapacity";

export function createGameServer(httpServer: HttpServer) {
  const roomCapacity = createRoomCapacity();

  /**
   * このサーバーの枠管理を持つソロルーム（Colyseus はこのクラスからルームを作る）。
   * 枠管理はフィールドとしてサーバー側だけで渡し、クライアントの入室オプションは経由しない。
   */
  class ServerGameRoom extends GameRoom {
    protected readonly roomCapacity = roomCapacity;
  }

  /**
   * このサーバーの枠管理を持つ協力プレイ用ルーム。ブラウザからの作成・入室は static onAuth で、ルームを作る前に拒否する
   * （サーバー内部の matchMaker.createRoom・reserveSeatFor は onAuth を通らない）。
   */
  class ServerCoopGameRoom extends CoopGameRoom {
    protected readonly roomCapacity = roomCapacity;

    static async onAuth(): Promise<never> {
      throw new ServerError(ErrorCode.AUTH_FAILED, "協力プレイのルームには、マッチングで割り当てられた席からのみ入室できます");
    }
  }

  /**
   * このサーバーの枠管理を持つ、Bot 相手の協力プレイ用ルーム。人間は1人で、全体枠と Bot 枠の両方に1室として数える。
   * 枠管理とブラウザからの作成・入室の拒否（static onAuth）は ServerCoopGameRoom から継承する。
   */
  class ServerCoopBotGameRoom extends ServerCoopGameRoom {
    maxClients = 1;
    protected readonly slotKind = "bot";
    protected readonly requiredHumans = 1;
  }

  /** このサーバーの枠管理を持つ待機用ルーム。 */
  class ServerMatchmakingRoom extends MatchmakingRoom {
    protected readonly roomCapacity = roomCapacity;
  }

  return defineServer({
    transport: new WebSocketTransport({ server: httpServer }),
    rooms: {
      [GAME_ROOM]: defineRoom(ServerGameRoom),
      [COOP_GAME_ROOM]: defineRoom(ServerCoopGameRoom),
      [COOP_BOT_GAME_ROOM]: defineRoom(ServerCoopBotGameRoom),
      [MATCHMAKING_ROOM]: defineRoom(ServerMatchmakingRoom),
    },
    greet: false,
  });
}
