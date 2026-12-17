# AWS EC2 への本番反映

GitHub の `main` を Ubuntu EC2 の `/home/ubuntu/rail_strategist` に取得し、Docker Compose の `app` を更新する。公開リクエストは Caddy の HTTP `:80` で受け、同じ EC2 の `127.0.0.1:2567` に転送する。操作は対象インスタンスの EC2 Instance Connect ターミナルで行う。

## 更新前の確認

GitHub で反映対象の PR が `main` にマージされていることを確認し、対象コミットを控える。コンテナの入れ替えでプレイ中の接続とルーム状態が失われるため、利用のない時間帯に実施する。

```bash
cd /home/ubuntu/rail_strategist
git status --short --branch
sudo docker compose ps
sudo docker compose port app 2567
```

現在のブランチが `main` で、追跡対象ファイルにローカル変更がなく、ポートが `127.0.0.1:2567` であることを確認する。初回セットアップで作った `compose.ec2.yaml` が残っていることがある。現行の起動に使うのはリポジトリの `compose.yaml` と、EC2上の `.env` にある `HOST_PORT=127.0.0.1:2567`。`.env` はEC2上で管理する。

## 本番を更新する

現在稼働しているコンテナのイメージを、切り戻し用にタグ付けする。更新コマンドは上から1行ずつ実行し、エラーが出たらその時点で止める。

```bash
current_container=$(sudo docker compose ps -q app)
current_image=$(sudo docker inspect --format '{{.Image}}' "$current_container")
sudo docker image tag "$current_image" rail-strategist:rollback
git pull --ff-only origin main
git log -1 --oneline
```

表示されたコミットが反映対象であることを確認してから、イメージをビルドして `app` を入れ替える。同じ本番構成で更新する場合、Caddy の設定変更や再起動は不要。

```bash
sudo docker compose up -d --build app
sudo docker compose ps
sudo docker compose port app 2567
curl -fsSI --max-time 10 http://127.0.0.1:2567/
curl -fsSI --max-time 10 http://127.0.0.1/
```

`app` の稼働状態、`127.0.0.1:2567` の待ち受け、両方の HTTP 200 を確認する。後者の `Server: Caddy` はリバースプロキシを経由したことを示す。次に手元のブラウザで EC2 の現在の公開アドレスを開き、タイトル画面が表示されることを確認する。協力プレイの変更を含む場合は、2セッションでマッチングと入室を確認し、更新対象の挙動まで試す。

## 起動に失敗した場合

```bash
sudo docker compose logs --tail=100 app
sudo systemctl status caddy --no-pager
```

ビルドで止まった場合は稼働中のコンテナを `sudo docker compose ps` で確認する。新しいコンテナに切り替わった後に問題が出た場合は、直前に保存したイメージを使って戻す。

```bash
sudo docker image tag rail-strategist:rollback rail-strategist:latest && sudo docker compose up -d --no-build --pull never app
sudo docker compose ps
curl -fsSI --max-time 10 http://127.0.0.1/
```

この操作で戻るのは稼働中のイメージ。EC2 上の Git の `HEAD` は更新後のコミットを指すため、切り戻しを実施した場合はデプロイ記録にその旨を残す。

公式資料は [AWS EC2 Instance Connect](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-instance-connect-methods.html) と [Docker Compose up](https://docs.docker.com/reference/cli/docker/compose/up/) を参照。
