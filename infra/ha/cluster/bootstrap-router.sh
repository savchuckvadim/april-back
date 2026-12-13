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

# Таймауты Router — короткие (замер в лаборатории 13.12.2026, падение главного под нагрузкой):
#   по умолчанию (connect 5 с, read 30 с)            — запись стояла 29 с
#   connect 1 с, read 5 с + уведомления группы       — 22 с
#   connect 1 с, read 5 с, без уведомлений           — 9 с, почти столько же, сколько идут выборы
# Мёртвый сервер не отвечает отказом — подключения к нему висят до таймаута, и Router, обновляя
# сведения о кластере, снова и снова ждёт его, держа порт записи закрытым. Уведомлениям группы
# (порт 33060) короткий connect_timeout не помогает: подписка на мёртвый узел ждёт ~10 с.
#
# Пароли — через stdin: сначала clusteradmin, затем пароль учётной записи Router.
printf '%s\n%s\n' "$CLUSTER_ADMIN_PASSWORD" "$ROUTER_ACCOUNT_PASSWORD" | \
docker compose -p cluster run --rm --no-deps -T --entrypoint mysqlrouter mysql-router \
    --bootstrap "clusteradmin@${SEED}:3306" --directory /router --force \
    --account routeradmin --account-create if-not-exists \
    --connect-timeout 1 --read-timeout 5 --conf-use-gr-notifications 0

docker compose -p cluster up -d mysql-router
echo "Router подключён к кластеру через $SEED и запущен"
