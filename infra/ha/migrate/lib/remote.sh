# shellcheck shell=bash
# Обращение к узлам: вызвать node-step.sh по ssh и разобрать ответ (вид ответа — node/common.sh).
# DRY=yes: к узлам не ходим, вместо этого записываем, что и где было бы сделано.
#
#   $WORK/answer.<узел>   последний ответ узла целиком
#   $WORK/rows.<узел>     строки таблицы из него
#   $WORK/val.<узел>.<имя>  значения; живут до конца шага

dry() { [ "$DRY" = yes ]; }
log() { printf '%s  %s\n' "$(now_msk)" "$*" | redact >> "$LOG"; }
# Что делается сейчас — в журнал и в итог идущего шага, его видно в status
phase() { log "== $1"; [ -z "${RUNNING_STEP:-}" ] || set_state "$RUNNING_STEP" running "$1"; }

node_command() { printf '%s --for %s --version %s %s' "$NODE_SCRIPT" "$1" "$VERSION" "${*:2}"; }
node_ssh() { local n="$1"; shift; ssh "${SSH_OPTIONS[@]}" "${NODE_SSH[$n]}" "$(node_command "$n" "$@")" 9>&-; }

# Один вызов. Код 255 — оборвалась связь: повторяем, любое действие узла можно повторить
call_node() { # <узел> <действие…>
    local n="$1" try rc=0; shift
    rm -f "$WORK/val.$n.job_"*
    for try in 1 2 3; do
        rc=0
        node_ssh "$n" "$@" </dev/null > "$WORK/answer.$n" 2> "$WORK/noise.$n" || rc=$?
        [ "$rc" = 255 ] && [ "$try" -lt 3 ] || break
        sleep $((POLL_SEC / 2))
    done
    read_data "$n"
    return "$rc"
}
read_data() { # <узел>: значения и строки из ответа
    local n="$1" kind name value
    sed -n 's/^row\t//p' "$WORK/answer.$n" > "$WORK/rows.$n"
    while IFS=$'\t' read -r kind name value; do
        [ "$kind" = val ] && [[ "$name" =~ ^[a-z_]+$ ]] || continue
        printf '%s' "$value" > "$WORK/val.$n.$name"
    done < "$WORK/answer.$n"
}
node_val() { cat "$WORK/val.$1.$2" 2>/dev/null || true; }
log_noise() { sed "s/^/    [${NODE_NAME[$1]}] /" "$WORK/noise.$1" | redact >> "$LOG"; }

# Строки проверок узла — в общий список. items — узел обязан вернуть хотя бы одну: пустой ответ не успех
take_answer() { # <узел> <код> <items|data>
    local n="$1" rc="$2" kind state name detail bad=0 seen=0
    while IFS=$'\x1f' read -r kind state name detail; do
        [ "$kind" = item ] || continue
        seen=1
        if [ "$state" = ok ]; then add_ok "$name" "$detail" "$n"; else bad=1; add_bad "$name" "$detail" "$n"; fi
        log "[${NODE_NAME[$n]}] $([ "$state" = ok ] && echo да || echo НЕТ): $name${detail:+ — $detail}"
    done < <(tr '\t' '\037' < "$WORK/answer.$n")
    log_noise "$n"
    [ "$bad" = 0 ] || return 1
    case "$rc" in
        0) [ "$seen" = 1 ] || [ "$3" = data ] || { add_bad 'Узел ответил' 'ответ пустой' "$n"; return 1; } ;;
        255) add_bad 'Узел на связи' 'не отвечает по ssh' "$n"; return 1 ;;
        *) add_bad 'Действие на узле закончено' 'оборвалось, причина — в журнале шага' "$n"; return 1 ;;
    esac
}

# Одно действие на нескольких узлах сразу
on_nodes() { # <узлы через пробел> <что делаем> <действие…>
    local nodes="$1" title="$2" n failed=0; shift 2
    if dry; then
        for n in $nodes; do add_plan "$title" "$n" "$*"; done
        return 0
    fi
    [ -n "$nodes" ] || { add_bad "$title" 'нет ни одного работающего узла'; return 1; }
    phase "$title"
    for n in $nodes; do
        { rc=0; call_node "$n" "$@" || rc=$?; echo "$rc" > "$WORK/rc.$n"; } &
    done
    wait
    for n in $nodes; do take_answer "$n" "$(cat "$WORK/rc.$n")" items || failed=1; done
    return "$failed"
}
on_all() { on_nodes "$(work_nodes)" "$@"; }

# Спросить данные: в списке проверок появится только неудача
ask() { # <узел> <действие…>
    local n="$1" rc=0; shift
    call_node "$n" "$@" || rc=$?
    take_answer "$n" "$rc" data
}

# Узлы, с которыми работаем. Выключенный узел признаём только на пути назад: вперёд идут все три
work_nodes() {
    local n list=""
    for n in "${NODES[@]}"; do
        [ "$(branch)" = rollback ] && [[ " $NODES_OFF " == *" $n "* ]] || list="$list $n"
    done
    printf '%s' "${list# }"
}

# ---------- долгие задания ----------
# Задание идёт на узле само; здесь — запуск и ожидание. Связь пропала — ждём, пока вернётся.
LOST_LINK_SEC=600
jobs_on() { # <узлы> <что делаем> <предел, минут> <задание> [аргументы…]
    local nodes="$1" title="$2" limit="$3" job="$4" n rc failed=0 waiting="" next deadline state
    local -A run=() heard=()
    shift 4
    if dry; then
        for n in $nodes; do add_plan "$title" "$n" "job-start $job ${*:+… $*}"; done
        return 0
    fi
    phase "$title"
    for n in $nodes; do
        if ask "$n" job-start "$job" "$RUN_ID" "$@"; then
            run[$n]=$(node_val "$n" job_run); heard[$n]=$(now_epoch); waiting="$waiting $n"
        else
            failed=1
        fi
    done
    deadline=$(($(now_epoch) + limit * 60))
    while [ -n "$waiting" ]; do
        sleep "$POLL_SEC"
        next=""
        for n in $waiting; do
            rc=0; call_node "$n" job "$job" || rc=$?
            state=$(node_val "$n" job_state)
            if [ "$rc" = 255 ]; then
                if [ $(($(now_epoch) - ${heard[$n]})) -lt "$LOST_LINK_SEC" ]; then next="$next $n"; continue; fi
                add_bad "$title" 'нет связи с узлом; задание на нём могло продолжиться. Вернётся связь — запустить шаг ещё раз' "$n"; failed=1
                continue
            fi
            heard[$n]=$(now_epoch)
            if [ "$(node_val "$n" job_run)" != "${run[$n]}" ]; then
                add_bad "$title" 'на узле идёт другое задание' "$n"; failed=1
            elif [ "$state" = done ]; then
                take_answer "$n" "$(node_val "$n" job_rc)" items || failed=1
            elif [ "$state" != running ]; then
                log_noise "$n"
                add_bad "$title" 'задание оборвалось на середине — запустить шаг ещё раз' "$n"; failed=1
            elif [ "$(now_epoch)" -ge "$deadline" ]; then
                add_bad "$title" "не закончилось за $limit мин и ещё идёт. Запустить шаг ещё раз — он дождётся конца" "$n"; failed=1
            else
                # Последняя строка журнала задания; повторы не пишем
                cmp -s "$WORK/noise.$n" "$WORK/said.$n" || { log_noise "$n"; cp "$WORK/noise.$n" "$WORK/said.$n"; }
                next="$next $n"
            fi
        done
        waiting="$next"
    done
    return "$failed"
}

# С узла на узел потоком: содержимое (настройки, ключи) на эту машину не записывается
send_between() { # <с узла> <на узлы> <что делаем> <отдать> <принять>
    local from="$1" nodes="$2" title="$3" give="$4" take="$5" n try rc failed=0
    if dry; then
        for n in $nodes; do add_plan "$title" "$n" "$give (${NODE_NAME[$from]}) → $take"; done
        return 0
    fi
    phase "$title"
    for n in $nodes; do
        for try in 1 2 3; do
            rc=0
            { given=0; node_ssh "$from" "$give" </dev/null 2> "$WORK/noise.give" || given=$?; echo "$given" > "$WORK/given"; } |
                node_ssh "$n" "$take" > "$WORK/answer.$n" 2> "$WORK/noise.$n" || rc=$?
            [ "$rc" = 255 ] || [ "$(cat "$WORK/given")" = 255 ] || break
            [ "$try" = 3 ] || sleep $((POLL_SEC / 2))
        done
        redact < "$WORK/noise.give" >> "$LOG"
        take_answer "$n" "$rc" items || failed=1
        [ "$(cat "$WORK/given")" = 0 ] || { add_bad "$title" 'узел с копией отдал не всё' "$from"; failed=1; }
    done
    return "$failed"
}
