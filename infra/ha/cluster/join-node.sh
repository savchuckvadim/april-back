#!/usr/bin/env bash
# Ввод подготовленного узла в кластер MySQL InnoDB Cluster «april» — вместо ручных команд mysqlsh
# из README («Узел: первый запуск»). Контейнеры скрипт не поднимает: сначала
# `docker compose -p cluster up -d mysql ...`, потом он.
#
#   cd /opt/april/cluster
#   ./join-node.sh --first --weight 80           # самый первый узел: создать кластер (после загрузки дампа)
#   ./join-node.sh --via 10.10.0.1               # ввести этот узел через живой узел кластера
#   ./join-node.sh --via 10.10.0.1 --weight 0    # то же, с весом в выборах главного (голосующему — 0)
#   ./join-node.sh --status                      # только показать состояние кластера
#   флаги: --yes (не спрашивать подтверждение создания), --timeout <минуты> (ожидание ONLINE, по умолчанию 15)
#
# Повторный запуск безопасен на любом шаге: готовое пропускается.
set -euo pipefail
cd "$(dirname "$0")"

MODE="" VIA="" WEIGHT="" YES=0 TIMEOUT_MIN=15
while [ $# -gt 0 ]; do
    case "$1" in
        --first) MODE=first ;;
        --status) MODE=status ;;
        --via) MODE=via; VIA="${2:?после --via нужен адрес живого узла}"; shift ;;
        --weight) WEIGHT="${2:?после --weight нужно число}"; shift ;;
        --timeout) TIMEOUT_MIN="${2:?после --timeout нужны минуты}"; shift ;;
        --yes) YES=1 ;;
        *) echo "Неизвестный параметр: $1 (см. шапку скрипта)"; exit 2 ;;
    esac
    shift
done
[ -n "$MODE" ] || { echo "Нужен один из режимов: --first, --via <адрес>, --status"; exit 2; }
case "$WEIGHT" in ''|*[!0-9]*) [ -z "$WEIGHT" ] || { echo "--weight должен быть числом"; exit 2; } ;; esac

[ "$(id -u)" = 0 ] || { echo "Запускать от root"; exit 1; }
[ -f .env ] || { echo "Нет .env: cp .env.example .env && chmod 600 .env, заполнить"; exit 1; }
set -a; . ./.env; set +a
: "${WG_IP:?задай в .env}" "${NODE_ID:?задай в .env}" "${MYSQL_ROOT_PASSWORD:?задай в .env}" "${CLUSTER_ADMIN_PASSWORD:?задай в .env}"

# Пароли в командную строку не попадают (её видно в ps): mysqlsh берёт их из переменных окружения
# контейнера. `docker run -e ИМЯ` без значения передаёт переменную из окружения скрипта — значения
# в аргументах нет.
# mysqlsh — в отдельном контейнере, а не через docker exec в mysql: при clone контейнер mysql
# перезапускается и убил бы mysqlsh до последнего шага — записи узла в метаданные кластера. Узел тогда
# ONLINE в группе, но Router о нём не знает и при аварии туда не переключится (так было 24.12.2026).
# --no-defaults: в /etc/my.cnf образа есть раздел [client], с ним mysqlsh сам входит под root без пароля и падает.
# Скрипт JS печатает служебные строки STATE=... и CLUSTER=..., остальное идёт в вывод как есть.
CID="$(docker compose -p cluster ps -q mysql 2>/dev/null || true)"
mysqlsh_js() {
    [ -n "$CID" ] || { echo "Контейнер mysql проекта cluster не запущен: docker compose -p cluster up -d mysql" >&2; return 1; }
    docker run --rm -i --network host -e MYSQL_ROOT_PASSWORD -e CLUSTER_ADMIN_PASSWORD -e LC_ALL=C.UTF-8 \
        --entrypoint mysqlsh "$(docker inspect -f '{{.Config.Image}}' "$CID")" --no-defaults --js --quiet-start=2 -e "$1"
}
# подключение к узлу кластера от clusteradmin (адрес — узел, через который работаем)
admin_conn() { echo "shell.connect({scheme:'mysql', user:'clusteradmin', password:os.getenv('CLUSTER_ADMIN_PASSWORD'), host:'$1', port:3306});"; }
# состояние узла $2 в кластере, видимое через узел $1: STATE=ONLINE|RECOVERING|MISSING|...|NONE;
# UNMANAGED — в группе есть, а в метаданных кластера нет (status() показывает и такие узлы)
member_state() {
    mysqlsh_js "$(admin_conn "$1")
        var c = dba.getCluster('april'), m = c.status().defaultReplicaSet.topology['$2:3306'];
        var known = c.describe().defaultReplicaSet.topology.some(function (i) { return i.address == '$2:3306'; });
        print('STATE=' + (!m ? 'NONE' : !known && m.status == 'ONLINE' ? 'UNMANAGED' : m.status) + '\n');" | sed -n 's/^STATE=//p'
}
unmanaged_exit() {
    echo "Узел $WG_IP в группе, но не записан в метаданных кластера: Router о нём не знает. Исправить через $VIA:"
    echo "  dba.getCluster('april').rescan({addInstances: 'auto'})   — и проверить group_replication_group_seeds на всех узлах"
    exit 1
}
# короткая картина кластера: кто главный, кто в каком состоянии
show_status() {
    echo "--- Состояние кластера (через $1) ---"
    mysqlsh_js "$(admin_conn "$1")
        var r = dba.getCluster('april').status().defaultReplicaSet, t = r.topology;
        print('Кластер: ' + r.status + ' — ' + r.statusText);
        for (var k in t) print('  ' + k + '  ' + t[k].mode + '  ' + t[k].status);"
}

# --- 1. Проверки ---------------------------------------------------------------------------------
if [ "$MODE" = status ]; then show_status "$WG_IP"; exit 0; fi

if [ -z "$CID" ] || [ "$(docker inspect -f '{{.State.Health.Status}}' "$CID" 2>/dev/null)" != healthy ]; then
    echo "Контейнер mysql проекта cluster не запущен или не здоров. Запусти его и дождись healthy:"
    echo "  docker compose -p cluster up -d mysql   (на полном узле — вместе с redis sentinel)"
    exit 1
fi
ip -4 addr show | grep -q "inet ${WG_IP}/" || { echo "Адреса WireGuard $WG_IP нет на этом сервере — проверь wg0"; exit 1; }
tcp_ok() { timeout 3 bash -c "</dev/tcp/$1/3306" 2>/dev/null; }
tcp_ok "$WG_IP" || { echo "MySQL не слушает $WG_IP:3306 — проверь bind-address и .env"; exit 1; }
[ "$MODE" != via ] || tcp_ok "$VIA" || { echo "Узел $VIA недоступен по 3306 — проверь WireGuard и что узел жив"; exit 1; }

VOTER=0; [ "${COMPOSE_FILE:-}" = compose.voter.yml ] && VOTER=1

# --- 2. Подготовка узла (создаёт clusteradmin); повторно ничего не ломает -------------------------
mysqlsh_js "
    try { shell.connect({scheme:'mysql', user:'clusteradmin', password:os.getenv('CLUSTER_ADMIN_PASSWORD'), host:'127.0.0.1', port:3306});
          print('Узел уже подготовлен (clusteradmin есть)'); }
    catch (e) {
        print('Подготовка узла: dba.configureInstance');
        dba.configureInstance({scheme:'mysql', user:'root', password:os.getenv('MYSQL_ROOT_PASSWORD'), host:'127.0.0.1', port:3306},
            {clusterAdmin:'clusteradmin', clusterAdminPassword:os.getenv('CLUSTER_ADMIN_PASSWORD'), restart:false});
    }"

# --- 3/4. Создание кластера или ввод узла ---------------------------------------------------------
if [ "$MODE" = first ]; then
    VIA="$WG_IP"
    exists=$(mysqlsh_js "$(admin_conn "$WG_IP")
        try { dba.getCluster('april'); print('CLUSTER=yes'); } catch (e) { print('CLUSTER=no'); }" | sed -n 's/^CLUSTER=//p')
    if [ "$exists" = yes ]; then
        echo "Кластер april уже существует — заново не создаю"
    else
        echo "Создание кластера делается один раз. База на этом узле должна быть уже загружена из дампа."
        if [ "$YES" != 1 ]; then
            read -r -p "Введи слово «создать», чтобы продолжить: " ans
            [ "$ans" = создать ] || { echo "Отменено"; exit 1; }
        fi
        mysqlsh_js "$(admin_conn "$WG_IP")
            dba.createCluster('april', {consistency: 'BEFORE_ON_PRIMARY_FAILOVER',
                expelTimeout: 20, autoRejoinTries: 3, exitStateAction: 'OFFLINE_MODE'${WEIGHT:+, memberWeight: $WEIGHT}});"
        echo "Кластер april создан"
    fi
else
    state=$(member_state "$VIA" "$WG_IP")
    case "$state" in
        ONLINE) echo "Узел $WG_IP уже в кластере и ONLINE — ничего не делаю" ;;
        RECOVERING) echo "Узел $WG_IP уже копирует данные (RECOVERING) — жду" ;;
        NONE)
            opts="recoveryMethod: 'clone'"; [ -z "$WEIGHT" ] || opts="$opts, memberWeight: $WEIGHT"
            echo "Ввожу узел $WG_IP в кластер через $VIA (clone копирует всю базу, узел перезапустится)"
            # Код выхода mysqlsh — не приговор (связь с узлом рвётся на перезапуске): решает состояние узла
            if ! mysqlsh_js "$(admin_conn "$VIA")
                dba.getCluster('april').addInstance({scheme:'mysql', user:'clusteradmin', password:os.getenv('CLUSTER_ADMIN_PASSWORD'),
                    host:'$WG_IP', port:3306}, {$opts});"; then
                echo "addInstance завершился с ошибкой — проверяю, вошёл ли узел"
                sleep 20
                state=$(member_state "$VIA" "$WG_IP" 2>/dev/null || true)
                if [ -z "$state" ] || [ "$state" = NONE ]; then
                    echo "Узел в кластер не вошёл. Причина — в выводе выше и в docker compose -p cluster logs mysql"
                    exit 1
                fi
            fi ;;
        UNMANAGED) unmanaged_exit ;;
        *)
            echo "Узел $WG_IP числится в кластере, но в состоянии $state. Скрипт его не трогает."
            echo "Подождать, пока вернётся сам (autoRejoin); не вернулся — rejoinInstance из README «Регламенты»:"
            echo "  dba.getCluster().rejoinInstance('clusteradmin@$WG_IP:3306')"
            exit 1 ;;
    esac
fi

# --- 5. Ждём ONLINE этого узла ---------------------------------------------------------------------
echo "Жду состояния ONLINE (до $TIMEOUT_MIN мин)"
deadline=$(( $(date +%s) + TIMEOUT_MIN * 60 )); state=""
until [ "$state" = ONLINE ]; do
    [ "$(date +%s)" -lt "$deadline" ] || { echo "Не дождался ONLINE за $TIMEOUT_MIN мин (последнее: ${state:-нет ответа}). Смотри docker compose -p cluster logs mysql"; exit 1; }
    # во время clone узел перезапускается и связь с ним рвётся — это нормально
    state=$(member_state "$VIA" "$WG_IP" 2>/dev/null || true)
    echo "  $(date +%T) состояние узла: ${state:-нет ответа}"
    [ "$state" != UNMANAGED ] || unmanaged_exit
    [ "$state" = ONLINE ] || sleep 10
done

# --- 6. Что дальше -----------------------------------------------------------------------------------
if [ "$VOTER" = 1 ]; then
    [ "$WEIGHT" = 0 ] || echo "ВНИМАНИЕ: голосующий узел должен иметь вес 0, а здесь --weight ${WEIGHT:-не задан}. Исправить: dba.getCluster().setInstanceOption('$WG_IP:3306', 'memberWeight', 0)"
    echo "Голосующий узел: Router, бэк и фронт на нём не нужны."
elif docker compose -p cluster run --rm --no-deps -T --entrypoint test mysql-router -f /router/mysqlrouter.conf 2>/dev/null; then
    echo "Router уже настроен — пропускаю bootstrap-router.sh"
else
    bash ./bootstrap-router.sh "$VIA"
fi
show_status "$VIA"
[ "$VOTER" = 1 ] || echo "Дальше (README): бэк — node/deploy-back.sh, затем фронт, nginx и DNS; вес узла — setInstanceOption(..., 'memberWeight', N)."
