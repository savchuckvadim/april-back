# Итог тестов под нагрузкой словами. Подключается из lab.sh (source), пользуется его функциями
# (dc, sql, primary, log) и переменными (P, ROOT_PW).
#
#   report_begin <имя> <заголовок>  начать: время, последний номер записи, пустой журнал событий
#   ev <текст>                      событие теста — что сделали или что произошло (и в консоль);
#                                   можно звать из фоновых подоболочек — пишет в файл
#   report_end                      итог: что делали, что видели пользователи (журнал k6),
#                                   что с данными на каждом узле, какие сообщения ушли бы в Telegram;
#                                   в консоль и в reports/<дата>_<имя>.md
#
# Журнал k6 (k6/load.js, JOURNAL=1): строка на запрос «тип успех время_мс длительность_мс номер_записи».

REPORTS=reports
EV_FILE=$REPORTS/.events

report_begin() {
    mkdir -p "$REPORTS"
    REPORT_NAME=$1
    REPORT_TITLE=$2
    REPORT_T0=$(date +%s)
    REPORT_BASE_ID=$(sql "$(primary)" "SELECT COALESCE(MAX(id), 0) FROM lab.orders" || echo 0)
    : > "$EV_FILE"
    dc --profile load run --rm --no-deps -T --entrypoint rm k6 -f /out/journal.log >/dev/null 2>&1 || true
}

ev() {
    log "$*"
    echo "$(date +%T) $*" >> "$EV_FILE"
}

# Ждёт, пока главным MySQL станет другой узел, и пишет событие с задержкой
ev_new_primary() {
    local old=$1 t0 n
    t0=$(date +%s)
    while :; do
        n=$(primary)
        [ -n "$n" ] && [ "$n" != "$old" ] && break
        [ $(( $(date +%s) - t0 )) -lt 120 ] || { ev "новый главный MySQL не выбран за 2 минуты"; return; }
        sleep 1
    done
    ev "новый главный MySQL — узел $n (через ~$(( $(date +%s) - t0 )) с)"
}

# То же для Redis: кого Sentinel назначил главным
ev_new_redis_master() {
    local old=$1 t0 n
    t0=$(date +%s)
    while :; do
        n=$(redis_master)
        [ -n "$n" ] && [ "$n" != "$old" ] && break
        [ $(( $(date +%s) - t0 )) -lt 120 ] || { ev "Sentinel не сменил главного Redis за 2 минуты"; return; }
        sleep 1
    done
    ev "новый главный Redis — redis$n (через ~$(( $(date +%s) - t0 )) с)"
}

# Спит до момента «старт + N секунд» (фоновые сценарии держат расписание теста)
sleep_until() { local left=$(( $1 - $(date +%s) )); [ "$left" -le 0 ] || sleep "$left"; }

# Строки журнала k6 «тип успех время_мс длительность_мс номер», по времени
journal_lines() { sed -n 's/.*msg="\([^"]*\)".*/\1/p' "$1" | sort -k3,3n; }

# Число с запятой: 10.4 → 10,4
num() { LC_ALL=C awk -v v="$1" -v d="${2:-1}" 'BEGIN { s = sprintf("%." d "f", v); gsub(/\./, ",", s); print s }'; }

users_summary() {
    local lines=$1 kind label down n ok fail p95 gap from to
    if [ ! -s "$lines" ]; then echo "- журнала k6 нет — поток не запускался или k6 упал"; return; fi
    for kind in write read; do
        if [ "$kind" = write ]; then label=запись down="была недоступна"; else label=чтение down="было недоступно"; fi
        read -r n ok fail gap from to < <(LC_ALL=C awk -v k="$kind" '
            $1 == k { n++; if ($2 == 1) { ok++; t = $3 / 1000
                if (last != "" && t - last > gap) { gap = t - last; from = last; to = t }
                last = t } else fail++ }
            END { printf "%d %d %d %.3f %d %d\n", n, ok, fail, gap, from, to }' "$lines")
        [ "$n" -gt 0 ] || continue
        p95=$(awk -v k="$kind" '$1 == k && $2 == 1 { print $4 }' "$lines" | sort -n \
            | awk '{ a[NR] = $1 } END { i = int(NR * 0.95 + 0.5); if (i < 1) i = 1; print (NR ? a[i] : 0) }')
        printf -- '- %s: %d запросов, отказов %d (%s %%), p95 — %d мс\n' "$label" "$n" "$fail" \
            "$(num "$(LC_ALL=C awk -v f="$fail" -v n="$n" 'BEGIN { print 100 * f / n }')")" "$p95"
        if LC_ALL=C awk -v g="$gap" 'BEGIN { exit !(g >= 1) }'; then
            printf -- '  **%s %s %s с** (%s — %s)\n' "$label" "$down" "$(num "$gap")" \
                "$(date -d "@$from" +%T 2>/dev/null || echo "$from")" "$(date -d "@$to" +%T 2>/dev/null || echo "$to")"
        else
            printf -- '  перерывов не было (наибольший промежуток между успешными — %s с)\n' "$(num "$gap")"
        fi
    done
}

data_summary() {
    local lines=$1 ids confirmed n found total lost=0 saved="" q
    ids=$(awk '$1 == "write" && $2 == 1 && $5 != "" { printf "%s%s", s, $5; s = "," }' "$lines" 2>/dev/null)
    confirmed=$(awk '$1 == "write" && $2 == 1 && $5 != ""' "$lines" 2>/dev/null | wc -l | tr -d ' ')
    echo "- подтверждено клиенту записей: $confirmed"
    # Список номеров — через stdin: в командной строке Windows он может не поместиться
    q="SELECT COUNT(*) FROM lab.orders WHERE id IN (${ids:-0}); SELECT COUNT(*) FROM lab.orders WHERE id > ${REPORT_BASE_ID:-0};"
    for n in 1 2 3; do
        found="" total=""
        read -r found total <<< "$(echo "$q" | docker exec -i "$(c "$n")" mysql -N -s -uroot -p"$ROOT_PW" -h127.0.0.1 2>/dev/null | tr '\n' ' ')"
        if [ -z "$total" ]; then echo "- узел $n: не отвечает"; continue; fi
        echo "- узел $n: из подтверждённых найдено $found, всего новых строк $total"
        [ $(( confirmed - found )) -le "$lost" ] || lost=$(( confirmed - found ))
        [ -n "$saved" ] || saved=$(( total - found ))
    done
    echo "- **потеряно подтверждённых: $lost**"
    if [ "${saved:-0}" -gt 0 ]; then
        echo "- сохранено без подтверждения клиенту: $saved — запись прошла, а ответ не дошёл; поэтому повтор в приложениях должен быть безопасным"
    fi
}

report_text() {
    local lines=$1 t1=$2 alerts
    echo "# $REPORT_TITLE"
    echo
    echo "$(date -d "@$REPORT_T0" '+%d.%m.%Y %H:%M:%S' 2>/dev/null) — $(date -d "@$t1" +%T 2>/dev/null)"
    echo
    echo "## Что делали"
    sed 's/^/- /' "$EV_FILE"
    echo
    echo "## Что видели пользователи"
    users_summary "$lines"
    echo
    echo "## Данные"
    data_summary "$lines"
    echo
    echo "## Сообщения, которые на проде ушли бы в Telegram"
    alerts=$(docker logs --since "$REPORT_T0" ${P}-alert-sink-1 2>&1 | grep -v 'слушает' || true)
    if [ -n "$alerts" ]; then echo "$alerts" | sed 's/^/- /'; else echo "- нет"; fi
    echo
    echo "Дашборд «Сбои и переключения» за время теста:"
    echo "http://127.0.0.1:13000/d/ha-incidents?from=$(( (REPORT_T0 - 30) * 1000 ))&to=$(( (t1 + 30) * 1000 ))"
}

report_end() {
    local t1 journal lines file
    t1=$(date +%s)
    log "собираю итог: жду, пока дойдут сообщения тревог (20 с)"
    sleep 20
    journal=$REPORTS/.journal
    lines=$REPORTS/.lines
    dc --profile load run --rm --no-deps -T --entrypoint cat k6 /out/journal.log > "$journal" 2>/dev/null || : > "$journal"
    journal_lines "$journal" > "$lines"
    file="$REPORTS/$(date -d "@$REPORT_T0" +%Y-%m-%d_%H-%M 2>/dev/null || date +%Y-%m-%d_%H-%M)_$REPORT_NAME.md"
    echo
    report_text "$lines" "$t1" | tee "$file"
    echo
    log "итог сохранён: infra/ha/lab/$file"
    rm -f "$journal" "$lines"
}
