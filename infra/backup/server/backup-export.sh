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
# Ничего не пишет на диск сервера: всё идёт потоком. Секреты не печатает.
#
# Настройки — /etc/april-backup/backup.env (600, root):
#   PROD_DIR=/var/www/html/back-mono.april-app
#   FRONT_DIR=/var/www/html/next/monorepo
#   MYSQL_CLIENT_IMAGE=mysql:8.0     # клиент mysqldump из образа, на хост ставить не нужно
#   DUMP_DATABASES=                  # пусто — база из DATABASE_URL; иначе список через пробел
set -euo pipefail

ENV_FILE="${BACKUP_ENV:-/etc/april-backup/backup.env}"
# shellcheck disable=SC1090
[ -f "$ENV_FILE" ] && { set -a; source "$ENV_FILE"; set +a; }

PROD_DIR="${PROD_DIR:-/var/www/html/back-mono.april-app}"
FRONT_DIR="${FRONT_DIR:-/var/www/html/next/monorepo}"
MYSQL_CLIENT_IMAGE="${MYSQL_CLIENT_IMAGE:-mysql:8.0}"

fail() { echo "backup-export: $*" >&2; exit 1; }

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

export_db() {
    parse_url "$(database_url)"
    local dbs="${DUMP_DATABASES:-$DB_NAME}"
    # --single-transaction: без блокировок таблиц InnoDB; пароль — через окружение, не в ps.
    # shellcheck disable=SC2086
    docker run --rm -i --network host -e MYSQL_PWD="$DB_PASS" "$MYSQL_CLIENT_IMAGE" \
        mysqldump -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" \
        --single-transaction --quick --routines --triggers --events --hex-blob \
        --set-gtid-purged=OFF --no-tablespaces --databases $dbs \
        | gzip -6
}

export_files() {
    local parts=()
    for p in keys storage; do [ -e "${PROD_DIR}/${p}" ] && parts+=("$p"); done
    [ ${#parts[@]} -gt 0 ] || fail "в ${PROD_DIR} нет ни keys/, ни storage/"
    tar -C "$PROD_DIR" -czf - "${parts[@]}"
}

# Всё, что не лежит в git и нужно, чтобы поднять бэк и фронт на другом сервере:
# .env бэка и фронта (корневые и apps/*/.env), ports.env бэка, настройки nginx.
# Пути в архиве: back/…, front/…, nginx/…
export_config() {
    local list
    list=$(mktemp)
    # shellcheck disable=SC2064
    trap "rm -f '$list'" EXIT
    (cd / && {
        ls -d "${PROD_DIR#/}/.env" "${PROD_DIR#/}"/apps/*/.env "${PROD_DIR#/}/infra/compose/ports.env" 2>/dev/null || true
        ls -d "${FRONT_DIR#/}/.env" "${FRONT_DIR#/}"/apps/*/.env 2>/dev/null || true
        ls -d etc/nginx/sites-available etc/nginx/nginx.conf etc/nginx/conf.d 2>/dev/null || true
    }) > "$list"
    [ -s "$list" ] || fail "не найдено ни одного файла настроек"
    tar -C / -czf - \
        --transform "s|^${PROD_DIR#/}|back|" \
        --transform "s|^${FRONT_DIR#/}|front|" \
        --transform "s|^etc/nginx|nginx|" \
        -T "$list"
}

case "${SSH_ORIGINAL_COMMAND:-${1:-}}" in
    db) export_db ;;
    files) export_files ;;
    config) export_config ;;
    ping) echo ok ;;
    *) fail "неизвестная команда; можно: db, files, config, ping" ;;
esac
