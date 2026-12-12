#!/usr/bin/env bash
# Управление локальной лабораторией кластера (compose.yml рядом).
#
#   lab.sh up              поднять узлы, собрать InnoDB Cluster, подключить и запустить Router
#   lab.sh status          кто главный в MySQL и Redis
#   lab.sh kill N | start N        жёстко погасить / поднять узел MySQL N (1–3)
#   lab.sh cut N  | heal N         отрезать узел MySQL N от сети / вернуть
#   lab.sh test-failover   писать строки через Router, убить главный, проверить потери
#   lab.sh test-partition  писать строки, отрезать главный сетью, проверить, что он не пишет
#   lab.sh set-expel S     через сколько секунд исключать пропавший узел (expelTimeout)
#   lab.sh down            остановить и удалить всё вместе с данными
#
# Пользователи как на проде: root — служебные операции на узле, clusteradmin — управление
# кластером, routeradmin — Router, app — приложения (только чтение и запись данных).
set -euo pipefail
export MSYS_NO_PATHCONV=1          # Git Bash на Windows не должен переписывать пути в аргументах
cd "$(dirname "$0")"

P=ha-lab
NET=${P}_lab
ROUTER=172.30.0.20
ROOT_PW=labroot
ADMIN=clusteradmin ADMIN_PW=labadmin
ROUTER_ACC=routeradmin ROUTER_PW=labrouter
APP=app APP_PW=labapp
dc() { docker compose -p "$P" -f compose.yml "$@"; }
c() { echo "${P}-mysql$1-1"; }
ip() { echo "172.30.0.1$1"; }
log() { echo "$(date +%T) $*"; }

# MySQL Shell внутри узла N от clusteradmin; JS-код вторым аргументом
sh_js() { docker exec -e LC_ALL=C.UTF-8 "$(c "$1")" mysqlsh --js --quiet-start=2 --uri "$ADMIN:$ADMIN_PW@$(ip "$1"):3306" -e "$2"; }
# SQL на узле N от root, локально внутри контейнера: работает и у отрезанного от сети узла
sql() { docker exec "$(c "$1")" mysql -N -s -uroot -p"$ROOT_PW" -h127.0.0.1 -e "$2" 2>/dev/null; }

wait_healthy() {
    local name=$1 t=0
    until [ "$(docker inspect -f '{{.State.Health.Status}}' "$name" 2>/dev/null)" = healthy ]; do
        sleep 2; t=$((t + 2)); [ $t -lt 180 ] || { log "не дождался $name"; exit 1; }
    done
}

# Узел MySQL, который сейчас главный (номер 1–3). Верим только узлу, который видит большинство
# (не меньше двух ONLINE): отрезанный узел может по-прежнему считать главным себя.
primary() {
    local n out
    for n in 1 2 3; do
        out=$(sql "$n" "SELECT MEMBER_HOST FROM performance_schema.replication_group_members WHERE MEMBER_ROLE='PRIMARY' AND MEMBER_STATE='ONLINE' AND (SELECT COUNT(*) FROM performance_schema.replication_group_members WHERE MEMBER_STATE='ONLINE') >= 2" || true)
        [ -n "$out" ] && { echo "${out: -1}"; return; }
    done
    echo ""
}

cmd_up() {
    log "узлы MySQL, Redis, Sentinel"
    dc up -d --build mysql1 mysql2 mysql3 redis1 redis2 redis3 sentinel1 sentinel2 sentinel3
    for n in 1 2 3; do wait_healthy "$(c "$n")"; done
    if [ -z "$(primary)" ] && [ "$(sql 1 "SELECT COUNT(*) FROM mysql_innodb_cluster_metadata.clusters" || echo 0)" -gt 0 ]; then
        # кластер уже был, но все узлы останавливались разом: сам он не соберётся,
        # нужно перезапустить его с узла, у которого самые свежие данные (Shell выберет сам)
        log "кластер есть, но без главного (все узлы останавливались) — rebootClusterFromCompleteOutage"
        sh_js 1 "dba.rebootClusterFromCompleteOutage('april')"
        local t=0
        until [ "$(sql 1 "SELECT COUNT(*) FROM performance_schema.replication_group_members WHERE MEMBER_STATE='ONLINE'")" = 3 ]; do
            sleep 2; t=$((t + 2)); [ $t -lt 180 ] || { log "узлы не вернулись в кластер"; break; }
        done
    elif [ -z "$(primary)" ]; then
        for n in 1 2 3; do
            log "подготовка узла $n"
            docker exec -e LC_ALL=C.UTF-8 "$(c "$n")" mysqlsh --js --quiet-start=2 --uri "root:$ROOT_PW@127.0.0.1:3306" -e \
                "dba.configureInstance('root:$ROOT_PW@127.0.0.1:3306', {clusterAdmin: '$ADMIN', clusterAdminPassword: '$ADMIN_PW', restart: false})"
        done
        log "сборка кластера на узле 1, узлы 2 и 3 — копией данных (clone)"
        # clone перезапускает узел; контейнер поднимает Docker (restart: unless-stopped)
        sh_js 1 "var c = dba.createCluster('april', {consistency: 'BEFORE_ON_PRIMARY_FAILOVER', expelTimeout: 0, autoRejoinTries: 3, exitStateAction: 'OFFLINE_MODE'});
                 c.addInstance('$ADMIN:$ADMIN_PW@$(ip 2):3306', {recoveryMethod: 'clone'});
                 c.addInstance('$ADMIN:$ADMIN_PW@$(ip 3):3306', {recoveryMethod: 'clone'});"
        for n in 2 3; do wait_healthy "$(c "$n")"; done
    fi
    log "тестовая база и пользователь приложений"
    sql "$(primary)" "CREATE DATABASE IF NOT EXISTS lab;
        CREATE TABLE IF NOT EXISTS lab.t (id INT PRIMARY KEY, at DATETIME(3), node VARCHAR(20));
        CREATE USER IF NOT EXISTS '$APP'@'%' IDENTIFIED BY '$APP_PW';
        GRANT SELECT, INSERT, UPDATE, DELETE ON lab.* TO '$APP'@'%';"

    # Router подключается к кластеру ОДИН раз, настройки — в томе router-state.
    # Дальше он стартует с этих настроек и не зависит от того, жив ли конкретный узел.
    if ! dc --profile router run --rm --no-deps -T --entrypoint sh router -c 'test -f /router/mysqlrouter.conf'; then
        log "подключение Router к кластеру (bootstrap)"
        # образ работает от mysqlrouter (uid 999), а новый том Docker создаёт с владельцем root
        dc --profile router run --rm --no-deps -T --user root --entrypoint chown router 999:999 /router
        printf '%s\n%s\n' "$ADMIN_PW" "$ROUTER_PW" | dc --profile router run --rm --no-deps -T --entrypoint mysqlrouter router \
            --bootstrap "$ADMIN@$(ip 1):3306" --directory /router --force \
            --account "$ROUTER_ACC" --account-create if-not-exists
    fi
    log "Router"
    dc --profile router up -d router
    local t=0
    until docker run --rm --network "$NET" mysql:8.4 mysql -u"$APP" -p"$APP_PW" -h"$ROUTER" -P6446 -e 'SELECT 1' >/dev/null 2>&1; do
        sleep 2; t=$((t + 2)); [ $t -lt 120 ] || { log "Router не ответил"; exit 1; }
    done
    cmd_status
}

cmd_status() {
    local n
    for n in 1 2 3; do
        if [ "$(docker inspect -f '{{.State.Running}}' "$(c "$n")" 2>/dev/null)" = true ]; then
            sql "$n" "SELECT CONCAT(MEMBER_HOST,' ',MEMBER_ROLE,' ',MEMBER_STATE) FROM performance_schema.replication_group_members ORDER BY MEMBER_HOST" \
                | sed "s/^/узел $n видит: /" || echo "узел $n: не отвечает"
        else
            echo "узел $n: остановлен"
        fi
    done
    echo "Redis главный: $(docker exec ${P}-sentinel1-1 redis-cli -p 26379 sentinel get-master-addr-by-name april 2>/dev/null | head -1 || echo '?')"
}

# «Жёстко» — без корректной остановки (SIGKILL сразу). docker stop, а не docker kill: так Docker
# считает остановку ручной и не поднимает узел сам по restart: unless-stopped.
cmd_kill()  { log "жёстко гашу узел $1"; docker stop -t 0 "$(c "$1")" >/dev/null; }
cmd_start() { log "поднимаю узел $1"; docker start "$(c "$1")" >/dev/null; }
cmd_cut()   { log "отрезаю узел $1 от сети"; docker network disconnect "$NET" "$(c "$1")"; }
cmd_heal()  { log "возвращаю сеть узлу $1"; docker network connect --ip "$(ip "$1")" "$NET" "$(c "$1")"; }

# Пишет строки через Router от пользователя app, по строке в 0,1 с;
# печатает «ok N» или «fail N» с отметкой времени
start_writer() {
    docker rm -f ${P}-writer >/dev/null 2>&1 || true
    sql "$(primary)" "DELETE FROM lab.t"
    docker run -d --name ${P}-writer --network "$NET" mysql:8.4 sh -c "
        i=0; while [ \$i -lt $1 ]; do i=\$((i+1))
          if mysql -u$APP -p$APP_PW -h$ROUTER -P6446 --connect-timeout=2 -e \"INSERT INTO lab.t VALUES(\$i, NOW(3), @@report_host)\" 2>/dev/null
          then echo \"ok \$i \$(date +%s.%N)\"; else echo \"fail \$i \$(date +%s.%N)\"; fi
          sleep 0.1
        done; echo done" >/dev/null
}
wait_writer() { until docker logs ${P}-writer 2>/dev/null | grep -q '^done'; do sleep 1; done; }

# Итог: сколько подтверждено, пауза записи, совпадают ли данные на всех узлах
report() {
    local logs ok fail gap n cnt missing ids
    logs=$(docker logs ${P}-writer)
    ok=$(grep -c '^ok' <<< "$logs" || true)
    fail=$(grep -c '^fail' <<< "$logs" || true)
    gap=$(awk '/^ok/{if(f){printf "%.1f", $3-last; exit} last=$3} /^fail/{f=1}' <<< "$logs")
    ids=$(awk '/^ok/{printf "%s%s", s, $2; s=","}' <<< "$logs")
    echo "-----"
    echo "подтверждено записей: $ok, отказов: $fail, пауза записи: ${gap:-0} с"
    for n in 1 2 3; do
        cnt=$(sql "$n" "SELECT COUNT(*) FROM lab.t" || echo "?")
        missing=$(sql "$n" "SELECT $ok - COUNT(*) FROM lab.t WHERE id IN (${ids:-0})" || echo "?")
        echo "узел $n: строк $cnt, потеряно подтверждённых: $missing"
    done
    echo "записи по узлам, принявшим их: $(sql "$(primary)" "SELECT GROUP_CONCAT(CONCAT(node,'=',k)) FROM (SELECT node, COUNT(*) k FROM lab.t GROUP BY node) x")"
    docker rm -f ${P}-writer >/dev/null
}

wait_online() {
    local n=$1 t=0
    until [ "$(sql "$(primary)" "SELECT MEMBER_STATE FROM performance_schema.replication_group_members WHERE MEMBER_HOST='$(ip "$n")'")" = ONLINE ]; do
        sleep 2; t=$((t + 2)); [ $t -lt 180 ] || { log "узел $n не вернулся в группу"; return 1; }
    done
    log "узел $n снова ONLINE"
}

cmd_test_failover() {
    local p
    p=$(primary); [ -n "$p" ] || { log "нет главного"; exit 1; }
    log "главный — узел $p. Пишу 300 строк через Router"
    start_writer 300; sleep 5
    cmd_kill "$p"; sleep 10
    log "новый главный — узел $(primary)"
    wait_writer
    cmd_start "$p"; wait_online "$p"
    report
}

cmd_test_partition() {
    local p
    p=$(primary); [ -n "$p" ] || { log "нет главного"; exit 1; }
    log "главный — узел $p. Пишу 300 строк через Router"
    start_writer 300; sleep 5
    cmd_cut "$p"; sleep 15
    log "отрезанный узел $p о себе: $(sql "$p" "SELECT CONCAT(MEMBER_STATE,', super_read_only=',@@super_read_only) FROM performance_schema.replication_group_members WHERE MEMBER_HOST='$(ip "$p")'")"
    log "новый главный — узел $(primary)"
    wait_writer
    cmd_heal "$p"; wait_online "$p" || true
    report
}

cmd_set_expel() {
    local p; p=$(primary); [ -n "$p" ] || { log "нет главного"; exit 1; }
    sh_js "$p" "dba.getCluster().setOption('expelTimeout', $1)"
    log "expelTimeout = $(sql "$p" "SELECT @@group_replication_member_expel_timeout")"
}

cmd_down() { dc --profile router down -v; docker rm -f ${P}-writer >/dev/null 2>&1 || true; }

case "${1:-}" in
    up|status|down) "cmd_$1" ;;
    kill|start|cut|heal) "cmd_$1" "${2:?номер узла 1–3}" ;;
    test-failover) cmd_test_failover ;;
    test-partition) cmd_test_partition ;;
    set-expel) cmd_set_expel "${2:?секунды}" ;;
    *) sed -n '2,14p' "$0"; exit 1 ;;
esac
