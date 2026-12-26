# shellcheck shell=bash disable=SC2034
STEP_TITLE='Вернуть DNS'
STEP_KIND=manual
STEP_WHAT='Владелец направляет имена сайтов обратно на старый сервер. Проверка спрашивает внешние серверы DNS.'
STEP_UNDO='Снова направить имена на узлы — только после нового переезда.'
STEP_CONFIRM=('Имена сайтов направлены на старый сервер')

step_check() {
    check_dns "$OLD_DNS_ADDRESSES" 'Имена сайтов показывают на старый сервер'
    check_old_answers
}
step_summary() { printf 'имена сайтов снова показывают на старый сервер'; }
