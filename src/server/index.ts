/**
 * サーバ起動エントリポイント（docs/03_file_structure.md）。
 *
 * 現段階では、ビルド済みの React アプリ（dist/）を配信するだけ（docs/10 WEB-01、docs/11 完了条件1）。
 * - 静的ファイルは dist/ からそのまま返す。
 * - 拡張子のない GET には index.html を返し、画面の切り替えは React に任せる。
 * - 存在しないアセット（拡張子あり）は 404 のままにし、HTML で隠さない。
 *
 * Colyseus のルーム（WEB-02 以降）は、後から同じ http サーバーに載せる。
 */

import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";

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
app.use(express.static(distDir));

// 拡張子のないパスは React アプリの入口を返す
app.get("/{*splat}", (req, res, next) => {
  if (/\.[^/]+$/.test(req.path)) return next();
  res.sendFile(indexHtml);
});

const server = app.listen(port, () => {
  console.log(`RAIL STRATEGIST サーバー起動: http://localhost:${port}`);
});
// TODO(WEB-02): この server に Colyseus の Server（WebSocketTransport({ server })）を載せる
