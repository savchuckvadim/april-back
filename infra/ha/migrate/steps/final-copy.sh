# shellcheck shell=bash disable=SC2034
STEP_TITLE='Свежая копия со старого прода'
STEP_WHAT='Узел с ночной копией забирает со старого сервера базу, файлы и настройки, а потом для пробы загружает базу во временную и считает в ней строки. Так же забирает и проверяет Redis: кэши, отметки, счётчики. Шаг долгий: файлов около 4 ГБ, базы — полтора.'
STEP_UNDO='Отменять нечего: старый прод только читают, рабочая база узлов не меняется.'
STEP_REPLACES_DATA=yes

step_check() {
    check_old_silent
    on_nodes "$COPY_NODE" 'Проверить, что копию можно снять' check-fetch
    check_redis_source
}
step_run() {
    jobs_on "$COPY_NODE" 'Забрать базу, файлы и настройки со старого сервера' 120 copy-fetch
    jobs_on "$COPY_NODE" 'Проверить копию: загрузить во временную базу и посчитать строки' 60 copy-prove "$(stopped_at)"
    if ! redis_off; then
        jobs_on "$COPY_NODE" 'Забрать Redis старого сервера' 30 redis-fetch
        jobs_on "$COPY_NODE" 'Проверить копию Redis: открыть во временном Redis и посчитать ключи' 30 redis-prove "$(stopped_at)"
    fi
}
step_verify() {
    check_proven_copy
    check_proven_redis
    check_old_silent
}
step_summary() {
    printf 'копия от %s МСК: таблиц %s, строк %s' "$(msk_time "$(node_val "$COPY_NODE" copy_time)")" \
        "$(node_val "$COPY_NODE" copy_tables)" "$(node_val "$COPY_NODE" copy_rows)"
    [ "$REDIS_COPY" = no ] || printf ', ключей Redis %s' "$(node_val "$COPY_NODE" redis_copy)"
}
