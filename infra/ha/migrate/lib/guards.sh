# shellcheck shell=bash
# Проверки, которым мало одного узла: старый прод молчит, DNS, узлы согласны между собой, база и файлы
# совпали с копией. Зовутся из шагов; каждая сама добавляет строки в общий список.

# ---------- старый прод ----------
# Смотрим с этой машины и со всех узлов. «Не отвечает» само по себе ничего не доказывает: в настройках
# может быть опечатка, а у машины — не быть дороги до сервера. Поэтому считаются только машины, с которых
# старый прод БЫЛО видно на шаге «Готовность узлов», с теми же адресом и именами.
old_target() { printf '%s|%s' "$OLD_ADDRESSES" "$OLD_NAMES" | sha256sum | cut -c1-16; }
look_at_old() { # файлы $WORK/seen.<here|узел>: строки «имя код»
    local n nodes
    nodes=$(work_nodes)
    probe_old "$(commas "$OLD_ADDRESSES")" "$(commas "$OLD_NAMES")" "$CONTROL_NAME" > "$WORK/answer.here" 2>/dev/null &
    for n in $nodes; do
        call_node "$n" probe-old "$(commas "$OLD_ADDRESSES")" "$(commas "$OLD_NAMES")" "$CONTROL_NAME" &
    done
    wait
    for n in here $nodes; do { sed -n 's/^probe\t//p' "$WORK/answer.$n" | tr '\t' ' '; } > "$WORK/seen.$n"; done
    LOOKERS="here $nodes"
}
has_internet() { grep -q '^control [1-5]' "$WORK/seen.$1"; }
# Имена, за которыми кто-то живой: 000 — соединения нет, 502 и 503 — nginx есть, приложения за ним нет
alive_names() { awk '$1 != "control" && $2 !~ /^(000|502|503)$/ { print $1 }' "$@" | sort -u; }
seen_files() { local n; for n in $LOOKERS; do printf '%s\n' "$WORK/seen.$n"; done; }

check_old_silent() {
    local n alive good=0 known files
    look_at_old
    mapfile -t files < <(seen_files)
    alive=$(alive_names "${files[@]}" | paste -sd' ' -)
    if [ -n "$alive" ]; then
        add_bad 'Старый прод не отвечает' "ещё отвечает: $alive. Два рабочих прода сразу создадут дубли в порталах клиентов"
        return 1
    fi
    if [ "$(fact old_target)" != "$(old_target)" ]; then
        add_bad 'Старый прод не отвечает' 'проверить нечем: до остановки его не видели по этому адресу и именам (шаг «Готовность узлов»)'
        return 1
    fi
    known=" $(fact old_seen_from) "
    for n in $LOOKERS; do
        if [[ "$known" == *" $n "* ]] && has_internet "$n"; then good=$((good + 1)); fi
    done
    if [ "$good" -ge 2 ]; then
        add_ok 'Старый прод не отвечает' "проверено с машин: $good"
    else
        add_bad 'Старый прод не отвечает' "уверенно проверить можно только с $good машин, нужно хотя бы с двух"
        return 1
    fi
}

# Старый прод отвечает по всем именам. remember — запомнить, откуда его видно: на этом стоит проверка выше
check_old_answers() { # [remember]
    local n name alive silent="" from="" count=0 files
    look_at_old
    mapfile -t files < <(seen_files)
    alive=" $(alive_names "${files[@]}" | paste -sd' ' -) "
    for name in $OLD_NAMES; do [[ "$alive" == *" $name "* ]] || silent="$silent $name"; done
    for n in $LOOKERS; do
        [ -z "$(alive_names "$WORK/seen.$n")" ] || { from="$from $n"; count=$((count + 1)); }
    done
    if [ -n "$silent" ]; then
        add_bad 'Старый прод отвечает' "молчат:$silent"
        return 1
    fi
    if [ "${1:-}" != remember ]; then add_ok 'Старый прод отвечает' "видно с машин: $count"; return 0; fi
    if [ "$count" -lt 2 ]; then
        add_bad 'Старый прод виден для проверки остановки' "видно только с $count машин, нужно хотя бы с двух"
        return 1
    fi
    add_ok 'Старый прод виден для проверки остановки' "с машин: $count"
    { set_fact old_seen_from "${from# }" && set_fact old_target "$(old_target)"; } 2>/dev/null || true
}

# ---------- узлы согласны между собой ----------
same_everywhere() { # <значение> <название строки>
    local n value first="" differ=0
    for n in $(work_nodes); do
        value=$(node_val "$n" "$1")
        [ -n "$first" ] || first="$value"
        [ -n "$value" ] && [ "$value" = "$first" ] || differ=1
    done
    if [ "$differ" = 0 ] && [ -n "$first" ]; then add_ok "$2"; else add_bad "$2" 'узлы ответили по-разному'; fi
}
# От часов зависит сравнение «копия новее остановки прода»
check_clocks() { # <когда спросили узлы>
    local n shift_sec worst=0
    for n in $(work_nodes); do
        shift_sec=$(($(node_val "$n" epoch) - $1))
        [ "${shift_sec#-}" -le "$worst" ] || worst="${shift_sec#-}"
    done
    if [ "$worst" -le 30 ]; then add_ok 'Часы машин идут одинаково'; else add_bad 'Часы машин идут одинаково' "расходятся на $worst с"; fi
}
# Момент остановки старого прода. Не подтверждена — далёкое будущее: никакая копия не окажется «новее»
stopped_at() { local at; at=$(fact stopped_epoch); printf '%s' "${at:-9999999999}"; }
check_proven_copy() {
    if [ -z "$(fact stopped_epoch)" ]; then
        add_bad 'Копия снята после остановки старого прода' 'остановка старого прода ещё не подтверждена'
        return 1
    fi
    on_nodes "$COPY_NODE" 'Проверить копию' check-proven "$(stopped_at)"
    check_copy_age copy_time 'Копия не устарела'
}
check_copy_age() { # <значение узла с временем копии> <название строки>
    local taken age
    taken=$(node_val "$COPY_NODE" "$1")
    [ -n "$taken" ] || return 0 # копии нет — об этом уже сказала проверка на узле
    age=$(($(now_epoch) - taken))
    if [ "$age" -le $((COPY_MAX_AGE_HOURS * 3600)) ]; then
        add_ok "$2"
    else
        add_bad "$2" "ей $((age / 3600)) ч, предел $COPY_MAX_AGE_HOURS: за это время старый прод могли включать — снять заново"
    fi
}

# ---------- Redis старого прода ----------
# Перенос выключен в настройках переезда: строка в списке — и больше ничего про Redis не делаем
redis_off() {
    [ "$REDIS_COPY" = no ] || return 1
    add_ok 'Redis старого прода не переносится' 'выключено в настройках переезда'
}
check_redis_source() {
    ! redis_off || return 0
    on_nodes "$COPY_NODE" 'Проверить, что Redis старого прода можно скопировать' check-redis-source
}
# Без своей строки о выключенном переносе: на «Готовности узлов» её уже дала check_redis_source
check_redis_foreign() {
    [ "$REDIS_COPY" != no ] || return 0
    on_nodes "$COPY_NODE" 'Проверить, что в Redis узлов нет ключей других программ' check-redis-foreign
}
check_proven_redis() {
    ! redis_off || return 0
    if [ -z "$(fact stopped_epoch)" ]; then
        add_bad 'Копия Redis снята после остановки старого прода' 'остановка старого прода ещё не подтверждена'
        return 1
    fi
    on_nodes "$COPY_NODE" 'Проверить копию Redis' check-redis-proven "$(stopped_at)"
    check_copy_age redis_taken 'Копия Redis не устарела'
}
check_loaded_redis() {
    ! redis_off || return 0
    on_nodes "$COPY_NODE" 'Проверить загрузку Redis' check-redis-loaded "$(stopped_at)" || return 1
    on_all 'Сверить Redis узла с копией' check-redis-keys "$(node_val "$COPY_NODE" redis_copy)" "$(node_val "$COPY_NODE" redis_volatile)"
}

# Узлы, которые владелец отметил выключенными (только на пути назад)
off_nodes() {
    local n
    [ "$(branch)" = rollback ] || return 0
    for n in $NODES_OFF; do add_ok 'Узел выключен' 'так отмечено в настройках; сам включиться он не должен' "$n"; done
}

# ---------- загружено ровно то, что в копии ----------
# Адрес главной базы в закрытой сети: 10.10.0.<номер узла>
ask_primary() {
    ask "$COPY_NODE" primary || return 1
    PRIMARY=$(node_val "$COPY_NODE" primary)
    [[ "$PRIMARY" =~ ^10\.10\.0\.[1-9]$ ]] && [ -n "${NODE_SSH[${PRIMARY##*.}]:-}" ] ||
        { add_bad 'Главная база известна' 'в кластере нет одного главного узла'; return 1; }
}
rows_words() { awk -F'\t' '{ s += $2 } END { printf "таблиц %d, строк %.0f", NR, s }' "$1"; }
compare_rows() {
    local n differ
    ask "$COPY_NODE" copy-counts || return 1
    LC_ALL=C sort "$WORK/rows.$COPY_NODE" > "$WORK/expected.rows"
    [ -s "$WORK/expected.rows" ] || { add_bad 'Таблицы и строки совпали с копией' 'счёт строк в копии пуст'; return 1; }
    # На медленном диске счёт идёт минуты — узлы считают одновременно
    for n in $(work_nodes); do { rc=0; call_node "$n" count-rows || rc=$?; echo "$rc" > "$WORK/rc.$n"; } & done
    wait
    for n in $(work_nodes); do
        take_answer "$n" "$(cat "$WORK/rc.$n")" data || continue
        LC_ALL=C sort "$WORK/rows.$n" > "$WORK/actual.rows"
        differ=$(LC_ALL=C comm -3 "$WORK/expected.rows" "$WORK/actual.rows" | sed 's/^\t//' | cut -f1 | sort -u | head -n 10 | paste -sd' ' -)
        if [ -z "$differ" ]; then
            add_ok 'Таблицы и строки совпали с копией' "$(rows_words "$WORK/actual.rows")" "$n"
        else
            add_bad 'Таблицы и строки совпали с копией' "отличаются: $differ; в копии $(rows_words "$WORK/expected.rows"), здесь $(rows_words "$WORK/actual.rows")" "$n"
        fi
    done
}
compare_settings() {
    local n missing
    ask "$COPY_NODE" expected-files || return 1
    LC_ALL=C sort "$WORK/rows.$COPY_NODE" > "$WORK/expected.files"
    [ -s "$WORK/expected.files" ] || { add_bad 'Настройки и ключи как на старом проде' 'список из копии пуст'; return 1; }
    for n in $(work_nodes); do
        ask "$n" placed-files || continue
        missing=$(LC_ALL=C comm -23 "$WORK/expected.files" <(LC_ALL=C sort "$WORK/rows.$n") | cut -f1 | paste -sd' ' -)
        if [ -z "$missing" ]; then
            add_ok 'Настройки и ключи как на старом проде' "файлов $(grep -c . "$WORK/expected.files")" "$n"
        else
            add_bad 'Настройки и ключи как на старом проде' "отличаются: $missing" "$n"
        fi
    done
}

# Ждать, пока на всех узлах одинаковые файлы: сверяется список с размерами и временем, а не слова службы
wait_files() { # <минут>
    local n deadline reason said="" sums
    phase 'Жду, пока файлы разойдутся по узлам'
    deadline=$(($(now_epoch) + $1 * 60))
    while :; do
        for n in $(work_nodes); do { rc=0; call_node "$n" check-files || rc=$?; echo "$rc" > "$WORK/rc.$n"; } & done
        wait
        reason=""; sums=""
        for n in $(work_nodes); do
            sums="$sums$(node_val "$n" files_sum)"$'\n'
            [ "$(cat "$WORK/rc.$n")" = 0 ] ||
                reason="$reason; ${NODE_NAME[$n]}: $(sed -n 's/^item\tfail\t//p' "$WORK/answer.$n" | tr '\t' ' ' | paste -sd, - || true)"
        done
        if [ -z "$reason" ]; then
            [ "$(sort -u <<<"${sums%$'\n'}" | grep -c .)" != 1 ] || return 0
            reason='; списки файлов ещё разные'
        fi
        [ "$reason" = "$said" ] || { log "ждём: ${reason#; }"; said="$reason"; }
        if [ "$(now_epoch)" -ge "$deadline" ]; then
            add_bad 'Файлы разошлись по узлам' "не разошлись за $1 мин (${reason#; }). Запустить шаг ещё раз — продолжит с того же места"
            return 1
        fi
        sleep "$POLL_SEC"
    done
}

# ---------- почта ----------
# Отвечает ли почтовый сервер: с самого узла (node) и из приложений (apps). Пароль не читается, письмо не
# отправляется. Порт, закрытый хостером, открывают днями: на этот случай проверку выключают в настройках
# переезда — и это видно в списке.
check_mail_on_nodes() { # <node|apps>
    if [ "$MAIL_CHECK" = no ]; then
        add_ok 'Почта не проверяется' 'выключено в настройках переезда'
        return 0
    fi
    on_all 'Проверить почту' check-mail "$1"
}

# ---------- источник карты порталов ----------
# Старый сайт, у которого приложения берут карты порталов. Когда все порталы соберут карту сами, его остановят —
# тогда проверку выключают в настройках переезда, и это видно в списке.
check_portal_on_nodes() { # <node|apps>
    if [ "$PORTAL_CHECK" = no ]; then
        add_ok 'Источник карты порталов не проверяется' 'выключено в настройках переезда'
        return 0
    fi
    on_all 'Проверить источник карты порталов' check-portal "$1"
}

# ---------- DNS ----------
# Каждое имя у каждого ответившего сервера DNS показывает только на разрешённые адреса
check_dns() { # <разрешённые адреса через пробел> <название строки> [имена; без них — DNS_NAMES] [что делать, если показывают не туда]
    local n name server answer wrong="" silent="" address asked=0 names="${3:-$DNS_NAMES}"
    for n in $(work_nodes); do
        if call_node "$n" dns "$(commas "$DNS_SERVERS")" "$(commas "$names")" && [ -s "$WORK/rows.$n" ]; then asked=1; break; fi
    done
    [ "$asked" = 1 ] || { add_bad "$2" 'спросить серверы DNS не получилось ни с одного узла'; return 1; }
    for name in $names; do
        silent="$silent $name"
        while read -r _ server answer; do
            [ "$answer" != - ] || continue
            silent="${silent% "$name"}"
            for address in ${answer//,/ }; do
                [[ " $1 " == *" $address "* ]] || wrong="$wrong, $name — $address (сервер $server)"
            done
        done < <(tr '\t' ' ' < "$WORK/rows.$n" | awk -v name="$name" '$1 == name')
    done
    if [ -n "$wrong" ]; then add_bad "$2" "показывают в другое место: ${wrong#, }${4:+ — $4}"; return 1; fi
    if [ -n "$silent" ]; then add_bad "$2" "серверы DNS не ответили про:$silent"; return 1; fi
    add_ok "$2" "имён: $(wc -w <<<"$names" | tr -dc '0-9')"
}
# Имена, которые не переезжают: общая запись «*», направленная на узлы, увела бы их за собой
check_dns_stay() {
    [ -n "$STAY_NAMES" ] || return 0
    check_dns "$OLD_DNS_ADDRESSES" 'Имена, оставшиеся на старом сервере, показывают на него' "$STAY_NAMES" \
        'у имени нет своей записи в зоне, оно уехало вместе с общей записью; завести запись с адресом старого сервера'
}
