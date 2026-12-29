# shellcheck shell=bash
# База и Redis узла. Пароли — только через окружение docker (-e ИМЯ без значения), в списке процессов их нет.

DB_PASSWORD=""
open_db() {
    [ -z "$DB_PASSWORD" ] || return 0
    DB_PASSWORD=$(env_of "$CLUSTER_ENV" MYSQL_ROOT_PASSWORD)
    [ -n "$DB_PASSWORD" ] || refuse 'Пароль базы узла' 'не найден в настройках кластера'
}
# mysql внутри контейнера базы этого узла; SQL и дамп — из stdin
db_shell() { MYSQL_PWD="$DB_PASSWORD" docker exec -i -e MYSQL_PWD "$MYSQL_CONTAINER" mysql -uroot -N -B "$@"; }
# db_query <SQL> [адрес другого узла]
db_query() { db_shell ${2:+-h "$2"} <<<"$1"; }

# Одной строкой: состояние этого узла, всего узлов, в строю, главных, адрес главного, очередь здесь
CLUSTER_SQL="SELECT IFNULL((SELECT member_state FROM performance_schema.replication_group_members WHERE member_id = @@server_uuid), '-'),
 (SELECT COUNT(*) FROM performance_schema.replication_group_members),
 (SELECT COUNT(*) FROM performance_schema.replication_group_members WHERE member_state = 'ONLINE'),
 (SELECT COUNT(*) FROM performance_schema.replication_group_members WHERE member_role = 'PRIMARY'),
 IFNULL((SELECT MAX(member_host) FROM performance_schema.replication_group_members WHERE member_role = 'PRIMARY'), '-'),
 (SELECT IFNULL(SUM(count_transactions_in_queue + count_transactions_remote_in_applier_queue), 0)
    FROM performance_schema.replication_group_member_stats WHERE member_id = @@server_uuid);"

check_db() {
    local answer self total online primaries primary queue health
    open_db
    if ! answer=$(db_query "$CLUSTER_SQL"); then
        bad 'База узла отвечает' 'не отвечает'
        return 0
    fi
    IFS=$'\t' read -r self total online primaries primary queue <<<"$answer"
    val primary "$primary"
    if [ "$self" = ONLINE ] && [ "$total" = 3 ] && [ "$online" = 3 ] && [ "$primaries" = 1 ]; then
        ok 'База: три узла в строю, главный один' "главный — $(node_words "$primary")"
    else
        bad 'База: три узла в строю, главный один' "в строю $online из 3, главных $primaries, этот узел: $([ "$self" = ONLINE ] && echo в строю || echo не в строю)"
    fi
    if [ "$queue" -le 100 ]; then
        ok 'База: узел не отстаёт'
    else
        bad 'База: узел не отстаёт' "ждут применения изменений: $queue"
    fi
    health=$(docker inspect -f '{{.State.Health.Status}}' cluster-mysql-router-1 2>/dev/null || true)
    if [ "$health" = healthy ]; then ok 'Приложениям открыт вход в базу'; else bad 'Приложениям открыт вход в базу' 'посредник между приложениями и базой не готов'; fi
}

# Открыты ли у приложений соединения с базой (спрашивать главный узел)
check_db_quiet() { # <адрес главного>
    local n
    open_db
    n=$(db_query "SELECT COUNT(*) FROM performance_schema.processlist WHERE user = '$APP_DB_USER'" "$1") || refuse 'Главная база отвечает' 'не отвечает'
    if [ "$n" = 0 ]; then ok 'В базу никто не пишет' 'соединений приложений нет'; else bad 'В базу никто не пишет' "у приложений открыто соединений: $n"; fi
}

# Строк в каждой таблице, точно. Первый запрос составляет COUNT(*) для каждой таблицы, второй выполняет
# (так же считает infra/backup/pull/backup-verify.sh).
COUNT_SQL="SELECT CONCAT('SELECT ''', table_name, ''', COUNT(*) FROM \`', table_schema, '\`.\`', table_name, '\`;')
 FROM information_schema.tables WHERE table_type = 'BASE TABLE' AND table_schema = '$SCHEMA';"
count_tables() { "$1" <<<"$COUNT_SQL" | "$1" | LC_ALL=C sort; } # <команда mysql>

act_count_rows() {
    open_db
    count_tables db_shell | while IFS=$'\t' read -r table rows; do row "$table" "$rows"; done
}

act_db_position() {
    open_db
    val position "$(db_query "SELECT REPLACE(@@global.gtid_executed, '\n', '')")"
}

act_db_wait() { # <позиция главного> <секунд>
    local left
    open_db
    left=$(db_query "SELECT WAIT_FOR_EXECUTED_GTID_SET('$1', $2)")
    if [ "$left" = 0 ]; then ok 'База: узел применил всё, что записал главный'; else bad 'База: узел применил всё, что записал главный' "не успел за $2 с"; fi
}

# Группе нужен ключ у каждой таблицы, приложениям — право на базу (оно живёт отдельно от самой базы)
act_check_loaded() {
    local without grants
    open_db
    without=$(db_query "SELECT COUNT(*) FROM information_schema.tables t LEFT JOIN information_schema.table_constraints c
        ON c.table_schema = t.table_schema AND c.table_name = t.table_name AND c.constraint_type = 'PRIMARY KEY'
        WHERE t.table_schema = '$SCHEMA' AND t.table_type = 'BASE TABLE' AND c.constraint_name IS NULL")
    grants=$(db_query "SELECT COUNT(*) FROM mysql.db WHERE user = '$APP_DB_USER' AND db = '$SCHEMA'")
    if [ "$without" = 0 ]; then ok 'У каждой таблицы есть ключ'; else bad 'У каждой таблицы есть ключ' "без ключа таблиц: $without — кластер не примет в них записи"; fi
    if [ "$grants" = 1 ]; then ok 'У приложений есть право на базу'; else bad 'У приложений есть право на базу' 'права нет — приложения не смогут ни читать, ни писать'; fi
}

# ---------- Redis ----------
# Redis этого узла; с «-h адрес» — другого. redis_talk берёт команды из stdin, все — одним соединением
redis_talk() { REDISCLI_AUTH=$(env_of "$CLUSTER_ENV" REDIS_PASSWORD) docker exec -i -e REDISCLI_AUTH cluster-redis-1 redis-cli "$@"; }
redis_shell() { redis_talk "$@" </dev/null; }
redis_main_address() { docker exec cluster-sentinel-1 redis-cli -p 26379 sentinel get-master-addr-by-name april </dev/null 2>/dev/null | tr -d '\r' | head -n 1 || true; }

check_redis() {
    local master info
    master=$(redis_main_address)
    info=$(redis_shell info replication 2>/dev/null | tr -d '\r' || true)
    val redis_master "${master:--}"
    case "$info" in
        *role:master*) ok 'Redis узла в строю' 'он главный' ;;
        *master_link_status:up*) ok 'Redis узла в строю' "главный — $(node_words "$master")" ;;
        *) bad 'Redis узла в строю' 'нет ответа или связи с главным' ;;
    esac
}

# Задачи, оставшиеся в очередях узлов от проверок: рабочий режим выполнил бы их в настоящих порталах
PENDING_LUA="local n, c = 0, '0'
repeat
  local r = redis.call('SCAN', c, 'MATCH', 'bull:*', 'COUNT', 1000)
  c = r[1]
  for _, k in ipairs(r[2]) do
    local t = string.match(k, '[^:]+\$')
    if t == 'wait' or t == 'paused' or t == 'active' then n = n + redis.call('LLEN', k)
    elseif t == 'delayed' then n = n + redis.call('ZCARD', k) end
  end
until c == '0'
return n"
check_leftover_jobs() {
    local n
    n=$(redis_shell EVAL "$PENDING_LUA" 0 | tr -dc '0-9' || true)
    if [ "$n" = 0 ]; then
        ok 'В очередях узлов нет старых задач'
    else
        bad 'В очередях узлов нет старых задач' "${n:+осталось задач: $n; }после включения узлы выполнили бы их в порталах клиентов"
    fi
}

# Кто взял строгие очереди и запуски по расписанию. У ключа одно значение — хозяин по построению один;
# проверяем, что ключи есть и хозяева — наши узлы. Ключ расписания живёт 50 с, поэтому ждём и смотрим.
act_owners() { # <сколько строгих очередей> <секунд ждать>
    local deadline strict="" crons="" keys n
    deadline=$(($(now_epoch) + $2))
    while :; do
        keys=$(redis_shell --scan --pattern 'strict-queue-owner:*' | tr -d '\r' || true)
        n=0; strict=""
        if [ -n "$keys" ]; then
            # shellcheck disable=SC2086 # список ключей: в именах нет пробелов
            strict=$(redis_shell mget $keys | tr -d '\r' | sed -n 's/^\([0-9]\{1,\}\):.*/\1/p' || true)
            n=$(grep -c . <<<"$strict" || true)
        fi
        if [ -z "$crons" ]; then
            keys=$(redis_shell --scan --pattern 'cron:once:*' | tr -d '\r' | head -n 50 || true)
            # shellcheck disable=SC2086
            [ -z "$keys" ] || crons=$(redis_shell mget $keys | tr -d '\r' | grep -E '^[0-9]+$' || true)
        fi
        if [ "$n" -ge "$1" ] && [ -n "$crons" ]; then break; fi
        [ "$(now_epoch)" -lt "$deadline" ] || break
        sleep 5
    done
    if [ "$n" -ge "$1" ]; then
        ok 'Строгие очереди: у каждой один хозяин' "$(owners_words <<<"$strict")"
    else
        bad 'Строгие очереди: у каждой один хозяин' "хозяин есть у $n из $1 — остальные разбирали бы все узлы сразу или никто"
    fi
    if [ -n "$crons" ]; then
        ok 'Расписание: каждый запуск выполняет один узел' "$(owners_words <<<"$crons")"
    else
        bad 'Расписание: каждый запуск выполняет один узел' "за $2 с не увидели ни одного запуска"
    fi
}
owners_words() { sort | uniq -c | awk '{ printf "%sузел %s — %s", (NR > 1 ? ", " : ""), $2, $1 }'; }
