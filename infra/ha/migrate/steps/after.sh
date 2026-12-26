# shellcheck shell=bash disable=SC2034
STEP_TITLE='После переезда'
STEP_WHAT='Ночная копия теперь снимается с узла, а не со старого прода: источник переключается, снимается первая копия, она уходит в облако и для пробы восстанавливается. Шаг долгий.'
STEP_UNDO='Источник копии возвращает шаг «Узлы в ожидание» на пути назад.'

step_check() {
    local clock
    on_all 'Проверить узел' check-active
    on_nodes "$COPY_NODE" 'Проверить, что копия с узла подготовлена' check-own-copy
    clock=$(TZ=UTC printf '%(%H%M)T' "$(($(now_epoch) + 10800))")
    if [ "$((10#$clock))" -ge 730 ] && [ "$((10#$clock))" -lt 830 ]; then
        add_bad 'Не утренние часы нагрузки' 'с 7:30 до 8:30 узлы заняты отчётами — начать позже'
    else
        add_ok 'Не утренние часы нагрузки'
    fi
}
step_run() {
    on_nodes "$COPY_NODE" 'Снимать ночную копию с самого узла' copy-source own
    jobs_on "$COPY_NODE" 'Снять первую копию, отправить в облако, проверить восстановление' 240 copy-own
}
step_verify() { on_nodes "$COPY_NODE" 'Проверить копию' check-first-copy; }
step_summary() { printf 'ночная копия снимается с узла, первая снята и проверена'; }
