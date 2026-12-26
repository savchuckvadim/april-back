# shellcheck shell=bash disable=SC2034
STEP_TITLE='Запустить старый прод'
STEP_KIND=manual
STEP_WHAT='Владелец запускает приложения на старом сервере и убеждается, что данные на месте.'
STEP_UNDO='Остановить приложения на старом сервере.'
STEP_CONFIRM=('Старый прод запущен: страницы открываются, последние данные на месте')

step_check() {
    off_nodes
    # Узлы работали — приложения на них должны стоять. Не работали — достаточно режима ожидания
    if [ -n "$(fact activate_started)" ]; then on_all 'Проверить, что узел стоит' check-stopped; else on_all 'Проверить, что узел не рабочий' check-idle; fi
    check_old_answers
}
step_summary() { printf 'старый прод снова работает'; }
