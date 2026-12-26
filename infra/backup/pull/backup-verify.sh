#!/usr/bin/env bash
# Проба восстановления: последняя копия базы из архива restic разворачивается во временной MySQL
# и сверяется с живой базой. Копия, которую ни разу не восстанавливали, — не копия.
#
#   backup-verify.sh      код 0 — копия годная; иначе не годная или проверить не удалось
#
# Что проверяется:
#   - дамп дописан до конца (последняя строка mysqldump — «-- Dump completed») и загружается без ошибок;
#   - таблицы в копии есть, строк больше нуля;
#   - PROD_SSH=local (узел кластера): таблиц столько же, сколько в базе узла, а строк — столько же
#     с допуском VERIFY_TOLERANCE: база живая и после копии изменилась.
#     По SSH спросить прод нечем (ключ умеет только выгрузку) — печатаются числа самой копии.
# Строки считаются точно, COUNT(*) по каждой таблице: в information_schema лежит только оценка.
#
# Временная MySQL — контейнер без сети и портов, с пределами процессора и памяти. Контейнер и папка
# с данными удаляются в конце, при ошибке и по Ctrl-C. Живую базу скрипт только читает.
#
# Настройки — тот же файл, что у backup-pull.sh (/etc/april-backup/pull.env; mirror.sh передаёт
# mirror.env): PROD_SSH, RESTIC_REPOSITORY, RESTIC_PASSWORD_FILE и необязательные VERIFY_*
# (список со значениями по умолчанию — pull.env.example). Где живая база, при PROD_SSH=local
# берётся из настроек выгрузки (/etc/april-backup/backup.env), второй раз её не записывать.
# Итог одной фразой — последней строкой вывода и в файл VERIFY_SUMMARY_FILE, если задан
# (оттуда его берёт mirror.sh в сообщение Telegram).
set -euo pipefail

SUMMARY="${VERIFY_SUMMARY_FILE:-}"
[ -z "$SUMMARY" ] || rm -f "$SUMMARY"
say() { echo "$1"; [ -z "$SUMMARY" ] || echo "$1" > "$SUMMARY"; }
log() { echo "$(date '+%F %T') $*"; }

STARTED=$(date +%s)
RUN_ID="$$-$STARTED"        # метка своего контейнера: чужой с тем же именем не удаляем
RESULT="" STEP="настройки" WORK=""

# Единственный выход из скрипта: убрать за собой и сказать итог.
finish() {
    local code=$? jobs_left
    trap '' INT TERM HUP
    trap - EXIT
    set +e
    jobs_left=$(jobs -p)
    # shellcheck disable=SC2086
    [ -z "$jobs_left" ] || kill $jobs_left 2>/dev/null
    docker ps -aq --filter "label=april-backup-verify=$RUN_ID" 2>/dev/null | xargs -r docker rm -f >/dev/null
    [ -z "$WORK" ] || rm -rf "$WORK"
    [ -n "$RESULT" ] || RESULT="сбой на шаге «${STEP}», причина в журнале"
    say "$RESULT"
    exit "$code"
}
trap finish EXIT
trap 'RESULT="прервана на шаге «${STEP}»"; exit 130' INT TERM HUP
fail() { RESULT="$*"; exit 1; }

# ---------- настройки ----------
ENV_FILE="${BACKUP_PULL_ENV:-/etc/april-backup/pull.env}"
# shellcheck disable=SC1090
[ -f "$ENV_FILE" ] && { set -a; source "$ENV_FILE"; set +a; }
for name in PROD_SSH RESTIC_REPOSITORY RESTIC_PASSWORD_FILE; do
    [ -n "${!name:-}" ] || fail "в ${ENV_FILE} не задан ${name}"
done
export RESTIC_REPOSITORY RESTIC_PASSWORD_FILE
# У службы systemd нет HOME — без явного каталога restic работает без кэша.
export RESTIC_CACHE_DIR="${RESTIC_CACHE_DIR:-/var/cache/restic}"

IMAGE="${VERIFY_IMAGE:-mysql:8.4}"
NAME="${VERIFY_CONTAINER:-april-backup-verify}"
CPUS="${VERIFY_CPUS:-1}"
MEMORY="${VERIFY_MEMORY:-2g}"
TMP_DIR="${VERIFY_TMP_DIR:-/var/tmp}"
MIN_FREE_GB="${VERIFY_MIN_FREE_GB:-10}"
START_TIMEOUT="${VERIFY_START_TIMEOUT:-300}"
TOLERANCE="${VERIFY_TOLERANCE:-5}"
[[ "$TOLERANCE" =~ ^[0-9]+(\.[0-9]+)?$ ]] || fail "VERIFY_TOLERANCE — число процентов, получено «${TOLERANCE}»"

# Настройка выгрузки; значения по умолчанию — те же, что в backup-export.sh.
EXPORT_ENV="${BACKUP_ENV:-/etc/april-backup/backup.env}"
# shellcheck disable=SC1090
export_setting() { (set +u; source "$EXPORT_ENV"; printf '%s' "${!1:-${2:-}}"); }

if [ "$PROD_SSH" = local ]; then
    [ -r "$EXPORT_ENV" ] || fail "нет ${EXPORT_ENV} — настроек выгрузки этого узла"
    [ "$(export_setting DB_SOURCE)" = cluster ] || fail "в ${EXPORT_ENV} нет DB_SOURCE=cluster — сверять не с чем"
    LIVE_CONTAINER=$(export_setting CLUSTER_MYSQL_CONTAINER cluster-mysql-1)
    LIVE_ENV=$(export_setting CLUSTER_ENV_FILE /opt/april/cluster/.env)
    LIVE_SCHEMAS=""
    for db in $(export_setting DUMP_DATABASES); do
        [[ "$db" =~ ^[A-Za-z0-9_-]+$ ]] || fail "DUMP_DATABASES: непонятное имя базы «${db}»"
        LIVE_SCHEMAS="${LIVE_SCHEMAS:+$LIVE_SCHEMAS,}'$db'"
    done
    [ -n "$LIVE_SCHEMAS" ] || fail "в ${EXPORT_ENV} не задан DUMP_DATABASES"
    [ -r "$LIVE_ENV" ] || fail "нет файла ${LIVE_ENV} с паролем базы узла"
    LIVE_PASS=$(tr -d '\r' < "$LIVE_ENV" | sed -n 's/^MYSQL_ROOT_PASSWORD=//p' | tail -n 1)
    LIVE_PASS="${LIVE_PASS%\"}"; LIVE_PASS="${LIVE_PASS#\"}"; LIVE_PASS="${LIVE_PASS%\'}"; LIVE_PASS="${LIVE_PASS#\'}"
    [ -n "$LIVE_PASS" ] || fail "в ${LIVE_ENV} нет MYSQL_ROOT_PASSWORD"
fi

# ---------- запросы ----------
# SQL — в stdin, ответ — строки через табуляцию.
in_copy() { docker exec -i "$NAME" mysql -uroot -N -B; }
# -e MYSQL_PWD без значения: docker берёт его из своего окружения, в командной строке пароля нет.
in_live() { MYSQL_PWD="$LIVE_PASS" docker exec -i -e MYSQL_PWD "$LIVE_CONTAINER" mysql -uroot -N -B; }

# table_counts <in_copy|in_live> <условие на table_schema>: строки «база.таблица <табуляция> строк».
# Первый запрос составляет SELECT COUNT(*) для каждой таблицы, второй их выполняет.
table_counts() {
    "$1" <<SQL | "$1" | LC_ALL=C sort
SELECT CONCAT('SELECT ''', table_schema, '.', table_name, ''', COUNT(*) FROM \`', table_schema, '\`.\`', table_name, '\`;')
FROM information_schema.tables WHERE table_type = 'BASE TABLE' AND table_schema $2;
SQL
}
tables_in() { awk 'END { print NR }' "$1"; }
rows_in() { awk -F'\t' '{ s += $2 } END { printf "%.0f", s }' "$1"; }

# Где разошлось: сначала таблицы, которых нет с одной стороны, затем самые большие расхождения.
show_differences() {
    echo "таблица, строк в копии, строк на узле («-» — таблицы нет):"
    LC_ALL=C join -t $'\t' -a 1 -a 2 -e - -o 0,1.2,2.2 "$WORK/copy" "$WORK/live" |
        awk -F'\t' '$2 != $3 { d = ($2 > $3) ? $2 - $3 : $3 - $2; if ($2 == "-" || $3 == "-") d = 1e15; printf "%.0f\t%s\n", d, $0 }' |
        sort -rn | awk -F'\t' 'NR <= 15 { print "  " $2 ": " $3 ", " $4 }'
}

# Первый запуск образа поднимает MySQL дважды: сначала без сети, для начальной настройки, потом
# перезапускает. Через сокет отвечают оба, по TCP — только второй, настоящий: ждём его.
wait_ready() {
    local deadline=$((SECONDS + START_TIMEOUT))
    until docker exec "$NAME" mysql -h 127.0.0.1 -uroot -e 'SELECT 1' >/dev/null 2>&1; do
        if [ "$(docker inspect -f '{{.State.Running}}' "$NAME" 2>/dev/null)" != true ]; then
            docker logs --tail 20 "$NAME" >&2 || true
            fail "временная MySQL остановилась при запуске, причина в журнале"
        fi
        if [ "$SECONDS" -ge "$deadline" ]; then
            docker logs --tail 20 "$NAME" >&2 || true
            fail "временная MySQL не приняла подключение за ${START_TIMEOUT} с"
        fi
        sleep 2
    done
}

# ---------- проверка ----------
STEP="место и прошлый запуск"
docker version >/dev/null || fail "docker не отвечает"
if docker container inspect "$NAME" >/dev/null 2>&1; then
    fail "контейнер ${NAME} уже есть: проверка ещё идёт или прошлая оборвалась. Если оборвалась — docker rm -f ${NAME} и удалить ${TMP_DIR}/april-backup-verify.*"
fi
# На узле на том же диске лежит живая база: заполнить его нельзя.
free_gb=$(df --output=avail -BG "$TMP_DIR" | tail -n 1 | tr -dc '0-9')
[ "$free_gb" -ge "$MIN_FREE_GB" ] || fail "в ${TMP_DIR} свободно ${free_gb} ГБ, нужно ${MIN_FREE_GB}"
WORK=$(mktemp -d "$TMP_DIR/april-backup-verify.XXXXXX")
mkdir "$WORK/data"

STEP="поиск копии в архиве"
# Дата и номер снимка сразу: пока идёт проверка, в архиве может появиться следующий.
snapshot=$(restic snapshots latest --tag db --json | { grep -oE '"(time|short_id)":"[^"]*"' || true; } |
    cut -d'"' -f4 | paste -d' ' - - | sort | tail -n 1)
[ -n "$snapshot" ] || fail "в архиве нет ни одной копии базы (метка db)"
snapshot_id="${snapshot#* }"
snapshot_time=$(cut -c1-16 <<< "$snapshot" | tr T ' ')
log "копия базы от ${snapshot_time}, снимок ${snapshot_id}"

if [ "$PROD_SSH" = local ]; then
    STEP="подсчёт строк в базе узла"; log "$STEP"
    table_counts in_live "IN ($LIVE_SCHEMAS)" > "$WORK/live"
fi

STEP="запуск временной MySQL"; log "$STEP"
# Пустой пароль: сети у контейнера нет, попасть в него можно только через docker этого сервера.
# Планировщик выключен, иначе события из дампа начали бы менять данные. Журнал и двойная запись
# не нужны: база живёт несколько минут, а диску узла меньше работы.
docker run -d --name "$NAME" --label "april-backup-verify=$RUN_ID" \
    --network none --cpus "$CPUS" --memory "$MEMORY" --memory-swap "$MEMORY" \
    -e MYSQL_ALLOW_EMPTY_PASSWORD=yes -v "$WORK/data:/var/lib/mysql" "$IMAGE" \
    --skip-log-bin --event-scheduler=OFF --max-allowed-packet=1G --innodb-buffer-pool-size=512M \
    --innodb-flush-log-at-trx-commit=2 --innodb-doublewrite=OFF >/dev/null
wait_ready

STEP="загрузка копии"; log "$STEP"
# Последнюю строку дампа ловим по дороге: оборванный дамп может загрузиться без единой ошибки.
# Загружает root: он вправе создать процедуры и триггеры от имени пользователей, которых здесь нет.
mkfifo "$WORK/tail"
tail -n 1 < "$WORK/tail" > "$WORK/last-line" &
tail_pid=$!
load_code=0
restic dump "$snapshot_id" /mysql.sql | tee "$WORK/tail" |
    docker exec -i "$NAME" mysql -uroot --max-allowed-packet=1G || load_code=$?
wait "$tail_pid" || true
if [ "$load_code" -ne 0 ]; then
    # MySQL остановилась на ошибке, и tee бросил читать дамп на середине. Чтобы назвать причину
    # (оборван дамп или цел, но не грузится), его конец читаем отдельно.
    restic dump "$snapshot_id" /mysql.sql | tail -n 1 > "$WORK/last-line" || true
fi
grep -q '^-- Dump completed' "$WORK/last-line" ||
    fail "копия от ${snapshot_time} НЕ годится: дамп оборван, в конце нет «Dump completed»"
[ "$load_code" -eq 0 ] ||
    fail "копия от ${snapshot_time} НЕ годится: дамп дописан до конца, но не загрузился — ошибка MySQL в журнале"

STEP="подсчёт строк в копии"; log "$STEP"
table_counts in_copy "NOT IN ('mysql', 'sys', 'performance_schema', 'information_schema')" > "$WORK/copy"
tables=$(tables_in "$WORK/copy") rows=$(rows_in "$WORK/copy")
[ "$tables" -gt 0 ] && [ "$rows" != 0 ] ||
    fail "копия от ${snapshot_time} НЕ годится: таблиц ${tables}, строк ${rows}"

STEP="сверка"
if [ "$PROD_SSH" != local ]; then
    RESULT="копия от ${snapshot_time} восстановилась: таблиц ${tables}, строк ${rows} (с продом не сверялась: по SSH его не спросить), $(($(date +%s) - STARTED)) с"
    exit 0
fi

live_tables=$(tables_in "$WORK/live") live_rows=$(rows_in "$WORK/live")
diff=$(awk -v a="$live_rows" -v b="$rows" 'BEGIN { d = (a > b) ? a - b : b - a; printf "%.2f", (a > 0) ? d * 100 / a : 100 }')
numbers="таблиц ${tables} из ${live_tables}, строк ${rows}, на узле ${live_rows} (разница ${diff} %, допуск ${TOLERANCE} %)"
if [ "$tables" != "$live_tables" ] || awk -v d="$diff" -v t="$TOLERANCE" 'BEGIN { exit !(d > t) }'; then
    show_differences || true
    fail "копия от ${snapshot_time} НЕ сходится с базой узла: ${numbers}"
fi
RESULT="копия от ${snapshot_time} восстановилась: ${numbers}, $(($(date +%s) - STARTED)) с"
