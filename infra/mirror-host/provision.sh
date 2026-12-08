#!/usr/bin/env bash
# Собрать зеркало на сервере с рабочей машины. Код на сервер кладётся отсюда,
# поэтому серверу не нужен доступ к GitHub-репозиториям (образы — из ghcr.io).
#
#   infra/mirror-host/provision.sh <ssh-хост> [ветка-бэка] [ветка-фронта]
#   infra/mirror-host/provision.sh april-mirror2                 # monorepo и main, как на проде
#
# Каждый шаг безопасно повторять. Обновить compose-файлы после изменений на проде —
# запустить ещё раз.
set -euo pipefail

HOST="${1:?укажи ssh-хост, например april-mirror2}"
: "${PROD_SSH:?задай PROD_SSH=root@<адрес прода>: адресов в репозитории нет, он публичный}"
BACK_REF="origin/${2:-monorepo}"
FRONT_REF="origin/${3:-main}"
HERE="$(cd "$(dirname "$0")" && pwd)"
BACK_REPO="$(git -C "$HERE" rev-parse --show-toplevel)"
FRONT_REPO="${FRONT_REPO:-$BACK_REPO/../front}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

echo "== код: бэк $BACK_REF, фронт $FRONT_REF"
git -C "$BACK_REPO" fetch -q origin "${BACK_REF#origin/}"
git -C "$FRONT_REPO" fetch -q origin "${FRONT_REF#origin/}"
mkdir -p "$TMP/kit/backup" "$TMP/back" "$TMP/front"
cp -r "$HERE/host" "$HERE/stack" "$TMP/kit/"
cp "$BACK_REPO/infra/backup/pull/backup-pull.sh" "$TMP/kit/backup/"
# compose бэка ссылается на infra/clickhouse, infra/prometheus, infra/grafana — берём infra/ целиком
git -C "$BACK_REPO" archive "$BACK_REF" infra | tar -x -C "$TMP/back"
git -C "$FRONT_REPO" archive "$FRONT_REF" docker-compose.prod.yml | tar -x -C "$TMP/front"
# Windows-checkout может дать CRLF — на сервере только LF
find "$TMP" -type f \( -name '*.sh' -o -name '*.yml' -o -name '*.yaml' \) -exec sed -i 's/\r$//' {} +

echo "== копирую на $HOST"
ssh -o BatchMode=yes "$HOST" 'install -d -m 700 /opt/april-mirror /opt/april-mirror/back /opt/april-mirror/front'
tar -C "$TMP" -czf - kit back front | ssh -o BatchMode=yes "$HOST" \
    'rm -rf /opt/april-mirror/kit /opt/april-mirror/back/infra && tar -xzf - -C /opt/april-mirror'

echo "== хост"
ssh -o BatchMode=yes "$HOST" 'bash /opt/april-mirror/kit/host/bootstrap.sh'
echo "== зеркало"
ssh -o BatchMode=yes "$HOST" "PROD_SSH='$PROD_SSH' bash /opt/april-mirror/kit/host/install.sh"
