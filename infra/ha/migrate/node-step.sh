#!/usr/bin/env bash
# Одно действие переезда на ЭТОМ узле. Зовёт migrate.sh по ssh; человеку нужен только он (README.md).
# Лежит на узле в /opt/april/back/infra/ha/migrate, кладёт его туда infra/ha/provision.sh.
#
#   node-step.sh [--for <номер узла>] [--version <отпечаток>] <действие> [аргументы]
#
# --for и --version: узел с другим номером или другими скриптами отказывает до любого действия.
# Действия и вид каждого аргумента — только из списка ниже. Поэтому скрипт годится принудительной
# командой ключа ssh: command="/opt/april/back/infra/ha/migrate/node-step.sh",restrict ssh-ed25519 …
# Ключ с таким доступом может остановить узел и заменить его базу — беречь как root.
set -euo pipefail
umask 077
HERE="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
. "$HERE/lib/common.sh"
. "$HERE/node/common.sh"
. "$HERE/node/db.sh"
. "$HERE/node/redis-move.sh"
. "$HERE/node/redis.sh"
. "$HERE/node/apps.sh"
. "$HERE/node/files.sh"
. "$HERE/node/copy.sh"
. "$HERE/node/web.sh"
. "$HERE/node/security.sh"
. "$HERE/node/mail.sh"
. "$HERE/node/portal.sh"
. "$HERE/node/jobs.sh"

if [ -n "${SSH_ORIGINAL_COMMAND:-}" ]; then
    # Принудительная команда: слова из безопасных знаков, без кавычек и подстановок
    [[ "$SSH_ORIGINAL_COMMAND" =~ ^[A-Za-z0-9\ ._:,/=-]+$ ]] || { echo 'недопустимая команда' >&2; exit 2; }
    read -r -a ARGS <<<"$SSH_ORIGINAL_COMMAND"
    case "${ARGS[0]}" in node-step.sh|*/node-step.sh) ARGS=("${ARGS[@]:1}") ;; esac
    [ "${ARGS[0]:-}" != __job ] || { echo 'недопустимая команда' >&2; exit 2; }
    # Дальше переменная не нужна и вредна: выгрузка копии (backup-export.sh) сама работает принудительной
    # командой и прочла бы в ней чужую команду вместо своей части — проверка копии ложно отвечала «нет»
    unset SSH_ORIGINAL_COMMAND
else
    ARGS=("$@")
fi

if [ "${ARGS[0]:-}" = __job ]; then job_main "${ARGS[@]:1}"; exit 0; fi

while :; do
    case "${ARGS[0]:-}" in
        --for)
            [ "$(sed -n 's/^node=//p' "$ROOT/etc/april/node" 2>/dev/null || true)" = "${ARGS[1]:-}" ] ||
                refuse 'Это тот самый узел' 'номер узла не совпал с настройками переезда — ничего не сделано' ;;
        --version)
            [ "$(scripts_version "$HERE")" = "${ARGS[1]:-}" ] ||
                refuse 'Скрипты переезда на узле той же версии' 'другая версия — разложить свежие файлы на узел, ничего не сделано' ;;
        *) break ;;
    esac
    ARGS=("${ARGS[@]:2}")
done
ACTION="${ARGS[0]:-}"
ARGS=("${ARGS[@]:1}")

wrong() { echo "действие «$ACTION»: $1" >&2; exit 2; }
# takes <вид аргумента>… — столько аргументов и ровно такого вида
takes() {
    local i=0 kind
    [ "${#ARGS[@]}" -eq "$#" ] || wrong 'не то число аргументов'
    for kind in "$@"; do
        [[ "${ARGS[$i]}" =~ ^($kind)$ ]] || wrong 'недопустимый аргумент'
        i=$((i + 1))
    done
}
TIME='[0-9]{9,11}'; NUM='[0-9]{1,5}'; COUNT='[0-9]{1,9}'; NODE_IP='10\.10\.0\.[1-9]'; NAMES='[a-z0-9.,-]+'; RUN='[0-9A-Za-z-]{1,40}'
JOB='copy-fetch|copy-prove|redis-fetch|redis-prove|db-load|redis-load|files-place|apps-start|copy-own|back-export'
changes() { # действие меняет узел
    [ "$(id -u)" = 0 ] || [ -n "$ROOT" ] || refuse 'Права на узле' 'нужен вход администратором'
    mkdir -p "$STATE"
}

check_place() { # <ГБ>
    local free tool missing=''
    val epoch "$(now_epoch)"
    free=$(free_gb)
    if [ "$free" -ge "$1" ]; then ok 'Место на диске' "свободно $free ГБ"; else bad 'Место на диске' "свободно $free ГБ, нужно $1"; fi
    if deploy_running; then bad 'Выкладка на узле не идёт' 'идёт — подождать конца'; else ok 'Выкладка на узле не идёт'; fi
    # Проба 30.12.2026: на одном узле не было rsync, и загрузка оборвалась уже после замены базы
    for tool in rsync flock curl gzip tar sha256sum perl; do command -v "$tool" >/dev/null || missing="$missing $tool"; done
    if [ -z "$missing" ]; then ok 'Программы для переезда установлены'; else bad 'Программы для переезда установлены' "не хватает:$missing"; fi
}

case "$ACTION" in
    # ---------- только чтение ----------
    check-ready)   takes "$NUM"; check_place "${ARGS[0]}"; check_db; check_redis; check_files; check_web
                   check_apps standby; check_fronts; check_egress closed; check_never_active; check_cluster_rules; check_leftover_jobs; check_security ;;
    check-load)    takes "$NUM"; check_place "${ARGS[0]}"; check_db; check_files; check_idle fresh ;;
    check-switch)  takes "$NUM" 'first|again'; check_place "${ARGS[0]}"; check_db; check_redis; check_files; check_web; check_cluster_rules
                   [ "${ARGS[1]}" = again ] || { check_idle fresh; check_leftover_jobs; } ;;
    check-active)  takes; check_apps active; check_egress open; check_fronts; check_db; check_redis; check_files; check_security soft ;;
    check-security) takes; check_security ;;
    check-sites)   takes; check_sites ;;
    check-mail)    takes 'node|apps'; check_mail "${ARGS[0]}" ;;
    check-portal)  takes 'node|apps'; check_portal_source "${ARGS[0]}" ;;
    check-link)    takes; ok 'Узел на связи' ;;
    check-idle)    takes; check_idle any ;;
    check-stopped) takes; check_idle any; check_apps_stopped ;;
    check-quiet)   takes "$NODE_IP"; check_db_quiet "${ARGS[0]}" ;;
    check-loaded)  takes; act_check_loaded ;;
    check-files)   takes; check_files ;;
    check-copy)    takes; check_copy_ready; check_own_copy_ready ;;
    check-fetch)   takes; check_fetch ;;
    check-proven)  takes "$TIME"; check_copy_proven "${ARGS[0]}" ;;
    check-redis-source) takes; check_redis_source ;;
    check-redis-foreign) takes; check_redis_foreign ;;
    check-redis-proven) takes "$TIME"; check_redis_proven "${ARGS[0]}" ;;
    check-redis-loaded) takes "$TIME"; check_redis_loaded "${ARGS[0]}" ;;
    check-redis-keys) takes "$COUNT" "$COUNT"; check_redis_keys "${ARGS[@]}" ;;
    check-own-copy) takes; check_own_copy_ready
                   if copy_busy; then bad 'Ночное задание не мешает' 'копия снимается прямо сейчас — подождать конца'; else ok 'Ночное задание не мешает'; fi ;;
    check-first-copy) takes; check_first_copy ;;
    check-back-copy) takes; check_back_copy ;;
    copy-counts)   takes; act_copy_counts ;;
    count-rows)    takes; act_count_rows ;;
    db-position)   takes; act_db_position ;;
    db-wait)       takes '[0-9A-Za-z:,_-]+' "$NUM"; act_db_wait "${ARGS[@]}" ;;
    primary)       takes; open_db; val primary "$(db_query "SELECT member_host FROM performance_schema.replication_group_members WHERE member_role = 'PRIMARY'")" ;;
    expected-files) takes; act_expected_files ;;
    placed-files)  takes; act_placed_files ;;
    owners)        takes "$NUM" "$NUM"; act_owners "${ARGS[@]}" ;;
    probe-old)     takes '[0-9.,]+' "$NAMES" "$NAMES"; probe_old "${ARGS[@]}" ;;
    dns)           takes '[0-9a-f.:,]+' "$NAMES"; act_dns "${ARGS[@]}" ;;
    job)           takes "$JOB"; act_job "${ARGS[0]}" ;;
    # ---------- меняют узел ----------
    apps-stop)     takes; changes; act_apps_stop ;;
    role)          takes 'standby|active'; changes; act_role "${ARGS[0]}" ;;
    egress)        takes 'open|close'; changes; act_egress "${ARGS[0]}" ;;
    files-scan)    takes; changes; act_files_scan ;;
    keys-export)   takes; act_keys_export ;;
    keys-import)   takes; changes; act_keys_import ;;
    settings-export) takes; changes; act_settings_export ;;
    settings-import) takes; changes; act_settings_import ;;
    copy-source)   takes 'own|old'; changes; act_copy_source "${ARGS[0]}" ;;
    job-start)
        case "${ARGS[0]:-}" in
            copy-prove|redis-prove|redis-load) takes "$JOB" "$RUN" "$TIME" ;;
            db-load)    takes "$JOB" "$RUN" "$TIME" "$NODE_IP" ;;
            *)          takes "$JOB" "$RUN" ;;
        esac
        changes; job_start "${ARGS[@]}" ;;
    *) ACTION="${ACTION:-пусто}"; wrong 'такого действия нет' ;;
esac
exit "$FAILED"
