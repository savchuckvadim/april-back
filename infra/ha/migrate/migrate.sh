#!/usr/bin/env bash
# Переезд April со старого прода на три узла — по шагам, вперёд и назад. Порядок действий — README.md.
#
#   migrate.sh plan                            что за шаги
#   migrate.sh status                          где мы сейчас
#   migrate.sh check <шаг>                     можно ли выполнять (ничего не меняет)
#   migrate.sh run <шаг> --dry-run             показать, что было бы сделано
#   migrate.sh run <шаг> --yes [--again]       выполнить шаг и проверить результат
#   migrate.sh confirm <шаг> --yes --checked "<отметка>" [--checked …]
#   migrate.sh log <шаг> [--tail N]            журнал шага
#   migrate.sh rollback-start --yes            перейти на возврат к старому проду
#
# Ответ — один объект JSON (его читает пульт); с --text — таблица для человека.
# Код 0 — порядок, 1 — проверка или шаг не прошли, 2 — запустить нельзя.
# Настройки: /etc/april-migrate/migrate.env (образец — migrate.env.example).
set -euo pipefail
umask 077
HERE="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
. "$HERE/lib/common.sh"
. "$HERE/lib/settings.sh"
. "$HERE/lib/state.sh"
. "$HERE/lib/items.sh"
. "$HERE/lib/remote.sh"
. "$HERE/lib/guards.sh"
. "$HERE/lib/engine.sh"
. "$HERE/lib/views.sh"

TEXT=no; DRY=no; YES=no; AGAIN=no; TAIL=""; MARKS=(); WORDS=(); LOG=/dev/null; LOCK_DIR=""
while [ $# -gt 0 ]; do
    case "$1" in
        --text) TEXT=yes ;;
        --dry-run) DRY=yes ;;
        --yes) YES=yes ;;
        --again) AGAIN=yes ;;
        --checked) [ $# -ge 2 ] || die 'после отметки нет её текста'; MARKS+=("$2"); shift ;;
        --tail) [[ "${2:-}" =~ ^[0-9]{1,6}$ ]] || die 'сколько строк журнала показать — нужно число'; TAIL="$2"; shift ;;
        -*) die "неизвестный параметр: $1" ;;
        *) WORDS+=("$1") ;;
    esac
    shift
done
COMMAND="${WORDS[0]:-}"; STEP="${WORDS[1]:-}"

load_settings
WORK=$(mktemp -d)
finish() { rm -rf "$WORK"; [ -z "$LOCK_DIR" ] || rm -rf "$LOCK_DIR"; }
trap finish EXIT
items_reset
VERSION=$(scripts_version "$HERE")

# Журнал шага. Писать некуда (проверка без прав) — работаем без него
open_log() {
    if { mkdir -p "$STATE_DIR/steps" && : >> "$STATE_DIR/steps/$1.log"; } 2>/dev/null; then LOG="$STATE_DIR/steps/$1.log"; fi
}
words() { [ "${#WORDS[@]}" -eq "$1" ] || die 'не та команда: см. начало файла migrate.sh'; }
need_step() {
    words 2
    known_step "$STEP" || die "такого шага нет: $STEP"
    load_step "$STEP"
}
need_settings() { [ -z "$SETTINGS_ERROR" ] || die "настройки переезда: $SETTINGS_ERROR"; }
need_yes() { [ "$YES" = yes ] || die 'нужно явное подтверждение запуска'; }
[ "$ALWAYS_DRY" = false ] || DRY=yes
# Не прочитали состояние — не говорим «ничего не начато»
[ ! -d "$STATE_DIR" ] || { [ -r "$STATE_DIR" ] && [ -x "$STATE_DIR" ]; } || die 'состояние переезда закрыто от этого пользователя: запускать администратором'

case "$COMMAND" in
    plan) words 1; show_plan ;;
    status) words 1; show_status ;;
    log) need_step; show_log "$STEP" "$TAIL" ;;
    check)
        need_step; need_settings; DRY=no
        open_log "$STEP"
        log '######## проверка'
        rc=0; full_check "$STEP" || rc=1
        answer "$STEP" "$([ "$rc" = 0 ] && echo true || echo false)" ''
        exit "$rc" ;;
    run)
        need_step; need_settings
        if [ "$DRY" = yes ]; then
            [ "$STEP_KIND" = auto ] || die 'этот шаг делает человек: его подтверждают, а не запускают'
            dry_run "$STEP"
            exit 0
        fi
        need_yes
        launch "$STEP" "$AGAIN" ;;
    confirm)
        need_step; need_settings
        if [ "$DRY" = yes ]; then dry_run "$STEP"; exit 0; fi
        need_yes
        confirm "$STEP" "$AGAIN" ${MARKS[@]+"${MARKS[@]}"} ;;
    rollback-start)
        words 1; need_settings
        [ "$DRY" = no ] || die 'в пробном режиме возврат не начинается'
        need_yes
        rollback_start ;;
    __work) # внутри службы, зовёт run
        [ "$DRY" = no ] || die 'пробный режим'
        STEP="${WORDS[1]}"; load_step "$STEP"
        work "$STEP" "${WORDS[2]}" "${WORDS[3]}" ;;
    *) die 'не та команда: см. начало файла migrate.sh' ;;
esac
