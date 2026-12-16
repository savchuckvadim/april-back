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
# disconnect_on_metadata_unavailable=yes — Router рвёт открытые соединения порта записи, когда теряет
# сведения о кластере (узел отрезан от соседей), а не держит их. Замер 15.12.2026, приложение на
# отрезанном узле:
#   без опции — запросы висят (10 с в очереди за соединением, часть дольше 30 с), работа
#               возвращается через 14–22 с после возврата сети, зависшие записи выполняются уже после него
#   с опцией  — отказ сразу, работа возвращается через 1–3 с после возврата сети
# april в адресе — имя кластера из dba.createCluster.
#
# Пароли — через stdin: сначала clusteradmin, затем пароль учётной записи Router.
printf '%s\n%s\n' "$CLUSTER_ADMIN_PASSWORD" "$ROUTER_ACCOUNT_PASSWORD" | \
docker compose -p cluster run --rm --no-deps -T --entrypoint mysqlrouter mysql-router \
    --bootstrap "clusteradmin@${SEED}:3306" --directory /router --force \
    --account routeradmin --account-create if-not-exists \
    --connect-timeout 1 --read-timeout 5 --conf-use-gr-notifications 0 \
    --conf-set-option "routing:bootstrap_rw.destinations=metadata-cache://april/?role=PRIMARY&disconnect_on_metadata_unavailable=yes"

docker compose -p cluster up -d mysql-router
echo "Router подключён к кластеру через $SEED и запущен"
