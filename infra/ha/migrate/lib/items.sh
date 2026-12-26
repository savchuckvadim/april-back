# shellcheck shell=bash
# Строки проверок и ответ: JSON для пульта, таблица для человека.
# Строки копятся в файле, а не в переменной: действия шага идут в подоболочке, и собранное ими
# не должно пропасть вместе с ней. Строка: ok|fail, название, подробности, номер узла, команда.

items_reset() { : > "$WORK/items"; }
one_cell() { local s="$*"; printf '%s' "${s//[[:cntrl:]]/ }"; }
add_ok() { printf 'ok\t%s\t%s\t%s\t\n' "$(one_cell "$1")" "$(one_cell "${2:-}")" "${3:-}" >> "$WORK/items"; }
add_bad() { printf 'fail\t%s\t%s\t%s\t\n' "$(one_cell "$1")" "$(one_cell "${2:-}")" "${3:-}" >> "$WORK/items"; }
# Строка пробного запуска: что было бы сделано и какой командой
add_plan() { printf 'ok\t%s\t%s\t%s\t%s\n' "$(one_cell "$1")" 'будет выполнено' "${2:-}" "$(one_cell "${3:-}")" >> "$WORK/items"; }
items_ok() { [ -s "$WORK/items" ] && ! grep -q '^fail' "$WORK/items"; }
# Первая неудача одной строкой — в итог шага
first_bad() {
    local name detail node
    IFS=$'\x1f' read -r _ name detail node _ < <(grep -m 1 '^fail' "$WORK/items" | tr '\t' '\037') || true
    [ -z "$node" ] || printf '%s: ' "${NODE_NAME[$node]}"
    printf '%s%s' "$name" "${detail:+ — $detail}"
}

# ---------- JSON ----------
json_str() {
    local s="$1"
    s="${s//\\/\\\\}"; s="${s//\"/\\\"}"; s="${s//$'\n'/\\n}"
    printf '"%s"' "${s//[[:cntrl:]]/ }"
}
json_or_null() { if [ -n "$1" ]; then json_str "$1"; else printf 'null'; fi; }

# Пустые поля: tab — «пробельный» разделитель для read, два подряд он склеил бы
each_item() { # <функция>: зовёт её с полями каждой строки
    local state name detail node command
    while IFS=$'\x1f' read -r state name detail node command; do
        "$1" "$state" "$name" "$detail" "$node" "$command"
    done < <(tr '\t' '\037' < "$WORK/items")
}
json_items() {
    local comma=""
    item_json() {
        printf '%s{"name":' "$comma"; json_str "$2"
        printf ',"ok":%s,"detail":' "$([ "$1" = ok ] && echo true || echo false)"; json_str "$3"
        printf ',"node":'; json_or_null "${4:+${NODE_NAME[$4]}}"
        printf '}'
        comma=,
    }
    printf '['; each_item item_json; printf ']'
}

# ---------- таблица ----------
# Дополнить пробелами до ширины: printf %-11s меряет русские буквы байтами
pad() { local gap=$(($2 - ${#1})); printf '%s%*s' "$1" "$((gap > 0 ? gap : 1))" ''; }
text_items() {
    item_text() {
        printf '  [%s] %s%s%s\n' "$([ "$1" = ok ] && echo ' да ' || echo 'НЕТ ')" "$(pad "${4:+${NODE_NAME[$4]}}" 11)" "$2" "${3:+ — $3}"
        [ -z "$5" ] || printf '         %s\n' "$5"
    }
    each_item item_text
}

# answer <шаг> <true|false> <итог или пусто>: ответ check, run и confirm
answer() {
    if [ "$TEXT" = yes ]; then
        load_step "$1"
        printf '%s: %s\n' "$STEP_TITLE" "$([ "$2" = true ] && echo 'порядок' || echo 'НЕТ')"
        text_items
        [ -z "$3" ] || printf '%s\n' "$3"
        return 0
    fi
    printf '{"id":'; json_str "$1"
    printf ',"ok":%s' "$2"
    [ -z "$3" ] || { printf ',"summary":'; json_str "$3"; }
    printf ',"items":'; json_items
    printf '}\n'
}

# Запуск невозможен: ошибка и код 2
die() {
    if [ "${TEXT:-no}" = yes ]; then printf 'Нельзя: %s\n' "$1" >&2; else printf '{"error":%s}\n' "$(json_str "$1")"; fi
    exit 2
}
