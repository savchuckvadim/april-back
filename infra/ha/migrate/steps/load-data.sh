# shellcheck shell=bash disable=SC2034
STEP_TITLE='Загрузить базу и файлы на узлы'
STEP_WHAT='Приложения на узлах останавливаются, база узлов заменяется свежей копией, содержимое Redis узлов — содержимым Redis старого прода без очередей и кэша карт порталов, раскладываются файлы, ключи и настройки. Затем число строк в каждой таблице и число ключей Redis сверяются с копией на всех трёх узлах.'
STEP_UNDO='Отменять не нужно: узлы ещё не рабочие, шаг можно повторить. Старый прод не тронут.'
STEP_REPLACES_DATA=yes

step_check() {
    check_old_silent
    on_all 'Проверить узел' check-load "$MIN_FREE_GB"
    check_proven_copy
    check_proven_redis
    check_redis_foreign # отказ нужен здесь, до замены базы: в самой загрузке Redis он пришёл бы слишком поздно
}
step_run() {
    local others="" n
    for n in $(work_nodes); do [ "$n" = "$COPY_NODE" ] || others="$others $n"; done
    on_all 'Остановить приложения узла' apps-stop
    if dry; then PRIMARY='<главный>'; else ask_primary; fi
    on_nodes "$COPY_NODE" 'Убедиться, что в базу никто не пишет' check-quiet "$PRIMARY"
    # Последний взгляд перед заменой базы: проверка в начале шага была несколько минут назад
    dry || check_old_silent
    jobs_on "$COPY_NODE" 'Заменить базу узлов свежей копией (через главный узел)' 90 db-load "$(stopped_at)" "$PRIMARY"
    if ! redis_off; then
        # Загрузка базы шла долго: запущенное за это время приложение писало бы в Redis рядом с копией
        on_all 'Убедиться, что приложения всё ещё стоят' check-stopped
        jobs_on "$COPY_NODE" 'Заменить содержимое Redis узлов копией (через главный Redis)' 30 redis-load "$(stopped_at)"
    fi
    send_between "$COPY_NODE" "$(work_nodes)" 'Разложить настройки приложений' settings-export settings-import
    jobs_on "$COPY_NODE" 'Разложить файлы' 60 files-place
    send_between "$COPY_NODE" "${others# }" 'Разложить ключи приложений' keys-export keys-import
    on_all 'Перечитать общую папку файлов' files-scan
    dry || wait_files 60
}
step_verify() {
    local n position
    ask_primary || return
    ask "${PRIMARY##*.}" db-position || return
    position=$(node_val "${PRIMARY##*.}" position)
    # Пока узел применяет записанное, считать на нём строки рано. Медленному диску даём до часа
    on_all 'Дождаться, пока все узлы применят загруженное' db-wait "$position" 3600 || return
    phase 'Сверить строки каждой таблицы с копией'
    compare_rows
    on_all 'Проверить загруженную базу' check-loaded
    check_loaded_redis
    compare_settings
    on_all 'Проверить общую папку файлов' check-files
    same_everywhere files_sum 'На всех узлах одни и те же файлы'
    on_all 'Проверить, что приложения ещё стоят' check-stopped
}
step_summary() {
    printf 'на трёх узлах копия от %s МСК: %s' "$(msk_time "$(node_val "$COPY_NODE" copy_time)")" "$(rows_words "$WORK/expected.rows")"
}
