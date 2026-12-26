#!/usr/bin/env bash
# Управление зеркалом прода (бэк + фронт). Настройки — /etc/april-mirror/mirror.env.
#
#   mirror.sh fetch      забрать копию с прода в архив restic (база, файлы, настройки)
#   mirror.sh offsite    отправить архив во второй архив вне серверов — бакет Яндекса (offsite.env)
#   mirror.sh verify     проба восстановления: последняя копия базы во временной MySQL, итог в Telegram
#   mirror.sh restore    развернуть последнюю копию: настройки, keys/storage, база
#   mirror.sh up         поднять бэк и фронт (APP_ROLE из mirror.env, обычно standby)
#   mirror.sh check      health всех приложений и фронтов
#   mirror.sh down       остановить приложения (MySQL остаётся)
#   mirror.sh nightly    fetch → offsite → restore → up → check → down, итог в Telegram
#   mirror.sh activate --yes [--force]   АВАРИЯ: зеркало становится продом
#   mirror.sh certs      после переключения DNS: сертификаты Let's Encrypt
#   mirror.sh standby    вернуть режим ожидания
#   mirror.sh status
#   mirror.sh notify [текст]   проверить, что итог доходит до Telegram
#
# MIRROR_MODE=backup-only в mirror.env — зеркало с сервера снято (он стал узлом кластера):
# ночной цикл только забирает копию с прода в архив и отправляет её в бакет, без восстановления
# и запуска приложений; restore, up, down, check, activate, certs и standby в этом режиме отказывают.
# PROD_SSH=local там же — копия снимается с самого узла, а не с прода (infra/ha/backup/README.md).
set -Eeuo pipefail

CONF=/etc/april-mirror/mirror.env
DB_ENV=/etc/april-mirror/db.env
KIT=/opt/april-mirror/kit
# shellcheck disable=SC1090
set -a; source "$CONF"; [ -f "$DB_ENV" ] && source "$DB_ENV"; set +a

BACK_DIR="${BACK_DIR:-/opt/april-mirror/back}"
FRONT_DIR="${FRONT_DIR:-/opt/april-mirror/front}"
NGINX_PROD_DIR=/opt/april-mirror/nginx-prod
STATE_DIR=/var/lib/april-mirror
export RESTIC_REPOSITORY="${RESTIC_REPOSITORY:-$STATE_DIR/restic}" RESTIC_PASSWORD_FILE
MIRROR_MODE="${MIRROR_MODE:-full}"

log() { echo "$(date '+%F %T') mirror: $*"; }
die() { log "ОШИБКА: $*"; exit 1; }

# Итог в Telegram. Бот и чат — из mirror.env, а если там пусто — из прод-.env, который
# каждую ночь приезжает с копией (TELEGRAM_BOT_TOKEN, TELEGRAM_ADMIN_CHAT_ID). Идёт с хоста
# напрямую; если Telegram закроют — TELEGRAM_API_BASE и TELEGRAM_PROXY_TOKEN в mirror.env
# (прокси приложений: https://<прокси>/p/api.telegram.org, токен из админки).
notify() {
    if [ -z "${TELEGRAM_BOT_TOKEN:-}" ] && [ -f "$BACK_DIR/.env" ]; then
        TELEGRAM_BOT_TOKEN=$(env_value "$BACK_DIR/.env" TELEGRAM_BOT_TOKEN)
    fi
    if [ -z "${TELEGRAM_CHAT_ID:-}" ] && [ -f "$BACK_DIR/.env" ]; then
        TELEGRAM_CHAT_ID=$(env_value "$BACK_DIR/.env" TELEGRAM_ADMIN_CHAT_ID)
    fi
    [ -n "${TELEGRAM_BOT_TOKEN:-}" ] && [ -n "${TELEGRAM_CHAT_ID:-}" ] || return 0
    local base="${TELEGRAM_API_BASE:-https://api.telegram.org}" hdr=()
    [ -n "${TELEGRAM_PROXY_TOKEN:-}" ] && hdr=(-H "X-Egress-Token: ${TELEGRAM_PROXY_TOKEN}")
    curl -sS -m 20 -o /dev/null "${hdr[@]}" "${base}/bot${TELEGRAM_BOT_TOKEN}/sendMessage" \
        --data-urlencode "chat_id=${TELEGRAM_CHAT_ID}" --data-urlencode "text=$1" || true
}

back_compose() {
    local envs=(--env-file "$BACK_DIR/infra/compose/ports.env" --env-file "$CONF")
    [ -f "$DB_ENV" ] && envs+=(--env-file "$DB_ENV")
    docker compose -p april-back --project-directory "$BACK_DIR/infra/compose" "${envs[@]}" \
        -f "$BACK_DIR/infra/compose/docker-compose.prod.yml" -f "$KIT/stack/docker-compose.mirror.yml" "$@"
}
front_compose() {
    docker compose -p april-front --project-directory "$FRONT_DIR" --env-file "$FRONT_DIR/.env" \
        -f "$FRONT_DIR/docker-compose.prod.yml" "$@"
}

# ---------- копия ----------
cmd_fetch() {
    BACKUP_PULL_ENV="$CONF" BACKUP_HOST_TAG=mirror "$KIT/backup/backup-pull.sh"
}

# Второй архив вне наших серверов (бакет Яндекса, backup-offsite.sh). Нет offsite.env — шаг пропускается.
# Сбой отправки ночной цикл не роняет: копия с прода уже в местном архиве, а итог в Telegram
# скажет, что до бакета она не дошла.
OFFSITE_ENV=/etc/april-mirror/offsite.env
OFFSITE_SUMMARY="$STATE_DIR/offsite-last"
OFFSITE_RESULT="" OFFSITE_OK=1
cmd_offsite() {
    if [ ! -f "$OFFSITE_ENV" ]; then OFFSITE_RESULT="в бакет не отправляется (нет $OFFSITE_ENV)"; log "$OFFSITE_RESULT"; return 0; fi
    if BACKUP_OFFSITE_ENV="$OFFSITE_ENV" OFFSITE_SUMMARY_FILE="$OFFSITE_SUMMARY" "$KIT/backup/backup-offsite.sh"; then
        OFFSITE_RESULT="Яндекс: $(cat "$OFFSITE_SUMMARY" 2>/dev/null || echo итога нет)"
    else
        OFFSITE_OK=0
        OFFSITE_RESULT="⚠️ в бакет Яндекса не ушла: $(cat "$OFFSITE_SUMMARY" 2>/dev/null || echo смотри журнал)"
    fi
    log "$OFFSITE_RESULT"
    [ "$OFFSITE_OK" = 1 ]
}

# Проба восстановления (backup-verify.sh). Приложения и живую базу не трогает, поэтому работает
# и при MIRROR_MODE=backup-only. Запускать раз в неделю, таймер — в infra/ha/backup/README.md.
VERIFY_SUMMARY="$STATE_DIR/verify-last"
cmd_verify() {
    local ok=1 text
    rm -f "$VERIFY_SUMMARY"
    BACKUP_PULL_ENV="$CONF" VERIFY_SUMMARY_FILE="$VERIFY_SUMMARY" "$KIT/backup/backup-verify.sh" || ok=0
    text=$(cat "$VERIFY_SUMMARY" 2>/dev/null || echo "итога нет")
    if [ "$ok" = 1 ]; then notify "✅ Проба восстановления: $text"; return 0; fi
    notify "❌ Проба восстановления: $text. Журнал: /var/log/april-mirror.log"
    return 1
}

# Значение переменной из .env-файла (без кавычек).
# .env с прода может быть с CRLF (правился в Windows): без tr -d '\r' порт приходит как «5037\r» и curl не соединяется.
env_value() { tr -d '\r' < "$1" | grep -E "^$2=" | tail -n1 | cut -d= -f2- | sed -e 's/^["'\'']//' -e 's/["'\'']$//'; }

# Время последней копии базы в архиве (как его пишет restic)
latest_db_time() { restic snapshots latest --tag db --json | grep -o '"time":"[^"]*"' | head -n1 | cut -d'"' -f4; }

cmd_restore() {
    local tmp="$STATE_DIR/restore/$(date +%Y%m%d-%H%M%S)"
    rm -rf "$STATE_DIR/restore/"*
    mkdir -p "$tmp/config" "$tmp/files"

    log "настройки"
    restic dump latest --tag config /config.tar.gz | tar -xz -C "$tmp/config"
    install -d -m 700 "$BACK_DIR/apps" "$FRONT_DIR/apps" "$NGINX_PROD_DIR"
    cp -a "$tmp/config/back/.env" "$BACK_DIR/.env"
    cp -a "$tmp/config/back/infra/compose/ports.env" "$BACK_DIR/infra/compose/ports.env"
    [ -d "$tmp/config/back/apps" ] && cp -a "$tmp/config/back/apps/." "$BACK_DIR/apps/"
    [ -f "$tmp/config/front/.env" ] && cp -a "$tmp/config/front/.env" "$FRONT_DIR/.env"
    [ -d "$tmp/config/front/apps" ] && cp -a "$tmp/config/front/apps/." "$FRONT_DIR/apps/"
    [ -d "$tmp/config/nginx" ] && rsync -a --delete "$tmp/config/nginx/" "$NGINX_PROD_DIR/"

    log "keys/ и storage/"
    restic dump latest --tag files /files.tar | tar -x -C "$tmp/files"
    for d in keys storage; do
        [ -d "$tmp/files/$d" ] && rsync -a --delete "$tmp/files/$d/" "$BACK_DIR/$d/"
    done

    log "база"
    local url db
    url=$(env_value "$BACK_DIR/.env" DATABASE_URL)
    db="${url##*/}"; db="${db%%\?*}"
    [ -n "$db" ] || die "не удалось взять имя базы из DATABASE_URL"
    printf 'MIRROR_DATABASE_URL=mysql://root:%s@mysql:3306/%s\n' "$MIRROR_MYSQL_ROOT_PASSWORD" "$db" > "$DB_ENV"
    chmod 600 "$DB_ENV"
    # shellcheck disable=SC1090
    set -a; source "$DB_ENV"; set +a
    back_compose stop >/dev/null 2>&1 || true
    back_compose up -d --wait mysql
    docker exec -e MYSQL_PWD="$MIRROR_MYSQL_ROOT_PASSWORD" mirror-mysql \
        mysql -uroot -e "DROP DATABASE IF EXISTS \`$db\`"
    restic dump latest --tag db /mysql.sql \
        | docker exec -i -e MYSQL_PWD="$MIRROR_MYSQL_ROOT_PASSWORD" mirror-mysql mysql -uroot
    local tables
    tables=$(docker exec -e MYSQL_PWD="$MIRROR_MYSQL_ROOT_PASSWORD" mirror-mysql mysql -uroot -N -e \
        "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='$db'")
    [ "${tables:-0}" -gt 0 ] || die "после восстановления в базе $db нет таблиц"
    latest_db_time > "$STATE_DIR/last-restore"
    rm -rf "$tmp"
    log "восстановлено: база $db, таблиц $tables, копия от $(cat "$STATE_DIR/last-restore")"
}

# ---------- приложения ----------
# Связь с ghcr.io из России рвётся посреди слоя — качаем по двое и с повторами.
# Не вышло за 4 попытки — запускаем с тем, что уже на диске (--pull never).
pull_with_retries() {
    local what="$1"; shift
    for attempt in 1 2 3 4; do
        COMPOSE_PARALLEL_LIMIT=2 "$@" pull -q && return 0
        log "образы $what: попытка $attempt не удалась, жду 30 с"; sleep 30
    done
    log "образы $what не обновились — беру те, что на диске"
}

# up — с обновлением образов (ночной цикл); up --offline — только то, что на диске (авария:
# GitHub может быть недоступен, ждать его нельзя).
cmd_up() {
    local offline=0
    [ "${1:-}" = --offline ] && offline=1
    log "бэк: APP_ROLE=${APP_ROLE:-standby}"
    [ "$offline" = 1 ] || pull_with_retries бэка back_compose
    back_compose up -d --pull never --remove-orphans
    log "фронт"
    [ "$offline" = 1 ] || pull_with_retries фронта front_compose
    front_compose up -d --pull never --remove-orphans
}

cmd_down() {
    front_compose down 2>/dev/null || true
    back_compose stop 2>/dev/null || true
    back_compose up -d mysql >/dev/null
}

# Health бэка по host-портам из ports.env, фронта — по PORT_* из .env фронта.
cmd_check() {
    local deadline bad=() name port code
    local targets=()
    while IFS='=' read -r name port; do
        case "$name" in REDIS_*|GOTENBERG_*|DB_*|CLICKHOUSE_*|PROMETHEUS_*|GRAFANA_*) continue ;; esac
        targets+=("back:${name%_HOST_PORT}:$port:/api/health")
    done < <(tr -d '\r' < "$BACK_DIR/infra/compose/ports.env" | grep -E '^[A-Z_]+_HOST_PORT=[0-9]+')
    # Только фронты, которые есть в compose: в .env прода остаются порты выведенных (alfa).
    local services
    services=$(front_compose config --services 2>/dev/null || true)
    while IFS='=' read -r name port; do
        local svc="front-$(echo "${name#PORT_}" | tr 'A-Z_' 'a-z-')"
        grep -qx "$svc" <<< "$services" || continue
        targets+=("front:${name#PORT_}:$port:/")
    done < <(tr -d '\r' < "$FRONT_DIR/.env" 2>/dev/null | grep -E '^PORT_[A-Z_]+=[0-9]+' || true)
    for t in "${targets[@]}"; do
        IFS=: read -r _ name port path <<< "$t"
        # Своё ожидание на каждое приложение: упавшее не съедает время остальных.
        deadline=$(( $(date +%s) + ${CHECK_TIMEOUT:-180} ))
        until code=$(curl -s -o /dev/null -m 5 -w '%{http_code}' "http://127.0.0.1:$port$path"); [ "$code" != 000 ] || [ "$(date +%s)" -gt "$deadline" ]; do sleep 5; done
        case "$t" in back:*) [ "$code" = 200 ] || bad+=("$name ($code)") ;; *) [ "$code" != 000 ] || bad+=("фронт $name") ;; esac
    done
    if [ ${#bad[@]} -gt 0 ]; then log "не отвечают: ${bad[*]}"; CHECK_RESULT="не отвечают: ${bad[*]}"; return 1; fi
    CHECK_RESULT="все ${#targets[@]} отвечают"; log "$CHECK_RESULT"
}

cmd_nightly() {
    local started step
    started=$(date +%s)
    trap 'notify "❌ Зеркало: ночная проверка упала на шаге «${step:-?}». Журнал: /var/log/april-mirror.log"' ERR
    step="копия с прода"; cmd_fetch
    step="копия в бакет"; cmd_offsite || true
    if [ "$MIRROR_MODE" = backup-only ]; then
        trap - ERR
        local icon=✅; [ "$OFFSITE_OK" = 1 ] || icon=⚠️
        notify "$icon Копия прода в архиве: база от $(latest_db_time | cut -c1-16 | tr T ' '), $(( $(date +%s) - started )) с; ${OFFSITE_RESULT}. Зеркало с сервера снято: восстановление и проверка приложений не идут"
        [ "$OFFSITE_OK" = 1 ] && return 0
        return 1
    fi
    step="восстановление"; cmd_restore
    step="запуск в ожидании"; APP_ROLE=standby cmd_up
    # Упавшая проверка не должна оставить приложения запущенными: сначала остановка, потом итог.
    local check_ok=1
    step="проверка"; cmd_check || check_ok=0
    step="остановка"; [ "${KEEP_RUNNING:-0}" = 1 ] || cmd_down
    trap - ERR
    local icon=✅; [ "$check_ok" = 1 ] && [ "$OFFSITE_OK" = 1 ] || icon=⚠️
    notify "$icon Зеркало: копия от $(cat "$STATE_DIR/last-restore") восстановлена, приложения: ${CHECK_RESULT}; ${OFFSITE_RESULT}, $(( $(date +%s) - started )) с"
    [ "$check_ok" = 1 ] && [ "$OFFSITE_OK" = 1 ]
}

# ---------- авария ----------
set_role() { sed -i "s/^APP_ROLE=.*/APP_ROLE=$1/" "$CONF"; grep -q '^APP_ROLE=' "$CONF" || echo "APP_ROLE=$1" >> "$CONF"; export APP_ROLE="$1"; }

cmd_activate() {
    local yes=0 force=0
    for a in "$@"; do case "$a" in --yes) yes=1 ;; --force) force=1 ;; esac; done
    [ "$yes" = 1 ] || die "это переключение прода на зеркало; запусти с --yes"
    if [ "$force" = 0 ] && curl -s -o /dev/null -m 10 -w '%{http_code}' "${PROD_HEALTH_URL:-https://api.event-sales.april-app.ru/api/health}" | grep -q '^200$'; then
        die "прод отвечает (${PROD_HEALTH_URL:-api.event-sales}) — два живых прода нельзя. Если прод точно мёртв для клиентов — --force"
    fi
    # Свежая копия — только если прод ещё отдаёт её по SSH (ключ ждёт ответа 20 с).
    # Иначе ночная копия уже развёрнута в MySQL — восстанавливать её заново незачем.
    log "свежая копия, если прод доступен по SSH"
    if cmd_fetch; then cmd_restore
    else log "прод не отдал копию — работаем на ночной от $(cat "$STATE_DIR/last-restore" 2>/dev/null || echo ?)"; fi
    set_role active
    "$KIT/host/egress-guard.sh" open
    cmd_up --offline
    cmd_check || log "не все приложения ответили — смотри docker ps"
    log "nginx: сайты прода"
    [ -d "$NGINX_PROD_DIR/sites-available" ] || die "нет копии сайтов nginx с прода"
    cp -a "$NGINX_PROD_DIR/sites-available/." /etc/nginx/sites-available/
    for f in "$NGINX_PROD_DIR"/sites-available/*; do ln -sf "/etc/nginx/sites-available/$(basename "$f")" /etc/nginx/sites-enabled/; done
    nginx -t && systemctl reload nginx
    ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null
    notify "🚨 Зеркало переведено в рабочий режим. Дальше: DNS на $(curl -s -4 -m 5 ifconfig.me || echo этот сервер), затем mirror.sh certs"
    log "ГОТОВО. Теперь: A-записи доменов → IP этого сервера; через 5 минут: mirror.sh certs"
}

cmd_certs() {
    local domains
    domains=$(grep -rhoE 'server_name[^;]+' /etc/nginx/sites-enabled/ | sed 's/server_name//' | tr ' ' '\n' | grep -E '^[a-z0-9.-]+\.[a-z]+$' | sort -u)
    [ -n "$domains" ] || die "в nginx нет доменов"
    local ok=0 fail=()
    # По одному домену: домен, который ещё смотрит на прод, не должен валить остальные.
    for d in $domains; do
        if certbot --nginx --non-interactive --agree-tos --register-unsafely-without-email --redirect -d "$d" >/dev/null 2>&1
        then ok=$((ok + 1)); else fail+=("$d"); fi
    done
    log "сертификатов выпущено: $ok; не вышло: ${fail[*]:-нет} (DNS ещё не переключён? повтори позже)"
}

cmd_standby() {
    set_role standby
    cmd_down
    "$KIT/host/egress-guard.sh" close
    ufw delete allow 80/tcp >/dev/null 2>&1 || true; ufw delete allow 443/tcp >/dev/null 2>&1 || true
    log "зеркало снова в режиме ожидания"
}

cmd_status() {
    if [ "$MIRROR_MODE" = backup-only ]; then
        echo "зеркало снято (MIRROR_MODE=backup-only): ночью только копия с прода в архив и в бакет; последняя копия базы: $(latest_db_time 2>/dev/null || echo нет)"
        echo "бакет: $(cat "$OFFSITE_SUMMARY" 2>/dev/null || echo "отправок не было")"
        return 0
    fi
    echo "роль: ${APP_ROLE:-standby}; выход контейнеров: $("$KIT/host/egress-guard.sh" status); последняя копия: $(cat "$STATE_DIR/last-restore" 2>/dev/null || echo нет)"
    docker ps --format '{{.Names}}\t{{.Status}}' | sort
}

case "${1:-status}" in
    restore|up|down|check|activate|certs|standby)
        [ "$MIRROR_MODE" != backup-only ] ||
            die "зеркало с этого сервера снято (MIRROR_MODE=backup-only), он узел кластера. Работают только fetch, offsite, verify, nightly, status и notify" ;;
esac

case "${1:-status}" in
    fetch|offsite|verify|restore|down|check|nightly|certs|standby|status) "cmd_$1" ;;
    up) shift; cmd_up "$@" ;;
    notify) shift; notify "${*:-🧪 Зеркало: проверка уведомлений}" ;;
    activate) shift; cmd_activate "$@" ;;
    *) sed -n '2,17p' "$0"; exit 2 ;;
esac
