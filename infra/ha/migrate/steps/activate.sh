# shellcheck shell=bash disable=SC2034
STEP_TITLE='Рабочий режим'
STEP_NO_RETURN=true
STEP_WHAT='Все три узла становятся рабочими: открывается выход в интернет, приложения запускаются и начинают работать с порталами клиентов. Проверяется, что расписание и строгие очереди взял ровно один узел.'
STEP_UNDO='Просто отменить нельзя: узлы обновляют доступы к порталам и записывают новые данные. Вернуться можно только с переносом этих данных на старый прод — шаги «назад».'

step_check() {
    local asked turn
    check_old_silent
    turn=$([ -n "$(fact activate_started)" ] && echo again || echo first)
    asked=$(now_epoch)
    on_all 'Проверить узел' check-switch 10 "$turn"
    check_clocks "$asked"
    same_everywhere primary 'Узлы согласны, какая база главная'
    same_everywhere redis_master 'Узлы согласны, какой Redis главный'
    [ "$turn" = again ] || on_all 'Проверить, что приложения узла стоят' check-stopped
}
step_run() {
    # Дальше возврата без переноса данных нет: сначала последний взгляд на старый прод, потом отметка
    if ! dry; then
        check_old_silent
        [ -n "$(fact activate_started)" ] || set_fact activate_started "$(now_epoch)"
    fi
    on_all 'Включить рабочий режим в настройках узла' role active
    on_all 'Открыть приложениям выход в интернет' egress open
    jobs_on "$(work_nodes)" 'Запустить приложения' 60 apps-start
}
step_verify() {
    on_all 'Проверить узел' check-active
    same_everywhere images 'На всех узлах одни и те же версии приложений'
    on_nodes "$COPY_NODE" 'Проверить, кто взял расписание и строгие очереди' owners "$STRICT_QUEUES" 180
}
step_summary() { printf 'три узла в рабочем режиме с %s МСК' "$(msk_time "$(fact activate_started)")"; }
