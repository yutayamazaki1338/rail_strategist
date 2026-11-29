/**
 * Colyseus のゲームサーバーを、既存の http サーバーに載せる（docs/10 WEB-02）。
 * 起動（index.ts）とテストで共有する。
 */

import type { Server as HttpServer } from "node:http";
import { defineRoom, defineServer } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { GAME_ROOM } from "../shared/messages/protocol";
import { GameRoom } from "./rooms/GameRoom";

export function createGameServer(httpServer: HttpServer) {
  return defineServer({
    transport: new WebSocketTransport({ server: httpServer }),
    rooms: { [GAME_ROOM]: defineRoom(GameRoom) },
    greet: false,
  });
}
