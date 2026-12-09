/**
 * Colyseus のゲームサーバーを、既存の http サーバーに載せる（docs/10 WEB-02）。
 * 起動（index.ts）とテストで共有する。
 *
 * 対戦ルームの枠管理（rooms/roomCapacity.ts）は、サーバーを作るたびに1つ作り、同じサーバーの対戦ルームで共有する。
 */

import type { Server as HttpServer } from "node:http";
import { defineRoom, defineServer } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { GAME_ROOM } from "../shared/messages/protocol";
import { GameRoom } from "./rooms/GameRoom";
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

  return defineServer({
    transport: new WebSocketTransport({ server: httpServer }),
    rooms: { [GAME_ROOM]: defineRoom(ServerGameRoom) },
    greet: false,
  });
}
