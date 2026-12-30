#!/usr/bin/env bash
# Сборщик системных журналов на ЭТОМ сервере: узел или сервер мониторинга. Запускается от root.
#   setup.sh apply   поставить или обновить и убедиться, что строки дошли до общего журнала
#   setup.sh check   только проверить, ничего не меняет
# Повторный запуск безопасен. Первым — сервер мониторинга: он создаёт таблицу.
#
# Имя и пароль ClickHouse берутся из готовых настроек сервера, вводить их не нужно:
#   узел — HA_CLICKHOUSE_URL в /opt/april/back/node.env, сервер мониторинга — /opt/april/monitoring/.env.
set -euo pipefail

HERE="$(dirname "$(readlink -f "$0")")"
NODE_ENV="${NODE_ENV_FILE:-/opt/april/back/node.env}"
MONITORING_ENV="${MONITORING_ENV_FILE:-/opt/april/monitoring/.env}"
HOME_DIR="${LOGS_HOME:-/opt/april/logs}"
SERVER=http://10.10.0.10:8123
WAIT_SEC="${WAIT_SEC:-90}"

die() { printf 'ОШИБКА: %s\n' "$*" >&2; exit 1; }
setting() { # <файл> <имя> — значение без исполнения файла
    sed -n "s/^$2=//p" "$1" | tail -n 1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/"
}

ROLE=node
if [ -r "$MONITORING_ENV" ]; then
    ROLE=monitoring; NAME=monitoring
    LOGIN=$(setting "$MONITORING_ENV" LOGS_CLICKHOUSE_USER); LOGIN=${LOGIN:-april_logs}
    PASSWORD=$(setting "$MONITORING_ENV" LOGS_CLICKHOUSE_PASSWORD)
elif [ -r "$NODE_ENV" ]; then
    NAME="node$(setting "$NODE_ENV" NODE_ID)"
    [[ "$NAME" =~ ^node[1-9]$ ]] || die "в $NODE_ENV нет номера узла (NODE_ID)"
    [[ "$(setting "$NODE_ENV" HA_CLICKHOUSE_URL)" =~ ^http://([^:@/]+):([^:@/]+)@ ]] ||
        die "в $NODE_ENV нет адреса общего журнала (HA_CLICKHOUSE_URL) — infra/ha/README.md, «Метрики, журнал и тревоги приложений»"
    LOGIN="${BASH_REMATCH[1]}"; PASSWORD="${BASH_REMATCH[2]}"
else
    die "это не узел и не сервер мониторинга: нет ни $NODE_ENV, ни $MONITORING_ENV"
fi
[ -n "$PASSWORD" ] || die 'пароль общего журнала пуст'

# Имя и пароль — через файл настроек curl: в списке процессов их не видно
ask() { curl -sS --fail-with-body -m 20 -K <(printf 'user = "%s:%s"\n' "$LOGIN" "$PASSWORD") "$SERVER/" --data-binary "$1"; }
compose() { LOGS_NODE="$NAME" docker compose -f "$HERE/compose.yml" "$@"; }
running() { [ -n "$(compose ps -q --status running vector 2>/dev/null)" ]; }
fresh_rows() { ask "SELECT count() FROM logs.system_logs WHERE node = '$NAME' AND timestamp > now() - INTERVAL 15 MINUTE"; }

report() {
    local rows sources
    running || { echo "НЕТ  сборщик не запущен"; return 1; }
    rows=$(fresh_rows) || { echo "НЕТ  общий журнал не ответил"; return 1; }
    [ "$rows" -gt 0 ] || { echo "НЕТ  за 15 минут от $NAME нет ни одной строки"; return 1; }
    sources=$(ask "SELECT arrayStringConcat(groupArray(concat(s, ' ', toString(n))), ', ') FROM (SELECT source AS s, count() AS n FROM logs.system_logs WHERE node = '$NAME' AND timestamp > now() - INTERVAL 15 MINUTE GROUP BY s ORDER BY s)")
    echo "да   журналы $NAME доходят: за 15 минут $rows строк ($sources)"
}

apply() {
    [ "$(id -u)" = 0 ] || die 'нужен root'
    # Чтение журнала контейнером не должно зависеть от того, пережил ли он перезагрузку
    [ -d /var/log/journal ] || die 'журнал systemd не хранится на диске — сначала infra/ha/node/security.sh apply'
    if [ "$ROLE" = monitoring ]; then
        # По одной команде: интерфейс HTTP не принимает несколько сразу
        ask 'CREATE DATABASE IF NOT EXISTS logs'
        ask "$(sed -n '/^CREATE TABLE/,$p' "$HERE/system_logs.sql")"
        echo 'таблица logs.system_logs есть'
    fi
    [ "$(ask 'EXISTS TABLE logs.system_logs')" = 1 ] || die 'нет таблицы logs.system_logs — сначала setup.sh apply на сервере мониторинга'

    install -d -m 700 "$HOME_DIR" "$HOME_DIR/secrets"
    (umask 077 && printf %s "$LOGIN" > "$HOME_DIR/secrets/user" && printf %s "$PASSWORD" > "$HOME_DIR/secrets/password")
    # Файл журнала сайтов: без предела он рос бы, пока не займёт диск
    [ "$ROLE" != node ] || install -m 644 "$HERE/front.logrotate" /etc/logrotate.d/april-front
    compose pull -q
    compose up -d --force-recreate

    local deadline=$(($(date +%s) + WAIT_SEC))
    until running && [ "$(fresh_rows || echo 0)" -gt 0 ]; do
        [ "$(date +%s)" -lt "$deadline" ] || { compose logs --tail 20 vector >&2; break; }
        sleep 3
    done
    report
}

case "${1:-}" in
    apply) apply ;;
    check) report ;;
    *) sed -n '2,5p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2 ;;
esac
