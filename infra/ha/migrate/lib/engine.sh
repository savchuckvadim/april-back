# shellcheck shell=bash disable=SC2153 # STEP_* задаёт файл шага
# Порядок шагов, запуск и итог. Что именно делает шаг — в steps/<шаг>.sh.

# Файл шага задаёт: STEP_TITLE, STEP_KIND, STEP_WHAT, STEP_UNDO, при нужде STEP_CONFIRM (отметки),
# STEP_NO_RETURN, STEP_ONLY_CHECK (шаг ничего не меняет), STEP_REPLACES_DATA (после включения узлов
# в работу повторять нельзя); функции step_check, step_run, step_verify, step_confirmed, step_summary.
load_step() {
    STEP_TITLE=""; STEP_KIND=auto; STEP_WHAT=""; STEP_UNDO=""; STEP_CONFIRM=(); STEP_NO_RETURN=false; STEP_ONLY_CHECK=no; STEP_REPLACES_DATA=no
    step_check() { :; }; step_run() { :; }; step_verify() { step_check; }
    step_confirmed() { :; }; step_summary() { printf 'выполнен и проверен'; }
    # shellcheck disable=SC1090
    . "$HERE/steps/$1.sh"
}
title_of() { (load_step "$1"; printf '%s' "$STEP_TITLE"); }

# ---------- проверки и действия шага ----------
# Проверка доходит до конца, даже если часть её не удалась: человеку нужны сразу все причины.
# Оборвалась на середине — это неудача, а не «ничего плохого не нашли».
collect() { # <step_check|step_verify>
    rm -f "$WORK/collected"
    (set +e; "$1"; : > "$WORK/collected") 2>> "$LOG"
    [ -e "$WORK/collected" ] || add_bad 'Проверка закончена' 'оборвалась, причина — в журнале шага'
}
order_item() { # предыдущий шаг выполнен?
    local before
    if [[ " ${ROLLBACK[*]} " == *" $1 "* ]] && [ "$(branch)" != rollback ]; then
        add_bad 'Возврат на старый прод начат' 'нет'
        return 0
    fi
    before=$(previous_unfinished "$1")
    if [ -n "$before" ]; then add_bad 'Предыдущие шаги выполнены' "не выполнен «$(title_of "$before")»"; else add_ok 'Предыдущие шаги выполнены'; fi
}
full_check() { # <шаг>: строки в списке, итог записан; код — можно ли выполнять
    items_reset
    order_item "$1"
    # Не дошла очередь — итог не записываем: к своей очереди он устареет
    if ! items_ok; then collect step_check; return 1; fi
    collect step_check
    if items_ok; then set_check "$1" true 'проверено, можно выполнять'; else set_check "$1" false "$(first_bad)"; return 1; fi
}

# ---------- можно ли запускать ----------
# Причина отказа в REFUSAL. Зовётся дважды: сразу, чтобы ответить человеку, и ещё раз под замком.
may_start() { # <шаг> <auto|manual> <да, повторить: yes|no>
    local before
    REFUSAL=""
    if [ "$ARMED" != true ]; then REFUSAL='переезд не разрешён: в настройках переезда это выключено'; return 1; fi
    if [ "$STEP_KIND" != "$2" ]; then
        REFUSAL=$([ "$2" = auto ] && echo 'этот шаг делает человек: его подтверждают, а не запускают' || echo 'этот шаг выполняется сам: его запускают, а не подтверждают')
        return 1
    fi
    if [[ " $(branch_steps "$(branch)") " != *" $1 "* ]]; then
        REFUSAL=$([ "$(branch)" = rollback ] && echo 'идёт возврат на старый прод: шаги вперёд закрыты' || echo 'возврат на старый прод не начат')
        return 1
    fi
    before=$(previous_unfinished "$1")
    if [ -n "$before" ]; then REFUSAL="сначала нужен шаг «$(title_of "$before")»"; return 1; fi
    read_state "$1"
    if [ "$STEP_STATE" = skipped ]; then REFUSAL='этот шаг не нужен и пропущен'; return 1; fi
    if [ "$STEP_STATE" = done ] && [ "$3" != yes ]; then REFUSAL='шаг уже выполнен; повторить можно только с отдельным указанием'; return 1; fi
    if [ "$STEP_REPLACES_DATA" = yes ] && [ -n "$(fact activate_started)" ]; then
        REFUSAL='узлы уже включали в рабочий режим: на них могут быть новые данные клиентов, заменять их копией нельзя'
        return 1
    fi
}
busy_step() { # какой шаг идёт прямо сейчас
    local id
    for id in "${FORWARD[@]}" "${ROLLBACK[@]}"; do
        read_state "$id"
        [ "$STEP_STATE" != running ] || { printf '%s' "$id"; return 0; }
    done
}

# ---------- run ----------
# Сам шаг идёт отдельной службой (или хотя бы отдельным процессом): закрылся терминал, перезапустился
# пульт — шаг доходит до конца. Здесь — запуск, ожидание и ответ.
launch() { # <шаг> <повторить: yes|no>
    local id="$1" result rc=0 busy
    busy=$(busy_step)
    [ -z "$busy" ] || die "сейчас идёт шаг «$(title_of "$busy")»"
    may_start "$id" auto "$2" || die "$REFUSAL"
    RUN_ID="$(date +%Y%m%d-%H%M%S)-$$"
    result="$STATE_DIR/results/$RUN_ID"
    mkdir -p "$STATE_DIR/results"
    if [ -d /run/systemd/system ] && [ "$(id -u)" = 0 ] && command -v systemd-run >/dev/null; then
        systemd-run --quiet --wait --collect --unit="april-migrate-$RUN_ID" \
            --setenv=HOME="$HOME" --setenv=PATH="$PATH" --setenv=MIGRATE_ENV="$SETTINGS_FILE" --setenv=MIGRATE_BY="$(who)" \
            -- /bin/bash "$HERE/migrate.sh" __work "$id" "$RUN_ID" "$2" >/dev/null 2>&1 || rc=$?
    else
        MIGRATE_ENV="$SETTINGS_FILE" MIGRATE_BY="$(who)" \
            nohup "$BASH" "$HERE/migrate.sh" __work "$id" "$RUN_ID" "$2" </dev/null >/dev/null 2>&1 &
        wait "$!" || rc=$?
    fi
    [ -s "$result.rc" ] || die 'шаг не запустился или оборвался; что успело произойти — в журнале шага'
    read -r rc < "$result.rc"
    [ "$rc" != 2 ] || die "$(cat "$result.summary")"
    cp "$result.items" "$WORK/items"
    answer "$id" "$([ "$rc" = 0 ] && echo true || echo false)" "$(cat "$result.summary")"
    rm -f "$result".*
    return "$rc"
}

finish_work() { # <код> <итог>: код пишется последним — он и значит «закончено»
    local result="$STATE_DIR/results/$RUN_ID"
    cp "$WORK/items" "$result.items"
    printf '%s\n' "$2" > "$result.summary"
    printf '%s\n' "$1" | write_file "$result.rc"
}

act_and_verify() { # <шаг> <каким он был до запуска>
    local rc
    [ "$2" != done ] || forget_after "$1"
    RUNNING_STEP="$1"
    items_reset
    (set -e; step_run) 2>> "$LOG"
    rc=$?
    if [ "$rc" != 0 ] || grep -q '^fail' "$WORK/items"; then
        grep -q '^fail' "$WORK/items" || add_bad 'Действия выполнены' 'оборвались, причина — в журнале шага'
        return 1
    fi
    phase 'Итоговая проверка'
    items_reset
    collect step_verify
    items_ok
}

work() { # <шаг> <номер запуска> <повторить: yes|no> — внутри службы
    local id="$1" rc=0 file="$STATE_DIR/steps/$1.state" before again="$3"
    RUN_ID="$2"
    items_reset
    mkdir -p "$STATE_DIR/results"
    lock_take || { finish_work 2 'сейчас уже идёт другой шаг'; return 2; }
    may_start "$id" auto "$again" || { finish_work 2 "$REFUSAL"; return 2; }
    open_log "$id"
    log "######## запуск: $STEP_TITLE"
    journal "$id" 'запуск' "$STEP_TITLE"

    # Пока идёт проверка, шаг уже «идёт»; не прошла — возвращаем прежнее состояние
    read_state "$id"; before="$STEP_STATE"
    [ ! -e "$file" ] || cp "$file" "$WORK/state.before"
    set_state "$id" running 'проверка перед началом'
    if ! full_check "$id"; then
        case "$before" in
            interrupted) set_state "$id" failed 'прошлый запуск прервался; повторить не даёт проверка' ;;
            pending) rm -f "$file" ;;
            *) write_file "$file" < "$WORK/state.before" ;;
        esac
        journal "$id" 'отказ' "проверка не прошла: $(first_bad)"
        finish_work 1 "Не начат, проверка не прошла: $(first_bad)"
        return 1
    fi

    if [ "$STEP_ONLY_CHECK" = no ]; then
        # Не «act_and_verify … || rc=1»: внутри такого вызова bash перестаёт останавливаться на ошибках,
        # и после неудачного действия пошли бы следующие
        set +e
        act_and_verify "$id" "$before"
        rc=$?
        set -e
    fi
    if [ "$rc" = 0 ]; then
        set_state "$id" done "$(step_summary)"
        journal "$id" 'выполнен' "$(step_summary)"
        finish_work 0 "$(step_summary)"
    else
        set_state "$id" failed "$(first_bad)"
        journal "$id" 'не выполнен' "$(first_bad)"
        finish_work 1 "Не выполнен: $(first_bad)"
    fi
    return "$rc"
}

# ---------- confirm ----------
confirm() { # <шаг> <повторить: yes|no> <отметка>…
    local id="$1" again="$2" mark known want given; shift 2
    may_start "$id" manual "$again" || die "$REFUSAL"
    for given in "$@"; do
        known=no
        for want in "${STEP_CONFIRM[@]}"; do [ "$given" != "$want" ] || known=yes; done
        [ "$known" = yes ] || die 'такой отметки у шага нет: отметки берутся из плана слово в слово'
    done
    for want in "${STEP_CONFIRM[@]}"; do
        mark=no
        for given in "$@"; do [ "$given" != "$want" ] || mark=yes; done
        [ "$mark" = yes ] || die "не отмечено: «$want»"
    done
    lock_take || die 'сейчас уже идёт другой шаг'
    may_start "$id" manual "$again" || die "$REFUSAL"
    open_log "$id"
    log "######## подтверждение: $STEP_TITLE"
    if ! full_check "$id"; then
        journal "$id" 'не подтверждён' "$(first_bad)"
        answer "$id" false "Не подтверждён: $(first_bad)"
        return 1
    fi
    read_state "$id"
    [ "$again" != yes ] || [ "$STEP_STATE" != done ] || forget_after "$id"
    step_confirmed
    set_state "$id" done "$(step_summary)"
    for given in "$@"; do journal "$id" 'отметка' "$given"; done
    journal "$id" 'подтверждён' "$(step_summary)"
    answer "$id" true "$(step_summary)"
}

# ---------- пробный запуск ----------
dry_run() { # <шаг>
    DRY=yes
    items_reset
    step_run
    [ -s "$WORK/items" ] || add_ok 'Ничего не меняется' "$([ "$STEP_KIND" = auto ] && echo 'в этом шаге только проверки' || echo 'этот шаг делает человек')"
    answer "$1" true 'Пробный запуск: показано, что было бы сделано; ничего не изменено'
}

# ---------- возврат на старый прод ----------
rollback_start() {
    local id skipped="" comma=""
    [ "$ARMED" = true ] || die 'переезд не разрешён: в настройках переезда это выключено'
    [ "$(branch)" = forward ] || die 'возврат на старый прод уже начат'
    lock_take || die 'сейчас идёт шаг: дождаться конца'
    read_state old-prod-stop
    [ "$STEP_STATE" = done ] || die 'возвращать нечего: старый прод ещё не останавливали'
    open_log back-standby
    if [ -z "$(fact activate_started)" ]; then
        for id in back-standby back-copy back-load; do
            set_state "$id" skipped 'узлы не работали, новых данных на них нет'; skipped="$skipped $id"
        done
    fi
    read_state dns
    if [ "$STEP_STATE" != done ]; then
        # Шаг не отмечен — ещё не значит, что DNS не тронут: пропускаем, только если имена правда на старом сервере
        items_reset
        if check_dns "$OLD_DNS_ADDRESSES" 'DNS' 2>> "$LOG"; then
            set_state back-dns skipped 'имена сайтов и так показывают на старый сервер'; skipped="$skipped back-dns"
        fi
    fi
    echo rollback | write_file "$STATE_DIR/branch"
    journal rollback 'возврат начат' "пропущены:${skipped:- нет}"
    if [ "$TEXT" = yes ]; then
        echo 'Начат возврат на старый прод.'
        for id in $skipped; do printf '  не нужен шаг «%s»\n' "$(title_of "$id")"; done
        return 0
    fi
    printf '{"ok":true,"branch":"rollback","skipped":['
    for id in $skipped; do printf '%s"%s"' "$comma" "$id"; comma=,; done
    printf ']}\n'
}
