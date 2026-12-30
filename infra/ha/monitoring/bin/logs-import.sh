#!/usr/bin/env bash
# Перенести прежний журнал приложений со старого сервера в общий ClickHouse сервера мониторинга. Один раз.
# Запускается от root на узле, который снимает ночную копию: у него ключ бэкапа к старому серверу
# (/etc/april-mirror/mirror.env) и адрес общего журнала (HA_CLICKHOUSE_URL в /opt/april/back/node.env).
#   bash infra/ha/monitoring/bin/logs-import.sh check   что есть на старом сервере и в общем журнале, ничего не менять
#   bash infra/ha/monitoring/bin/logs-import.sh load    перенести
# Старый сервер отдаёт журнал потоком (infra/backup/server/backup-export.sh, часть logs — скрипт на нём должен
# быть свежим), на диск ничего не пишется. Приложения на старом сервере при этом могут работать.
# После переезда ночная копия снимается уже с узла (PROD_SSH=local) — тогда адрес старого сервера задать явно:
#   OLD_SERVER=root@<адрес> bash …/logs-import.sh check
set -euo pipefail

MIRROR_ENV="${MIRROR_ENV:-/etc/april-mirror/mirror.env}"
NODE_ENV="${NODE_ENV_FILE:-/opt/april/back/node.env}"

die() { printf 'ОШИБКА: %s\n' "$*" >&2; exit 1; }
setting() { # <файл> <имя> — значение без исполнения файла
    [ -r "$1" ] || die "нет файла $1"
    sed -n "s/^$2=//p" "$1" | tail -n 1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/"
}

OLD="${OLD_SERVER:-$(setting "$MIRROR_ENV" PROD_SSH)}"
KEY="$(setting "$MIRROR_ENV" PROD_SSH_KEY)"
[ -n "$OLD" ] && [ "$OLD" != local ] || die 'адрес старого сервера неизвестен: ночная копия уже снимается с узла — задать OLD_SERVER=root@<адрес>'
[ -r "$KEY" ] || die "нет ключа бэкапа $KEY"

URL="$(setting "$NODE_ENV" HA_CLICKHOUSE_URL)"
[[ "$URL" =~ ^http://([^:@/]+):([^:@/]+)@([^@/]+)/([A-Za-z0-9_]+)$ ]] ||
    die "HA_CLICKHOUSE_URL в $NODE_ENV — нужен вид http://<имя>:<пароль>@10.10.0.10:8123/logs"
LOGIN="${BASH_REMATCH[1]}:${BASH_REMATCH[2]}"; HOST="${BASH_REMATCH[3]}"; BASE="${BASH_REMATCH[4]}"

old() { ssh -i "$KEY" -o BatchMode=yes -o ConnectTimeout=20 -o ServerAliveInterval=15 -o ServerAliveCountMax=4 "$OLD" "$1" </dev/null; }
# Имя и пароль — через файл настроек curl из подстановки процесса: в списке процессов их нет
ask() { curl -sS --fail-with-body -m 60 -K <(printf 'user = "%s"\n' "$LOGIN") "http://$HOST/?database=$BASE" --data-binary "$1"; }

survey() {
    local said
    said=$(old logs-ping) || die 'старый сервер не ответил на logs-ping: скрипт выгрузки на нём прежний или ClickHouse остановлен'
    read -r OLD_OK OLD_ROWS OLD_FIRST OLD_LAST <<<"$said"
    [ "$OLD_OK" = ok ] || die "старый сервер ответил не так: $said"
    HAVE_ROWS=$(ask 'SELECT count() FROM app_logs')
    # 1970-01-01 у пустой таблицы; сравниваем как строки ГГГГ-ММ-ДД
    HAVE_FIRST=$(ask "SELECT if(count() = 0, '9999-12-31', toString(toDate(min(timestamp)))) FROM app_logs")
    echo "старый сервер: строк $OLD_ROWS, с $OLD_FIRST по $OLD_LAST"
    echo "общий журнал:  строк $HAVE_ROWS, с $HAVE_FIRST"
}

load() {
    local before after
    survey
    # Повторная загрузка удвоила бы строки. После первой самый ранний день общего журнала — день со старого сервера
    [[ "$HAVE_FIRST" > "$OLD_FIRST" ]] || die 'в общем журнале уже есть строки тех же дней — похоже, журнал перенесён. Ничего не сделано'
    before=$HAVE_ROWS
    echo 'переношу…'
    # -T -: поток уходит по мере чтения, целиком в памяти не держится. Сжатый поток ClickHouse распаковывает сам.
    # Колонки названы явно: у прежней таблицы их восемь, у общей есть ещё node (узел) — у прежних строк она пустая
    old logs | curl -sS --fail-with-body -X POST -T - -H 'Content-Encoding: gzip' -K <(printf 'user = "%s"\n' "$LOGIN") \
        "http://$HOST/?database=$BASE&query=INSERT%20INTO%20app_logs%20(timestamp,app,env,level,context,message,meta,trace)%20FORMAT%20Native" ||
        die 'загрузка оборвалась. Часть строк могла лечь — перед повтором сверить числа командой check'
    after=$(ask 'SELECT count() FROM app_logs')
    echo "готово: добавлено $((after - before)) строк, на старом сервере на начало было $OLD_ROWS (строки старше 30 дней таблица уберёт сама)"
}

case "${1:-}" in
    check) survey ;;
    load) load ;;
    *) die 'нужно: check или load' ;;
esac
