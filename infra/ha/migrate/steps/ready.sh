# shellcheck shell=bash disable=SC2034
STEP_TITLE='Готовность узлов'
STEP_WHAT='Только проверки: база, Redis, приложения и их версии, место на дисках, сертификаты, безопасность серверов, выход в интернет закрыт, почтовый сервер и источник карты порталов отвечают узлам, ночная копия настроена, старый прод виден, а его Redis можно скопировать. Ничего не меняется.'
STEP_UNDO='Отменять нечего: шаг ничего не меняет.'
STEP_ONLY_CHECK=yes
STEP_REPLACES_DATA=yes # после включения узлов повторять незачем: проверяет режим ожидания

step_check() {
    local asked
    check_old_answers remember
    asked=$(now_epoch)
    on_all 'Проверить узел' check-ready "$MIN_FREE_GB"
    check_mail_on_nodes node
    check_portal_on_nodes node
    check_clocks "$asked"
    same_everywhere images 'На всех узлах одни и те же версии приложений'
    same_everywhere primary 'Узлы согласны, какая база главная'
    same_everywhere redis_master 'Узлы согласны, какой Redis главный'
    same_everywhere files_sum 'На всех узлах одни и те же файлы'
    on_nodes "$COPY_NODE" 'Проверить ночную копию' check-copy
    check_redis_source # прежний скрипт выгрузки на старом сервере должен быть виден за дни до переезда
    check_redis_foreign
    check_dns_stay # опечатка в именах тоже должна быть видна заранее
}
step_summary() { printf 'все узлы готовы, версия приложений %s' "$(node_val "$COPY_NODE" version)"; }
