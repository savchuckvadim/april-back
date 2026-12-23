#!/usr/bin/env bash
# Управление локальной лабораторией кластера (compose.yml рядом).
#
#   lab.sh up              поднять узлы, собрать InnoDB Cluster, подключить и запустить Router
#   lab.sh up-voter        то же на чистую, но узел 3 — голосующий: вес 0 в выборах главного, Redis на нём нет
#   lab.sh status          кто главный в MySQL и Redis
#   lab.sh kill N | start N        жёстко погасить (SIGKILL, как авария) / поднять узел MySQL N (1–3)
#   lab.sh stop N                  планово остановить узел (корректно выходит из группы)
#   lab.sh cut N  | heal N         отрезать узел MySQL N от сети / вернуть
#   lab.sh test-failover   писать строки через Router, убить главный, проверить потери
#   lab.sh test-partition  писать строки, отрезать главный сетью, проверить, что он не пишет
#   lab.sh set-expel S     через сколько секунд исключать пропавший узел (expelTimeout)
#   lab.sh test-two-down   погасить два узла с главным: запись встаёт; восстановить вручную
#   lab.sh test-redis-failover  писать в Redis через Sentinel, убить главный Redis
#   lab.sh obs-up          тестовое приложение + мониторинг (Grafana http://127.0.0.1:13000)
#   lab.sh load [RPS] [время]      нагрузка k6 на приложение, метрики — в Grafana
#   lab.sh test-failover-load [RPS] падение главного MySQL под нагрузкой k6
#   lab.sh stress [макс RPS]       нагрузка ступенями до предела (k6 сам остановится на пороге)
#   lab.sh test-router-down [RPS]  падение Router под нагрузкой k6
#   lab.sh test-replace-node       узел сгорел с диском: убрать, поставить новый, clone под записью
#   lab.sh test-big-tx             огромная транзакция против лимита Group Replication, затем пачками
#   lab.sh test-redis-load [RPS]   падение главного Redis под нагрузкой k6
#   lab.sh test-pitr               бэкап: копия + архив binlog, откат на момент перед ошибочным DELETE
#   lab.sh test-voter              голосующий узел не становится главным; что делать, если стал
#   lab.sh test-voter-delay [мс]   голосующий узел «в другом городе»: насколько медленнее запись
#   lab.sh test-voter-alert        тревога «главным стал голосующий узел» (нужен obs-up)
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
# итог тестов под нагрузкой словами: report_begin / ev / report_end
. lib/report.sh
# голосующий узел (узел 3 без Redis и приложений): up-voter, test-voter, test-voter-delay
. lib/voter.sh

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

# Узел MySQL, который сейчас главный (номер 1–3). Не верим узлу, у которого в картине мира есть
# UNREACHABLE: отрезанный или оставшийся без большинства узел может по-прежнему считать главным себя.
# (Кластер из одного узла после forceQuorumUsingPartitionOf — законный главный: соседей в его группе нет.)
primary() {
    local n out
    for n in 1 2 3; do
        out=$(sql "$n" "SELECT MEMBER_HOST FROM performance_schema.replication_group_members WHERE MEMBER_ROLE='PRIMARY' AND MEMBER_STATE='ONLINE' AND (SELECT COUNT(*) FROM performance_schema.replication_group_members WHERE MEMBER_STATE='UNREACHABLE') = 0" || true)
        [ -n "$out" ] && { echo "${out: -1}"; return; }
    done
    echo ""
}

# cmd_up voter — узел 3 голосующий: Redis на нём нет, в кластер добавляется с весом 0
cmd_up() {
    local mode=${1:-} redis="redis1 redis2 redis3" opt3="recoveryMethod: 'clone'"
    if [ "$mode" = voter ]; then
        voter_need_clean
        redis="redis1 redis2"; opt3="$opt3, memberWeight: 0"
    fi
    log "узлы MySQL, Redis, Sentinel"
    # shellcheck disable=SC2086
    dc up -d --build mysql1 mysql2 mysql3 $redis sentinel1 sentinel2 sentinel3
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
                 c.addInstance('$ADMIN:$ADMIN_PW@$(ip 3):3306', {$opt3});"
        for n in 2 3; do wait_healthy "$(c "$n")"; done
    fi
    log "тестовая база и пользователь приложений"
    sql "$(primary)" "CREATE DATABASE IF NOT EXISTS lab;
        CREATE TABLE IF NOT EXISTS lab.t (id INT PRIMARY KEY, at DATETIME(3), node VARCHAR(20));
        CREATE USER IF NOT EXISTS '$APP'@'%' IDENTIFIED BY '$APP_PW';
        GRANT SELECT, INSERT, UPDATE, DELETE ON lab.* TO '$APP'@'%';
        CREATE TABLE IF NOT EXISTS lab.orders (id BIGINT AUTO_INCREMENT PRIMARY KEY, payload VARCHAR(200),
            node VARCHAR(20), created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3));
        GRANT SELECT ON performance_schema.replication_group_members TO '$APP'@'%';
        CREATE USER IF NOT EXISTS 'exporter'@'%' IDENTIFIED BY 'labexporter' WITH MAX_USER_CONNECTIONS 3;
        GRANT PROCESS, REPLICATION CLIENT, SELECT ON *.* TO 'exporter'@'%';
        CREATE USER IF NOT EXISTS 'backup'@'%' IDENTIFIED BY 'labbackup';
        GRANT SELECT, SHOW VIEW, TRIGGER, EVENT, PROCESS, RELOAD, LOCK TABLES, REPLICATION CLIENT, REPLICATION SLAVE, BACKUP_ADMIN ON *.* TO 'backup'@'%';"

    # Router подключается к кластеру ОДИН раз, настройки — в томе router-state.
    # Дальше он стартует с этих настроек и не зависит от того, жив ли конкретный узел.
    # Проверяем том напрямую: временный контейнер compose получил бы тот же постоянный адрес,
    # что у работающего Router, и упал бы с «адрес занят».
    # Том создаём заранее с метками compose — иначе compose предупреждает, что том «не его»
    docker volume inspect "${P}_router-state" >/dev/null 2>&1 || docker volume create \
        --label com.docker.compose.project="$P" --label com.docker.compose.volume=router-state \
        "${P}_router-state" >/dev/null
    if ! docker run --rm --entrypoint sh -v "${P}_router-state:/router" container-registry.oracle.com/mysql/community-router:8.4 \
            -c 'test -f /router/mysqlrouter.conf'; then
        log "подключение Router к кластеру (bootstrap)"
        # образ работает от mysqlrouter (uid 999), а новый том Docker создаёт с владельцем root
        dc --profile router run --rm --no-deps -T --user root --entrypoint chown router 999:999 /router
        printf '%s\n%s\n' "$ADMIN_PW" "$ROUTER_PW" | dc --profile router run --rm --no-deps -T --entrypoint mysqlrouter router \
            --bootstrap "$ADMIN@$(ip 1):3306" --directory /router --force \
            --account "$ROUTER_ACC" --account-create if-not-exists \
            --connect-timeout 1 --read-timeout 5 --conf-use-gr-notifications 0 \
            --conf-set-option "routing:bootstrap_rw.destinations=metadata-cache://april/?role=PRIMARY&disconnect_on_metadata_unavailable=yes"   # см. cluster/bootstrap-router.sh
    fi
    log "Router"
    dc --profile router up -d router
    local t=0
    until docker run --rm --network "$NET" mysql:8.4 mysql -u"$APP" -p"$APP_PW" -h"$ROUTER" -P6446 -e 'SELECT 1' >/dev/null 2>&1; do
        sleep 2; t=$((t + 2)); [ $t -lt 120 ] || { log "Router не ответил"; exit 1; }
    done
    [ "$mode" != voter ] || need_voter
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

# «Жёстко» = как падение сервера: SIGKILL, узел не успевает выйти из группы.
# Важно: docker stop даже с -t 0 успевает передать SIGTERM, и MySQL КОРРЕКТНО выходит из группы
# (проверено 12.12: «left the group» в ту же миллисекунду) — это плановая остановка, а не авария.
# Перед kill снимаем restart-политику, иначе Docker сразу поднимет узел; start её возвращает.
cmd_kill()  { log "жёстко гашу узел $1 (SIGKILL)"; docker update --restart=no "$(c "$1")" >/dev/null; docker kill "$(c "$1")" >/dev/null; }
cmd_stop()  { log "планово останавливаю узел $1"; docker stop "$(c "$1")" >/dev/null; }
cmd_start() { log "поднимаю узел $1"; docker start "$(c "$1")" >/dev/null; docker update --restart=unless-stopped "$(c "$1")" >/dev/null; }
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

# Узлы MySQL, кроме главного (номера через пробел)
others() { local p=$1 n; for n in 1 2 3; do [ "$n" = "$p" ] || printf '%s ' "$n"; done; }

# Два узла сразу, включая главный: у оставшегося нет большинства — запись должна встать.
# Восстановление вручную, как в регламенте: forceQuorumUsingPartitionOf на выжившем.
cmd_test_two_down() {
    local p s d
    p=$(primary); [ -n "$p" ] || { log "нет главного"; exit 1; }
    s=$(others "$p" | cut -d' ' -f1)              # выживший
    d=$(others "$p" | cut -d' ' -f2)              # второй погибший
    log "главный — узел $p. Пишу 600 строк; гашу узлы $p и $d, выживает узел $s"
    start_writer 600; sleep 5
    cmd_kill "$p"; cmd_kill "$d"; sleep 15
    log "узел $s о группе: $(sql "$s" "SELECT GROUP_CONCAT(CONCAT(MEMBER_HOST,'=',MEMBER_STATE)) FROM performance_schema.replication_group_members")"
    log "записи последних 10 с: $(docker logs --since 10s ${P}-writer 2>/dev/null | grep -c '^ok' || true) успешных — ждём 0: без большинства писать нельзя"
    log "восстанавливаю большинство вручную на узле $s (forceQuorumUsingPartitionOf)"
    sh_js "$s" "dba.getCluster().forceQuorumUsingPartitionOf('$ADMIN:$ADMIN_PW@$(ip "$s"):3306')"
    log "главный теперь — узел $(primary)"
    # Пишет ли кластер из одного узла через Router — пробуем, пока не получится
    local t=0
    until docker run --rm --network "$NET" mysql:8.4 mysql -u"$APP" -p"$APP_PW" -h"$ROUTER" -P6446 --connect-timeout=2 \
            -e "INSERT INTO lab.t VALUES(100000 + $t, NOW(3), @@report_host)" >/dev/null 2>&1; do
        sleep 1; t=$((t + 1)); [ $t -lt 120 ] || { log "запись через Router так и не пошла"; break; }
    done
    log "запись через Router пошла через ~$t с после восстановления большинства"
    wait_writer
    cmd_start "$p"; cmd_start "$d"
    local n
    for n in $p $d; do
        wait_healthy "$(c "$n")"
        if ! wait_online "$n"; then
            log "узел $n сам не вернулся — rejoinInstance"
            sh_js "$(primary)" "dba.getCluster().rejoinInstance('$ADMIN:$ADMIN_PW@$(ip "$n"):3306')"
            wait_online "$n" || true
        fi
    done
    report
}

# ---------- Redis ----------
RPW=labredis
rc() { echo "${P}-redis$1-1"; }
rip() { echo "172.30.0.3$1"; }
# Кого Sentinel сейчас считает главным Redis (номер 1–3), спрашиваем любой живой Sentinel
redis_master() {
    local s out
    for s in 1 2 3; do
        out=$(docker exec ${P}-sentinel$s-1 redis-cli -p 26379 sentinel get-master-addr-by-name april 2>/dev/null | head -1 || true)
        [ -n "$out" ] && { echo "${out: -1}"; return; }
    done
}
# Номера узлов, на которых есть Redis: с голосующим узлом (up-voter) их два
redis_nodes() { local n; for n in 1 2 3; do docker inspect "$(rc "$n")" >/dev/null 2>&1 && printf '%s ' "$n"; done; true; }
redis_role() { docker exec "$(rc "$1")" redis-cli -a "$RPW" --no-auth-warning role 2>/dev/null | head -1; }

# Пишет ключи в Redis так, как это делает клиент с Sentinel (ioredis): перед записью
# спрашивает у Sentinel адрес главного. «ok N» — главный подтвердил запись.
start_redis_writer() {
    docker rm -f ${P}-rwriter >/dev/null 2>&1 || true
    docker exec "$(rc "$(redis_master)")" redis-cli -a "$RPW" --no-auth-warning del lab:ids >/dev/null
    docker run -d --name ${P}-rwriter --network "$NET" redis:7 sh -c "
        i=0; while [ \$i -lt $1 ]; do i=\$((i+1))
          m=''; for s in 172.30.0.41 172.30.0.42 172.30.0.43; do
            m=\$(timeout 1 redis-cli -h \$s -p 26379 sentinel get-master-addr-by-name april 2>/dev/null | head -1); [ -n \"\$m\" ] && break
          done
          r=\$(timeout 2 redis-cli -h \$m -a $RPW --no-auth-warning sadd lab:ids \$i 2>&1)
          case \"\$r\" in 0|1) echo \"ok \$i \$(date +%s.%N)\";; *) echo \"fail \$i \$(date +%s.%N)\";; esac
          sleep 0.1
        done; echo done" >/dev/null
}

cmd_test_redis_failover() {
    local m logs ok fail gap lost n
    m=$(redis_master); [ -n "$m" ] || { log "Sentinel не знает главного Redis"; exit 1; }
    log "главный Redis — redis$m. Пишу 300 ключей через Sentinel"
    start_redis_writer 300; sleep 5
    log "жёстко гашу redis$m"; docker stop -t 0 "$(rc "$m")" >/dev/null
    local t=0
    until [ -n "$(redis_master)" ] && [ "$(redis_master)" != "$m" ]; do
        sleep 1; t=$((t + 1)); [ $t -lt 60 ] || { log "Sentinel не сменил главного за 60 с"; break; }
    done
    log "новый главный Redis — redis$(redis_master) (через ~${t} с)"
    until docker logs ${P}-rwriter 2>/dev/null | grep -q '^done'; do sleep 1; done
    log "поднимаю redis$m"; docker start "$(rc "$m")" >/dev/null
    # Вернувшийся старый главный сначала считает себя главным (его конфиг не знает о смене),
    # пока Sentinel не переведёт его в реплики. Клиенты туда не пишут — они спрашивают Sentinel.
    t=0
    until [ "$(redis_role "$m")" = slave ]; do
        sleep 1; t=$((t + 1)); [ $t -lt 60 ] || { log "redis$m за 60 с так и не стал репликой"; break; }
    done
    log "redis$m снова реплика через ~$t с после запуска"; sleep 2
    logs=$(docker logs ${P}-rwriter)
    ok=$(grep -c '^ok' <<< "$logs" || true); fail=$(grep -c '^fail' <<< "$logs" || true)
    gap=$(awk '/^ok/{if(f){printf "%.1f", $3-last; exit} last=$3} /^fail/{f=1}' <<< "$logs")
    local ids; ids=$(awk '/^ok/{print $2}' <<< "$logs")
    local nm; nm=$(redis_master)
    lost=$(for i in $ids; do docker exec "$(rc "$nm")" redis-cli -a "$RPW" --no-auth-warning sismember lab:ids "$i"; done | grep -c '^0' || true)
    echo "-----"
    echo "подтверждено записей: $ok, отказов: $fail, пауза записи: ${gap:-0} с"
    echo "потеряно подтверждённых (асинхронная репликация Redis): $lost"
    for n in $(redis_nodes); do echo "redis$n: $(redis_role "$n"), ключей $(docker exec "$(rc "$n")" redis-cli -a "$RPW" --no-auth-warning scard lab:ids 2>/dev/null)"; done
    docker rm -f ${P}-rwriter >/dev/null
}

# Падение Router под нагрузкой. Убиваем сам процесс mysqlrouter внутри контейнера (init: true —
# он не PID 1): так выглядит настоящее падение, и Docker поднимает контейнер по restart-политике.
# docker kill для этого не годится — его Docker считает ручной остановкой и не перезапускает.
cmd_test_router_down() {
    local rc0 rate=${1:-50}; rc0=$(docker inspect -f '{{.RestartCount}}' ${P}-router-1)
    report_begin test-router-down "Падение MySQL Router под нагрузкой"
    ev "поток k6: $rate запросов/с на 90 с (30 % записей); через 30 с роняю Router"
    ( sleep 30; ev "роняю процесс Router (SIGKILL)"
      # pgrep в образе нет — ищем процесс по /proc
      docker exec ${P}-router-1 sh -c 'for p in /proc/[0-9]*; do [ "$(cat $p/comm 2>/dev/null)" = mysqlrouter ] && kill -9 ${p#/proc/}; done' >/dev/null 2>&1
      local t=0
      until [ "$(docker inspect -f '{{.RestartCount}}' ${P}-router-1)" -gt "$rc0" ] && [ "$(docker inspect -f '{{.State.Running}}' ${P}-router-1)" = true ]; do
          sleep 1; t=$((t + 1)); [ $t -lt 60 ] || { log "Docker не перезапустил Router за 60 с"; break; }
      done
      ev "Docker перезапустил Router через ~$t с" ) &
    cmd_load "$rate" 90s || true
    wait
    report_end
}

# Замена узла: узел «сгорел» вместе с диском. Под записью: убрать его из кластера, поставить
# новый пустой и скопировать данные через clone. Регламент из README, раздел «Регламенты».
cmd_test_replace_node() {
    local p d
    p=$(primary); [ -n "$p" ] || { log "нет главного"; exit 1; }
    d=$(others "$p" | cut -d' ' -f2)
    log "главный — узел $p. Пишу 900 строк; узел $d «сгорает» вместе с данными"
    start_writer 900; sleep 5
    cmd_kill "$d"
    dc rm -sfv "mysql$d" >/dev/null 2>&1                     # контейнер и его том с данными — в мусор
    log "убираю мёртвый узел $d из кластера (removeInstance force)"
    sh_js "$p" "dba.getCluster().removeInstance('$(ip "$d"):3306', {force: true})"
    log "новый пустой узел $d"
    local t0; t0=$(date +%s)
    dc up -d "mysql$d" >/dev/null 2>&1; wait_healthy "$(c "$d")"
    docker exec -e LC_ALL=C.UTF-8 "$(c "$d")" mysqlsh --js --quiet-start=2 --uri "root:$ROOT_PW@127.0.0.1:3306" -e \
        "dba.configureInstance('root:$ROOT_PW@127.0.0.1:3306', {clusterAdmin: '$ADMIN', clusterAdminPassword: '$ADMIN_PW', restart: false})"
    log "добавляю его копией данных (clone) — под записью"
    sh_js "$p" "dba.getCluster().addInstance('$ADMIN:$ADMIN_PW@$(ip "$d"):3306', {recoveryMethod: 'clone'})"
    wait_healthy "$(c "$d")"; wait_online "$d" || true
    log "узел $d заменён за $(( $(date +%s) - t0 )) с от пустого контейнера до ONLINE"
    for n in $p $(others "$p"); do
        for f in flow_control_applier_threshold flow_control_certifier_threshold; do
            sql "$n" "SET PERSIST group_replication_$f = 1000" || true   # новому узлу — те же пороги
        done
    done
    wait_writer
    report
}

# Огромная транзакция: Group Replication не принимает транзакции больше
# group_replication_transaction_size_limit (по умолчанию 150 МБ) — такие изменения делать пачками
cmd_test_big_tx() {
    local p; p=$(primary); [ -n "$p" ] || { log "нет главного"; exit 1; }
    sql "$p" "CREATE TABLE IF NOT EXISTS lab.big (id INT PRIMARY KEY, pad CHAR(200)); TRUNCATE lab.big;"
    log "лимит размера транзакции: $(sql "$p" "SELECT ROUND(@@group_replication_transaction_size_limit/1024/1024)") МБ"
    log "одна транзакция ~1 млн строк по 200 байт (~250 МБ):"
    docker exec "$(c "$p")" mysql -uroot -p"$ROOT_PW" -h127.0.0.1 -e "SET SESSION cte_max_recursion_depth = 2000000;
        INSERT INTO lab.big WITH RECURSIVE s(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM s WHERE n < 1000000)
        SELECT n, REPEAT('x', 200) FROM s;" 2>&1 | grep -v Warning | sed 's/^/    /' || true
    log "строк после неё: $(sql "$p" "SELECT COUNT(*) FROM lab.big")"
    log "те же строки пачками по 50 000:"
    local from=1 t0; t0=$(date +%s)
    while [ $from -le 1000000 ]; do
        docker exec "$(c "$p")" mysql -uroot -p"$ROOT_PW" -h127.0.0.1 -e "SET SESSION cte_max_recursion_depth = 2000000;
            INSERT INTO lab.big WITH RECURSIVE s(n) AS (SELECT $from UNION ALL SELECT n + 1 FROM s WHERE n < $((from + 49999)))
            SELECT n, REPEAT('x', 200) FROM s;" 2>/dev/null || { log "пачка с $from не прошла"; break; }
        from=$((from + 50000))
    done
    log "строк: $(sql "$p" "SELECT COUNT(*) FROM lab.big") за $(( $(date +%s) - t0 )) с; на репликах: $(for n in $(others "$p"); do printf '%s ' "$(sql "$n" "SELECT COUNT(*) FROM lab.big")"; done)"
    sql "$p" "DROP TABLE lab.big"
}

# Откат на минуту (PITR): полная копия + непрерывный архив binlog → восстановление на отдельном
# экземпляре до момента перед «ошибочным» DELETE. Проверяем, что удалённое вернулось,
# а сделанное после ошибки — нет. Строки пишутся ПОСЛЕ копии: вернуть их может только журнал.
cmd_test_pitr() {
    local p s T t0
    p=$(primary); [ -n "$p" ] || { log "нет главного"; exit 1; }
    s=$(others "$p" | cut -d' ' -f1)
    log "непрерывный архив binlog с узла $p"
    BINLOG_SOURCE=$(ip "$p") dc --profile backup up -d --force-recreate binlog-archiver >/dev/null 2>&1
    sql "$p" "CREATE TABLE IF NOT EXISTS lab.pitr (id INT PRIMARY KEY, v VARCHAR(20)); DELETE FROM lab.pitr;"
    sleep 3
    log "полная копия базы lab с реплики (узел $s)"
    dc --profile backup run --rm -T backup "MYSQL_PWD=labbackup mysqldump -ubackup -h$(ip "$s") --single-transaction --set-gtid-purged=ON --databases lab > /backup/full.sql 2>/dev/null; ls -la /backup/full.sql | sed 's/^/    /'"
    log "после копии — 100 строк: их нет в копии, они только в журнале изменений"
    sql "$p" "INSERT INTO lab.pitr WITH RECURSIVE s(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM s WHERE n < 100) SELECT n, 'before' FROM s"
    sleep 2
    T=$(date -u '+%Y-%m-%d %H:%M:%S')
    sleep 2
    log "«ошибка» после $T UTC: DELETE FROM lab.pitr, затем ещё одна запись"
    sql "$p" "DELETE FROM lab.pitr; INSERT INTO lab.pitr VALUES (1000, 'after');"
    log "на кластере сейчас строк: $(sql "$p" "SELECT COUNT(*) FROM lab.pitr") (удалено всё, кроме записи после ошибки)"
    sleep 5   # архиватор дотягивает последние события
    dc --profile backup run --rm -T backup "ls /backup/binlog | tr '\n' ' ' | sed 's/^/    в архиве: /'; echo"
    log "отдельный экземпляр для восстановления"
    t0=$(date +%s)
    # чистый экземпляр каждый раз: --renew-anon-volumes, иначе compose сохранит его прежние данные
    dc --profile backup up -d --force-recreate --renew-anon-volumes restore >/dev/null 2>&1
    wait_healthy "${P}-restore-1"
    log "восстановление: копия + журнал до $T UTC"
    dc --profile backup run --rm -T backup "export MYSQL_PWD=labrestore; mysql -uroot -h172.30.0.50 < /backup/full.sql && mysqlbinlog --database=lab --stop-datetime='$T' /backup/binlog/binlog.* | mysql -uroot -h172.30.0.50"
    local rows after
    rows=$(dc --profile backup run --rm -T backup "MYSQL_PWD=labrestore mysql -uroot -h172.30.0.50 -N -s -e 'SELECT COUNT(*) FROM lab.pitr WHERE v = \"before\"'" 2>/dev/null)
    after=$(dc --profile backup run --rm -T backup "MYSQL_PWD=labrestore mysql -uroot -h172.30.0.50 -N -s -e 'SELECT COUNT(*) FROM lab.pitr WHERE id = 1000'" 2>/dev/null)
    echo "-----"
    echo "восстановлено строк «до ошибки»: $rows из 100; запись после ошибки в восстановленной базе: $after (ждём 0)"
    echo "восстановление заняло $(( $(date +%s) - t0 )) с (с подъёмом экземпляра)"
    dc --profile backup stop restore binlog-archiver >/dev/null 2>&1
}

# Падение главного Redis под нагрузкой k6: приложение на каждой записи увеличивает счётчик в Redis
cmd_test_redis_load() {
    local m rate=${1:-50} t0; m=$(redis_master); [ -n "$m" ] || { log "Sentinel не знает главного Redis"; exit 1; }
    report_begin test-redis-load "Падение главного Redis под нагрузкой"
    ev "поток k6: $rate запросов/с на 2 минуты (30 % записей); главный Redis — redis$m"
    t0=$(date +%s)
    ( sleep 30; ev "гашу главный Redis — redis$m (SIGKILL)"; docker kill "$(rc "$m")" >/dev/null
      ev_new_redis_master "$m"
      sleep_until $(( t0 + 60 )); ev "поднимаю redis$m"; docker start "$(rc "$m")" >/dev/null
      local t=0
      until [ "$(redis_role "$m")" = slave ]; do sleep 1; t=$((t + 1)); [ $t -lt 60 ] || break; done
      # первые секунды вернувшийся считает себя главным — клиенты к нему не ходят, они спрашивают Sentinel
      if [ "$(redis_role "$m")" = slave ]; then ev "redis$m снова реплика (через ~$t с после запуска)"
      else ev "redis$m за минуту так и не стал репликой"; fi ) &
    cmd_load "$rate" 2m || true
    wait
    report_end
}

# ---------- мониторинг и нагрузка ----------
cmd_obs_up() {
    log "тестовое приложение, сборщики метрик, Prometheus, Grafana"
    # Лаборатория с голосующим узлом (up-voter): Redis на узле 3 нет. Обычный up завёл бы и его,
    # и сборщик его метрик — поэтому оба сервиса выключаем явно, до запуска
    local nodes skip="" t=0; nodes=" $(redis_nodes)"
    case "$nodes" in *" 3 "*|" ") ;; *) skip="--scale redis3=0 --scale redis-exporter3=0" ;; esac
    # shellcheck disable=SC2086
    dc --profile obs up -d --build $skip
    until curl -s -m 2 http://127.0.0.1:13001/healthz >/dev/null; do
        sleep 2; t=$((t + 2)); [ $t -lt 120 ] || { log "приложение не ответило"; exit 1; }
    done
    log "Grafana: http://127.0.0.1:13000  Prometheus: http://127.0.0.1:19090  приложение: http://127.0.0.1:13001"
    log "готовность приложения: $(curl -s -m 5 http://127.0.0.1:13001/health/ready)"
}

# Нагрузка k6 на тестовое приложение: lab.sh load [запросов/с] [длительность]
cmd_load() {
    dc --profile load run --rm k6 run -o experimental-prometheus-rw --console-output=/out/journal.log \
        -e JOURNAL=1 -e RATE="${1:-50}" -e DURATION="${2:-2m}" /scripts/load.js
}

# Ровный поток с итогом словами: lab.sh load [запросов/с] [длительность]
cmd_load_report() {
    report_begin load "Ровный поток ${1:-50} запросов/с, ${2:-2m}"
    ev "поток k6: ${1:-50} запросов/с, ${2:-2m} (30 % записей), ничего не ломаю"
    cmd_load "$@" || true
    report_end
}

# Нагрузка до предела: lab.sh stress [верхняя ступень, запросов/с]
cmd_stress() {
    dc --profile load run --rm k6 run -o experimental-prometheus-rw -e MAX_RATE="${1:-1600}" /scripts/stress.js || true
}

# Падение главного MySQL под нагрузкой k6: что почувствуют пользователи
cmd_test_failover_load() {
    local p rate=${1:-50} t0; p=$(primary); [ -n "$p" ] || { log "нет главного"; exit 1; }
    report_begin test-failover-load "Падение главного MySQL под нагрузкой"
    ev "поток k6: $rate запросов/с на 3 минуты (30 % записей); главный — узел $p"
    t0=$(date +%s)
    ( sleep 60; ev "гашу главный — узел $p (SIGKILL, как авария сервера)"; cmd_kill "$p" >/dev/null
      ev_new_primary "$p"
      sleep_until $(( t0 + 120 )); ev "поднимаю узел $p"; cmd_start "$p" >/dev/null ) &
    cmd_load "$rate" 3m || true
    wait
    if wait_online "$p" >/dev/null; then ev "узел $p снова в группе — реплика, данные догнал"
    else ev "узел $p не вернулся в группу за 3 минуты"; fi
    report_end
}

cmd_set_expel() {
    local p; p=$(primary); [ -n "$p" ] || { log "нет главного"; exit 1; }
    sh_js "$p" "dba.getCluster().setOption('expelTimeout', $1)"
    log "expelTimeout = $(sql "$p" "SELECT @@group_replication_member_expel_timeout")"
}

cmd_down() { dc --profile router --profile obs --profile load --profile backup down -v; docker rm -f ${P}-writer ${P}-rwriter >/dev/null 2>&1 || true; }

case "${1:-}" in
    up|status|down) "cmd_$1" ;;
    up-voter) cmd_up voter ;;
    kill|stop|start|cut|heal) "cmd_$1" "${2:?номер узла 1–3}" ;;
    test-failover) cmd_test_failover ;;
    test-partition) cmd_test_partition ;;
    set-expel) cmd_set_expel "${2:?секунды}" ;;
    test-two-down) cmd_test_two_down ;;
    test-redis-failover) cmd_test_redis_failover ;;
    obs-up) cmd_obs_up ;;
    load) cmd_load_report "${2:-50}" "${3:-2m}" ;;
    test-failover-load) cmd_test_failover_load "${2:-50}" ;;
    stress) cmd_stress "${2:-1600}" ;;
    test-router-down) cmd_test_router_down "${2:-50}" ;;
    test-replace-node) cmd_test_replace_node ;;
    test-big-tx) cmd_test_big_tx ;;
    test-redis-load) cmd_test_redis_load "${2:-50}" ;;
    test-pitr) cmd_test_pitr ;;
    test-voter) cmd_test_voter ;;
    test-voter-delay) cmd_test_voter_delay "${2:-10}" ;;
    test-voter-alert) cmd_test_voter_alert ;;
    *)  # после cd выше относительный "$0" уже не найти — читаем скрипт по имени из его папки
        if [ -n "${1:-}" ]; then echo "незнакомая команда: $1" >&2; fi
        sed -n '/^set -euo/q; 2,$ s/^# \{0,1\}//p' "$(basename "$0")" >&2
        exit 1 ;;
esac
