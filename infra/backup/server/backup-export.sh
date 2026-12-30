#!/usr/bin/env bash
# Выгрузка копии прода в поток stdout — ЕДИНСТВЕННОЕ, что умеет ключ бэкапа.
#
# Ставится на прод как принудительная команда SSH-ключа (authorized_keys):
#   command="/opt/april-backup/backup-export.sh",no-port-forwarding,no-X11-forwarding,no-agent-forwarding,no-pty ssh-ed25519 AAAA... april-backup-<где>
# Забирающая сторона (локальная машина, зеркало) просит одну из частей:
#   ssh -i <ключ> root@<прод> db       -> дамп MySQL (gzip)
#   ssh -i <ключ> root@<прод> files    -> tar.gz бэка: keys/, storage/
#   ssh -i <ключ> root@<прод> config   -> tar.gz: всё, чего нет в git (см. export_config)
#   ssh -i <ключ> root@<прод> ping     -> «ok», проверка доступа
#   ssh -i <ключ> root@<прод> redis    -> всё содержимое Redis (снимок RDB, gzip); нужно переезду, infra/ha/migrate
#   ssh -i <ключ> root@<прод> redis-ping -> «ok <ключей> <занято байт>», если Redis отвечает
#   ssh -i <ключ> root@<прод> logs     -> журнал приложений из ClickHouse (формат Native, gzip); нужно переезду
#   ssh -i <ключ> root@<прод> logs-ping -> «ok <строк> <первый день> <последний день>», если ClickHouse отвечает
# Ничего не пишет на диск сервера: всё идёт потоком. Секреты не печатает.
#
# Настройки — /etc/april-backup/backup.env (600, root):
#   PROD_DIR=/var/www/html/back-mono.april-app
#   FRONT_DIR=/var/www/html/next/monorepo
#   MYSQL_CLIENT_IMAGE=mysql:8.0     # клиент mysqldump из образа, на хост ставить не нужно
#   DUMP_DATABASES=                  # пусто — база из DATABASE_URL; иначе список через пробел
#   CONFIG_PATHS=                    # свой список для config: абсолютные пути и маски через пробел;
#                                    # чего нет — пропускается. Пусто — список из export_config
#   REDIS_CONTAINER=mono-redis       # контейнер Redis для частей redis и redis-ping
#   REDIS_PASSWORD=                  # только если Redis закрыт паролем
#   LOGS_CONTAINER=mono-clickhouse   # контейнер ClickHouse для частей logs и logs-ping
#   LOGS_TABLE=logs.app_logs         # таблица журнала (её создаёт infra/clickhouse/init/01-logs.sql)
# На узле кластера (образец — infra/ha/backup/backup.env.example):
#   DB_SOURCE=cluster                # дамп из MySQL этого узла; DATABASE_URL не читается вовсе —
#                                    # в .env узла там старая база. Тогда DUMP_DATABASES обязателен
#   CLUSTER_MYSQL_CONTAINER=cluster-mysql-1
#   CLUSTER_ENV_FILE=/opt/april/cluster/.env   # отсюда берётся MYSQL_ROOT_PASSWORD
set -euo pipefail

ENV_FILE="${BACKUP_ENV:-/etc/april-backup/backup.env}"
# shellcheck disable=SC1090
[ -f "$ENV_FILE" ] && { set -a; source "$ENV_FILE"; set +a; }

PROD_DIR="${PROD_DIR:-/var/www/html/back-mono.april-app}"
FRONT_DIR="${FRONT_DIR:-/var/www/html/next/monorepo}"
MYSQL_CLIENT_IMAGE="${MYSQL_CLIENT_IMAGE:-mysql:8.0}"
DB_SOURCE="${DB_SOURCE:-url}"
REDIS_CONTAINER="${REDIS_CONTAINER:-mono-redis}"
REDIS_PASSWORD="${REDIS_PASSWORD:-}"
LOGS_CONTAINER="${LOGS_CONTAINER:-mono-clickhouse}"
LOGS_TABLE="${LOGS_TABLE:-logs.app_logs}"
CLUSTER_MYSQL_CONTAINER="${CLUSTER_MYSQL_CONTAINER:-cluster-mysql-1}"
CLUSTER_ENV_FILE="${CLUSTER_ENV_FILE:-/opt/april/cluster/.env}"
# --single-transaction: без блокировок таблиц InnoDB
DUMP_OPTIONS=(--single-transaction --quick --routines --triggers --events --hex-blob
    --set-gtid-purged=OFF --no-tablespaces)

fail() { echo "backup-export: $*" >&2; exit 1; }
case "$DB_SOURCE" in url|cluster) ;; *) fail "DB_SOURCE=${DB_SOURCE}: можно cluster или пусто" ;; esac

# DATABASE_URL из .env проекта: mysql://user:pass@host:port/db?params
database_url() {
    local line
    line=$(grep -E '^DATABASE_URL=' "${PROD_DIR}/.env" | tail -n 1) || fail "DATABASE_URL не найден в ${PROD_DIR}/.env"
    line="${line#DATABASE_URL=}"
    line="${line%\"}"; line="${line#\"}"; line="${line%\'}"; line="${line#\'}"
    echo "$line"
}

# Раскладывает URL в DB_USER DB_PASS DB_HOST DB_PORT DB_NAME (пароль URL-декодируется).
parse_url() {
    local url="$1" rest creds hostport
    [[ "$url" == mysql://* ]] || fail "поддерживается только mysql:// в DATABASE_URL"
    rest="${url#mysql://}"
    creds="${rest%@*}"; rest="${rest##*@}"
    DB_USER="${creds%%:*}"
    local raw="${creds#*:}"
    DB_PASS=$(printf '%b' "${raw//%/\\x}")
    hostport="${rest%%/*}"; rest="${rest#*/}"
    DB_HOST="${hostport%%:*}"
    DB_PORT="${hostport##*:}"; [ "$DB_PORT" = "$hostport" ] && DB_PORT=3306
    DB_NAME="${rest%%\?*}"
}

export_db_url() {
    parse_url "$(database_url)"
    local dbs="${DUMP_DATABASES:-$DB_NAME}"
    # пароль — через окружение, не в ps.
    # shellcheck disable=SC2086
    docker run --rm -i --network host -e MYSQL_PWD="$DB_PASS" "$MYSQL_CLIENT_IMAGE" \
        mysqldump -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" \
        "${DUMP_OPTIONS[@]}" --databases $dbs \
        | gzip -6
}

# ---------- узел кластера ----------
# Команда в контейнере MySQL этого узла. -e MYSQL_PWD без значения: docker берёт его из своего
# окружения, поэтому пароля нет ни в одной командной строке.
in_cluster() { MYSQL_PWD="$DB_PASS" docker exec -e MYSQL_PWD "$CLUSTER_MYSQL_CONTAINER" "$@"; }

# Пароль root и проверка, что узел в строю: догоняющий или выпавший узел отдал бы устаревшую копию.
open_cluster() {
    local state
    [ -n "${DUMP_DATABASES:-}" ] || fail "DB_SOURCE=cluster: задай DUMP_DATABASES в ${ENV_FILE}"
    [ -r "$CLUSTER_ENV_FILE" ] || fail "нет файла ${CLUSTER_ENV_FILE} с паролем базы узла"
    DB_PASS=$(tr -d '\r' < "$CLUSTER_ENV_FILE" | sed -n 's/^MYSQL_ROOT_PASSWORD=//p' | tail -n 1)
    DB_PASS="${DB_PASS%\"}"; DB_PASS="${DB_PASS#\"}"; DB_PASS="${DB_PASS%\'}"; DB_PASS="${DB_PASS#\'}"
    [ -n "$DB_PASS" ] || fail "в ${CLUSTER_ENV_FILE} нет MYSQL_ROOT_PASSWORD"
    state=$(in_cluster mysql -uroot -N -B -e "SELECT member_state
        FROM performance_schema.replication_group_members WHERE member_id = @@server_uuid") ||
        fail "MySQL узла не отвечает (контейнер ${CLUSTER_MYSQL_CONTAINER})"
    [ "$state" = ONLINE ] ||
        fail "узел не в строю кластера (состояние: ${state:-вне группы}, нужно ONLINE) — копия была бы устаревшей"
}

export_db_cluster() {
    open_cluster
    # shellcheck disable=SC2086
    in_cluster mysqldump -uroot "${DUMP_OPTIONS[@]}" --databases $DUMP_DATABASES | gzip -6
}

export_db() { if [ "$DB_SOURCE" = cluster ]; then export_db_cluster; else export_db_url; fi; }

# На узле «ok» значит ещё и «дамп снять можно»: забирающая сторона остановится до того,
# как положит в архив пустой снимок базы.
answer_ping() {
    [ "$DB_SOURCE" != cluster ] || open_cluster
    echo ok
}

export_files() {
    local parts=()
    for p in keys storage; do [ -e "${PROD_DIR}/${p}" ] && parts+=("$p"); done
    [ ${#parts[@]} -gt 0 ] || fail "в ${PROD_DIR} нет ни keys/, ни storage/"
    tar -C "$PROD_DIR" -czf - "${parts[@]}"
}

# Существующие файлы из CONFIG_PATHS, без начального «/» — для tar -C /
custom_config_paths() {
    local path
    # без кавычек: список через пробел, маски раскрывает оболочка
    for path in $CONFIG_PATHS; do
        [[ "$path" == /* ]] || fail "CONFIG_PATHS: нужен абсолютный путь, получено «${path}»"
        if [ -e "$path" ]; then echo "${path#/}"; fi
    done
}

# Всё, что не лежит в git и нужно, чтобы поднять бэк и фронт на другом сервере:
# .env бэка и фронта (корневые и apps/*/.env), ports.env бэка, настройки nginx.
# Пути в архиве: back/…, front/…, nginx/…; остальное из CONFIG_PATHS — полным путём (opt/april/…).
export_config() {
    local list
    list=$(mktemp)
    # shellcheck disable=SC2064
    trap "rm -f '$list'" EXIT
    if [ -n "${CONFIG_PATHS:-}" ]; then
        custom_config_paths > "$list"
    else
        (cd / && {
            ls -d "${PROD_DIR#/}/.env" "${PROD_DIR#/}"/apps/*/.env "${PROD_DIR#/}/infra/compose/ports.env" 2>/dev/null || true
            ls -d "${FRONT_DIR#/}/.env" "${FRONT_DIR#/}"/apps/*/.env 2>/dev/null || true
            ls -d etc/nginx/sites-available etc/nginx/nginx.conf etc/nginx/conf.d 2>/dev/null || true
        }) > "$list"
    fi
    [ -s "$list" ] || fail "не найдено ни одного файла настроек"
    tar -C / -czf - \
        --transform "s|^${PROD_DIR#/}|back|" \
        --transform "s|^${FRONT_DIR#/}|front|" \
        --transform "s|^etc/nginx|nginx|" \
        -T "$list"
}

# ---------- Redis ----------
# Пароль — через окружение docker (-e ИМЯ без значения), в списке процессов его нет.
in_redis() {
    REDISCLI_AUTH="$REDIS_PASSWORD" docker exec ${REDIS_PASSWORD:+-e REDISCLI_AUTH} "$REDIS_CONTAINER" redis-cli "$@" </dev/null
}

need_redis() {
    [ "$(docker inspect -f '{{.State.Running}}' "$REDIS_CONTAINER" 2>/dev/null </dev/null || true)" = true ] ||
        fail "Redis не запущен (контейнер ${REDIS_CONTAINER}): запустить только его, приложения не запускать"
}

# Снимок отдаёт сам Redis, как своей реплике. redis-cli пишет его в stdout, служебные строки — в stderr.
export_redis() {
    need_redis
    in_redis --rdb - | gzip -1
}

# Ключи считаются во всех базах Redis: DBSIZE видит только одну.
answer_redis_ping() {
    local said
    need_redis
    said=$(in_redis INFO | tr -d '\r' | awk -F'[:=,]' '
        $1 == "used_memory" { bytes = $2 }
        $1 ~ /^db[0-9]+$/ && $2 == "keys" { keys += $3 }
        END { if (bytes != "") printf "ok %d %s\n", keys, bytes }') || said=""
    [ -n "$said" ] || fail "Redis не отвечает (контейнер ${REDIS_CONTAINER})"
    echo "$said"
}

# ---------- Журнал приложений (ClickHouse) ----------
# Имя и пароль клиент берёт из окружения самого контейнера (CLICKHOUSE_USER, CLICKHOUSE_PASSWORD):
# их задаёт compose, поэтому здесь пароля нет ни в настройках, ни в командной строке.
in_logs() { docker exec "$LOGS_CONTAINER" clickhouse-client "$@" </dev/null; }

need_logs() {
    case "$LOGS_TABLE" in *[!A-Za-z0-9_.]*) fail "LOGS_TABLE=${LOGS_TABLE}: в имени таблицы только буквы, цифры, «_» и «.»" ;; esac
    [ "$(docker inspect -f '{{.State.Running}}' "$LOGS_CONTAINER" 2>/dev/null </dev/null || true)" = true ] ||
        fail "ClickHouse не запущен (контейнер ${LOGS_CONTAINER})"
}

# Native — родной формат ClickHouse: загрузка на новом месте одной командой INSERT … FORMAT Native,
# без разбора текста. Срок хранения (30 дней) применит таблица-приёмник.
export_logs() {
    need_logs
    in_logs --query "SELECT * FROM ${LOGS_TABLE} FORMAT Native" | gzip -1
}

answer_logs_ping() {
    local said
    need_logs
    said=$(in_logs --query "SELECT count(), toDate(min(timestamp)), toDate(max(timestamp)) FROM ${LOGS_TABLE} FORMAT TSV" 2>/dev/null |
        awk -F'\t' 'NF == 3 { printf "ok %d %s %s\n", $1, $2, $3 }') || said=""
    [ -n "$said" ] || fail "ClickHouse не отвечает или таблицы ${LOGS_TABLE} нет (контейнер ${LOGS_CONTAINER})"
    echo "$said"
}

case "${SSH_ORIGINAL_COMMAND:-${1:-}}" in
    db) export_db ;;
    files) export_files ;;
    config) export_config ;;
    ping) answer_ping ;;
    redis) export_redis ;;
    redis-ping) answer_redis_ping ;;
    logs) export_logs ;;
    logs-ping) answer_logs_ping ;;
    *) fail "неизвестная команда; можно: db, files, config, ping, redis, redis-ping, logs, logs-ping" ;;
esac
