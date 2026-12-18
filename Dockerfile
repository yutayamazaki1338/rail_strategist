# RAIL STRATEGIST のサーバー（静的配信 + Colyseus）を動かすイメージ。
# 使い方は README.md の「Docker で起動する」を参照。

# ---- ビルド段: 依存を入れて、型チェックと本番ビルド（dist/）を行う ----
FROM node:26-bookworm-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json vite.config.ts index.html ./
COPY public ./public
COPY src ./src
# ストーリーの台本・盤面・画像・音源（src から相対パスで取り込む）
COPY docs/assets/story/stage-01 ./docs/assets/story/stage-01
RUN npm run build

# ---- 実行段: ビルド結果とサーバーのソース、ゲーム設定だけを置いて起動する ----
FROM node:26-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=2567

# サーバーは tsx（devDependencies）で TypeScript を直接実行するため、
# ビルド段の node_modules を開発用パッケージごと引き継ぐ
COPY --from=build --chown=node:node /app/package.json /app/tsconfig.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/src/server ./src/server
COPY --from=build --chown=node:node /app/src/shared ./src/shared
# サーバーが起動時に読むゲーム設定（難易度プリセット）。src/server から見て ../../config に置く
COPY --chown=node:node config ./config

USER node
EXPOSE 2567

# npm start と同じ処理。npm を挟まず起動し、docker stop のシグナルを tsx に直接届ける
CMD ["./node_modules/.bin/tsx", "src/server/index.ts"]
