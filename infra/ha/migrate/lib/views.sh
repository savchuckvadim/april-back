# shellcheck shell=bash disable=SC2153 # STEP_* задаёт файл шага
# plan, status и log: только чтение состояния, узлы не спрашиваются.

show_plan() {
    local id kind_of branch_of comma="" first mark
    [ "$TEXT" = yes ] || printf '{"steps":['
    for id in "${FORWARD[@]}" "${ROLLBACK[@]}"; do
        load_step "$id"
        branch_of=$([[ " ${FORWARD[*]} " == *" $id "* ]] && echo forward || echo rollback)
        if [ "$TEXT" = yes ]; then
            kind_of=$([ "$STEP_KIND" = auto ] && echo 'запускается' || echo 'делает человек')
            printf '\n%s%s  [%s, %s]%s\n  Что:      %s\n  Отменить: %s\n' "$([ "$branch_of" = forward ] || echo 'НАЗАД · ')" "$STEP_TITLE" "$id" "$kind_of" \
                "$([ "$STEP_NO_RETURN" = false ] || echo '  — ТОЧКА НЕВОЗВРАТА')" "$STEP_WHAT" "$STEP_UNDO"
            for mark in ${STEP_CONFIRM[@]+"${STEP_CONFIRM[@]}"}; do printf '  Отметка:  %s\n' "$mark"; done
            continue
        fi
        printf '%s{"id":"%s","title":%s,"kind":"%s","branch":"%s","pointOfNoReturn":%s,"what":%s,"undo":%s,"confirmations":[' \
            "$comma" "$id" "$(json_str "$STEP_TITLE")" "$STEP_KIND" "$branch_of" "$STEP_NO_RETURN" "$(json_str "$STEP_WHAT")" "$(json_str "$STEP_UNDO")"
        first=""
        for mark in ${STEP_CONFIRM[@]+"${STEP_CONFIRM[@]}"}; do printf '%s' "$first"; json_str "$mark"; first=,; done
        printf ']}'
        comma=,
    done
    [ "$TEXT" = yes ] || printf ']}\n'
}

# Состояние шага для человека и пульта. Неначатый следующий шаг: проверка прошла — «можно», нет — «нельзя»
shown_state() { # <шаг> <текущий шаг>
    local file="$STATE_DIR/steps/$1" ok check_summary
    read_state "$1"
    read_field "$file.state" startedAt; STARTED="$REPLY"
    read_field "$file.state" finishedAt; FINISHED="$REPLY"
    read_field "$file.state" summary; SUMMARY="$REPLY"
    read_field "$file.state" by; BY="$REPLY"
    read_field "$file.check" checkedAt; CHECKED="$REPLY"
    read_field "$file.check" ok; ok="$REPLY"
    read_field "$file.check" summary; check_summary="$REPLY"
    SHOWN="$STEP_STATE"
    case "$STEP_STATE" in
        interrupted) SHOWN=failed; SUMMARY="прервался на середине${SUMMARY:+ ($SUMMARY)} — запустить ещё раз" ;;
        pending)
            if [ "$1" = "$2" ] && [ -n "$ok" ]; then
                SHOWN=$([ "$ok" = true ] && echo ready || echo blocked)
                SUMMARY="$check_summary"
            fi ;;
    esac
}
state_words() {
    case "$1" in
        pending) echo 'впереди' ;; ready) echo 'можно' ;; blocked) echo 'нельзя' ;; running) echo 'идёт' ;;
        done) echo 'выполнен' ;; failed) echo 'не вышло' ;; skipped) echo 'не нужен' ;;
    esac
}

show_status() {
    local id current comma="" dry
    current=$(current_step)
    dry=$ALWAYS_DRY
    if [ "$TEXT" = yes ]; then
        [ -z "$SETTINGS_ERROR" ] || printf 'Настройки: %s\n' "$SETTINGS_ERROR"
        printf 'Переезд %s%s. %s\n' "$([ "$ARMED" = true ] && echo разрешён || echo 'не разрешён')" "$([ "$dry" = false ] || echo ', пробный режим')" \
            "$([ "$(branch)" = forward ] && echo 'Идём вперёд.' || echo 'Идёт возврат на старый прод.')"
        for id in $(branch_steps "$(branch)"); do
            shown_state "$id" "$current"
            printf '%s %s%s\n' "$([ "$id" = "$current" ] && echo '>' || echo ' ')" "$(pad "$(title_of "$id")" 36)" \
                "$(state_words "$SHOWN")${SUMMARY:+ — $SUMMARY}"
        done
        return 0
    fi
    printf '{"armed":%s,"dryRun":%s,"branch":"%s","current":%s,"steps":[' "$ARMED" "$dry" "$(branch)" "$(json_or_null "$current")"
    for id in "${FORWARD[@]}" "${ROLLBACK[@]}"; do
        shown_state "$id" "$current"
        printf '%s{"id":"%s","state":"%s","checkedAt":%s,"startedAt":%s,"finishedAt":%s,"summary":%s,"by":%s}' "$comma" "$id" "$SHOWN" \
            "$(json_or_null "$CHECKED")" "$(json_or_null "$STARTED")" "$(json_or_null "$FINISHED")" "$(json_or_null "$SUMMARY")" "$(json_or_null "$BY")"
        comma=,
    done
    printf ']}\n'
}

show_log() { # <шаг> <строк или пусто>
    local file="$STATE_DIR/steps/$1.log"
    [ -s "$file" ] || { echo 'Журнал шага пуст: его ещё не запускали.'; return 0; }
    if [ -n "$2" ]; then tail -n "$2" "$file"; else cat "$file"; fi
}
