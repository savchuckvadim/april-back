# shellcheck shell=bash
# Безопасность сервера: сами требования и проверка — в infra/ha/node/security.sh, здесь только перевод
# её ответа в строки для человека. Ничего не меняет.
#   check_security        отказ по любому пункту — отказ проверки (до переезда: есть время исправить)
#   check_security soft   отказы видны, но шаг не останавливают: в день переезда упавший fail2ban
#                         не должен мешать включить узел или вернуть прежний сервер

check_security() {
    local script="$HERE/../node/security.sh" name='Проверка безопасности сервера' answer rc=0 state item detail failed=no
    local soft="${1:-}"
    if [ ! -f "$script" ]; then bad "$name" 'нет скрипта — разложить свежие файлы на узел'; return 0; fi
    answer=$(SECURITY_ROOT="$ROOT" bash "$script" check --tsv) || rc=$?
    while IFS=$'\t' read -r state item detail; do
        case "$state" in
            ok) ok "$item" "$detail" ;;
            warn) ok "$item" "внимание: $detail" ;;
            fail) failed=yes
                if [ "$soft" = soft ]; then ok "$item" "внимание, не выполнено: $detail"; else bad "$item" "$detail"; fi ;;
        esac
    done <<<"$answer"
    # Пустой ответ или код не ноль без единого отказа — проверка оборвалась: молчание не должно сойти за «всё верно»
    if [ -z "$answer" ] || { [ "$rc" != 0 ] && [ "$failed" = no ]; }; then bad "$name" 'оборвалась, причина — в журнале шага'; fi
}
