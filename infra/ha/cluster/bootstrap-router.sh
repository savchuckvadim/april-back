#!/usr/bin/env bash
# Один раз на узле: подключить MySQL Router к кластеру и сохранить его настройки в томе
# router-state. Дальше compose запускает Router с этими настройками, и он работает, пока жив
# хоть один узел кластера (адреса всех узлов Router узнаёт сам и обновляет).
#
#   cd /opt/april/cluster && ./bootstrap-router.sh
#
# Повторный запуск безопасен: --force перезапишет настройки, учётная запись routeradmin
# создаётся только если её ещё нет.
set -euo pipefail
cd "$(dirname "$0")"
set -a; . ./.env; set +a
: "${CLUSTER_ADMIN_PASSWORD:?задай в .env}" "${ROUTER_ACCOUNT_PASSWORD:?задай в .env}"

# подключаться можно к любому живому узлу; по умолчанию — к своему
SEED="${1:-$WG_IP}"

# Образ работает от mysqlrouter (uid 999), а новый том Docker создаёт с владельцем root.
docker compose -p cluster run --rm --no-deps -T --user root --entrypoint chown mysql-router 999:999 /router

# Пароли — через stdin: сначала clusteradmin, затем пароль учётной записи Router.
printf '%s\n%s\n' "$CLUSTER_ADMIN_PASSWORD" "$ROUTER_ACCOUNT_PASSWORD" | \
docker compose -p cluster run --rm --no-deps -T --entrypoint mysqlrouter mysql-router \
    --bootstrap "clusteradmin@${SEED}:3306" --directory /router --force \
    --account routeradmin --account-create if-not-exists

docker compose -p cluster up -d mysql-router
echo "Router подключён к кластеру через $SEED и запущен"
