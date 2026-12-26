# shellcheck shell=bash disable=SC2034
STEP_TITLE='Свежая копия со старого прода'
STEP_WHAT='Узел с ночной копией забирает со старого сервера базу, файлы и настройки, а потом для пробы загружает базу во временную и считает в ней строки. Шаг долгий: файлов около 4 ГБ, базы — полтора.'
STEP_UNDO='Отменять нечего: старый прод только читают, рабочая база узлов не меняется.'
STEP_REPLACES_DATA=yes

step_check() {
    check_old_silent
    on_nodes "$COPY_NODE" 'Проверить, что копию можно снять' check-fetch
}
step_run() {
    jobs_on "$COPY_NODE" 'Забрать базу, файлы и настройки со старого сервера' 120 copy-fetch
    jobs_on "$COPY_NODE" 'Проверить копию: загрузить во временную базу и посчитать строки' 60 copy-prove "$(stopped_at)"
}
step_verify() {
    check_proven_copy
    check_old_silent
}
step_summary() {
    printf 'копия от %s МСК: таблиц %s, строк %s' "$(msk_time "$(node_val "$COPY_NODE" copy_time)")" \
        "$(node_val "$COPY_NODE" copy_tables)" "$(node_val "$COPY_NODE" copy_rows)"
}
