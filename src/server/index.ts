/**
 * サーバ起動エントリポイント（docs/03_file_structure.md）。
 *
 * - ビルド済みの React アプリ（dist/）を配信する（docs/10 WEB-01）。
 * - 同じ http サーバーに Colyseus を載せ、対戦ルームへの入室を受け付ける（WEB-02、docs/12）。
 *
 * Colyseus のマッチメイク等の経路は Colyseus が先に処理し、それ以外が Express に回る。
 */

import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { createGameServer } from "./gameServer";

/** 待ち受けポート。未指定なら Colyseus の既定値に合わせる。 */
const DEFAULT_PORT = 2567;

const distDir = fileURLToPath(new URL("../../dist", import.meta.url));
const indexHtml = join(distDir, "index.html");

if (!existsSync(indexHtml)) {
  console.error(`${indexHtml} が見つかりません。先に \`npm run build\` を実行してください。`);
  process.exit(1);
}

// 不正な値は listen が ERR_SOCKET_BAD_PORT で弾く
const port = Number(process.env.PORT ?? DEFAULT_PORT);

const app = express();
// Vite のハッシュ付きファイルは内容が変わると名前も変わるので、長期キャッシュさせる
app.use("/assets", express.static(join(distDir, "assets"), { maxAge: "1y", immutable: true }));
// "/" を扱う層があるので、Colyseus は自前の "/" 応答を足さない
app.use(express.static(distDir));

const gameServer = createGameServer(createServer(app));
await gameServer.listen(port);
console.log(`RAIL STRATEGIST サーバー起動: http://localhost:${port}`);
