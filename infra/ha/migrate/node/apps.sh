# shellcheck shell=bash
# Приложения узла: роль, замок выхода, остановка и запуск. Контейнеры не удаляются: по ним видно,
# какая версия стояла, и ночная чистка не тронет их образы.

# Строки «контейнер|сервис|образ|состояние» приложений бэка (наши образы april-*)
app_list() {
    docker ps -a --filter label=com.docker.compose.project=back \
        --format '{{.Names}}|{{.Label "com.docker.compose.service"}}|{{.Image}}|{{.State}}' |
        { grep -E '\|[^|]*/april-[^|]*\|' || true; } | sort
}
front_list() {
    docker ps -a --filter label=com.docker.compose.project=front \
        --format '{{.Names}}|{{.Label "com.docker.compose.service"}}|{{.Image}}|{{.State}}' | sort
}
running_apps() { app_list | { grep '|running$' || true; } | cut -d'|' -f1; }

# Строки «приложение порт» узла: из ports.env, без инфраструктуры
app_ports() {
    tr -d '\r' < "$PORTS_FILE" | sed -n 's/^\([A-Z_]*\)_HOST_PORT=\([0-9]\{1,\}\).*/\1 \2/p' |
        { grep -vE '^(REDIS|GOTENBERG|DB|CLICKHOUSE|PROMETHEUS|GRAFANA) ' || true; } | tr 'A-Z_' 'a-z-'
}
live_role() { curl -s -m 5 "http://127.0.0.1:$1/api/health" </dev/null | sed -n 's/.*"role":"\([a-z]*\)".*/\1/p' || true; }
node_role() { env_of "$NODE_ENV_FILE" APP_ROLE; }

unready_apps() {
    local app port code
    while read -r app port; do
        code=$(curl -s -o /dev/null -m 5 -w '%{http_code}' "http://127.0.0.1:$port/api/health/ready" </dev/null || true)
        [ "$code" = 200 ] || printf ' %s' "$app"
    done < <(app_ports)
}

# Все приложения запущены, здоровы, готовы и все в нужной роли
check_apps() { # <standby|active>
    local want="$1" total=0 running=0 list wrong="" silent="" unready app port role versions try=1
    list=$(app_list)
    if [ -n "$list" ]; then
        total=$(grep -c . <<<"$list")
        running=$(grep -c '|running$' <<<"$list" || true)
    fi
    while read -r app port; do
        role=$(live_role "$port")
        if [ -z "$role" ]; then silent="$silent $app"; elif [ "$role" != "$want" ]; then wrong="$wrong $app"; fi
    done < <(app_ports)
    # Готовность проверяет связь с базой и Redis на соседних узлах: секундный обрыв — ещё не поломка
    unready=$(unready_apps)
    while [ -n "$unready" ] && [ "$try" -lt 3 ]; do
        sleep 10
        try=$((try + 1)); unready=$(unready_apps)
    done
    if [ "$total" -gt 0 ] && [ "$running" = "$total" ] && [ "$total" = "$(app_ports | grep -c .)" ] && [ -z "$silent" ]; then
        ok 'Приложения запущены' "$running из $total"
    else
        bad 'Приложения запущены' "запущено $running из $(app_ports | grep -c . || true)$([ -z "$silent" ] || echo ", не отвечают:$silent")"
    fi
    if [ "$(node_role)" = "$want" ] && [ -z "$wrong" ]; then
        ok "Режим узла — $(role_words "$want")"
    else
        bad "Режим узла — $(role_words "$want")" "в настройках узла: $(role_words "$(node_role)")$([ -z "$wrong" ] || echo ", в другом режиме приложения:$wrong")"
    fi
    if [ -z "$unready" ]; then ok 'Приложения готовы принимать клиентов' "$([ "$try" = 1 ] || echo "ответили не сразу, с $try-й попытки")"; else bad 'Приложения готовы принимать клиентов' "не готовы:$unready"; fi
    versions=$(cut -d'|' -f2,3 <<<"$list" | sed 's/|.*:/=/')
    val images "$(sha256sum <<<"$versions" | cut -c1-12)"
    val version "$(sed 's/.*=//' <<<"$versions" | sort | uniq -c | sort -rn | awk 'NR == 1 { print substr($2, 1, 8) }')"
}

check_fronts() {
    local list total ready
    list=$(front_list)
    total=$(grep -c . <<<"$list" || true)
    ready=$(grep -c '|running$' <<<"$list" || true)
    if [ -n "$list" ] && [ "$ready" = "$total" ]; then ok 'Страницы запущены' "$ready из $total"; else bad 'Страницы запущены' "запущено $ready из $total"; fi
}

check_egress() { # <closed|open>
    local now
    now=$(april-egress status 2>/dev/null || true)
    if [ "$1" = closed ]; then
        if [ "$now" = closed ]; then ok 'Выход приложений в интернет закрыт'; else bad 'Выход приложений в интернет закрыт' 'открыт: узел может писать в порталы клиентов'; fi
    elif [ "$now" = open ]; then
        ok 'Выход приложений в интернет открыт'
    else
        bad 'Выход приложений в интернет открыт' 'закрыт: порталы клиентов недоступны'
    fi
}

# Узел не ведёт себя как прод. fresh — и ни разу им не был: новых данных на узлах нет, их можно заменить.
check_idle() { # <fresh|any>
    local role active="" app port
    role=$(node_role)
    while read -r app port; do
        [ "$(live_role "$port")" != active ] || active="$active $app"
    done < <(app_ports)
    if [ "$role" = standby ] && [ -z "$active" ]; then
        ok 'Узел не работает как прод' 'режим — ожидание'
    else
        bad 'Узел не работает как прод' "в настройках узла: $(role_words "$role")$([ -z "$active" ] || echo ", работают как прод:$active")"
    fi
    check_egress closed
    [ "$1" != fresh ] || check_never_active
}
check_never_active() {
    if [ ! -e "$ACTIVATED" ]; then
        ok 'Узел ещё не включали в работу'
    else
        bad 'Узел ещё не включали в работу' "включали $(msk_time "$(cat "$ACTIVATED")") МСК: на узлах могут быть новые данные клиентов, заменять их старыми нельзя"
    fi
}
check_apps_stopped() {
    local running
    running=$(running_apps | paste -sd' ' -)
    if [ -z "$running" ]; then ok 'Приложения узла остановлены'; else bad 'Приложения узла остановлены' "ещё работают: $running"; fi
}

# Правила нескольких узлов: каждый запуск по расписанию и каждую строгую очередь берёт один узел.
# Смотрим и настройку у всех приложений, и что сама версия приложений это умеет: без кода настройка молчит.
check_cluster_rules() {
    local names total crons strict code
    names=$(app_list | cut -d'|' -f1)
    total=$(grep -c . <<<"$names" || true)
    if [ -z "$names" ]; then bad 'Правила для трёх узлов включены' 'приложений на узле нет'; return 0; fi
    # Окружение контейнеров с секретами дальше трубы не идёт — считаются только совпадения
    # shellcheck disable=SC2086 # список имён
    crons=$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' $names | grep -c '^CRON_ONCE_PER_CLUSTER=true$' || true)
    # shellcheck disable=SC2086
    strict=$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' $names | grep -c '^STRICT_QUEUE_OWNER=true$' || true)
    if [ "$crons" = "$total" ]; then ok 'Расписание: один запуск на все узлы'; else bad 'Расписание: один запуск на все узлы' "правило включено у $crons приложений из $total"; fi
    code=$(docker cp app-event-sales:/app/dist/apps/event-sales/main.js - 2>/dev/null | grep -ac 'strict-queue-owner:' || true)
    if [ "$strict" = "$total" ] && [ "${code:-0}" -gt 0 ]; then
        ok 'Строгие очереди: разбирает один узел'
    else
        bad 'Строгие очереди: разбирает один узел' "$([ "${code:-0}" -gt 0 ] || echo 'в установленной версии приложений этого правила нет; ')включено у $strict приложений из $total — три узла создавали бы дубли в порталах"
    fi
}

# ---------- действия ----------
act_apps_stop() {
    local names
    take_deploy_lock
    names=$(running_apps)
    if [ -n "$names" ]; then
        note "останавливаю: $(paste -sd' ' <<<"$names")"
        # shellcheck disable=SC2086 # список имён
        docker stop -t 30 $names >/dev/null
    fi
    check_apps_stopped
}

act_role() { # <standby|active>
    local new="$NODE_ENV_FILE.new"
    [ "$(grep -c '^APP_ROLE=' "$NODE_ENV_FILE")" = 1 ] || refuse 'Режим узла' 'в настройках узла режим записан не один раз — поправить руками'
    if [ "$1" = active ] && [ ! -e "$ACTIVATED" ]; then
        # Отметка — раньше включения: по ней узел больше никогда не даст затереть свою базу копией
        now_epoch > "$ACTIVATED.new" && mv "$ACTIVATED.new" "$ACTIVATED"
    fi
    sed "s/^APP_ROLE=.*/APP_ROLE=$1/" "$NODE_ENV_FILE" > "$new"
    chmod 600 "$new" && mv "$new" "$NODE_ENV_FILE"
    if [ "$(node_role)" = "$1" ]; then ok "Режим узла — $(role_words "$1")"; else bad "Режим узла — $(role_words "$1")" 'настройка не записалась'; fi
}

act_egress() { # <open|close>
    april-egress "$1" >&2
    check_egress "$([ "$1" = open ] && echo open || echo closed)"
}

back_compose() {
    (cd "$BACK" && docker compose -p back --env-file ports.env --env-file node.env \
        -f infra/compose/docker-compose.prod.yml -f infra/ha/back/compose.ha.yml "$@")
}
front_compose() {
    (cd "$FRONT" && docker compose -p front --env-file .env --env-file node.env \
        -f docker-compose.prod.yml -f "$BACK/infra/ha/front/compose.ha.yml" "$@")
}
wait_healthy() { # <контейнер> <секунд>
    local deadline health
    deadline=$(($(now_epoch) + $2))
    while :; do
        health=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$1" 2>/dev/null || echo missing)
        case "$health" in healthy|running) return 0 ;; esac
        [ "$(now_epoch)" -lt "$deadline" ] || return 1
        sleep 5
    done
}

# Запустить те же версии, что стояли, с текущими настройками и режимом узла. Ничего не скачивается.
# По одному, как выкладка: двенадцать сразу на слабом узле не укладываются в проверку здоровья.
job_apps_start() {
    local name service image failed=""
    take_deploy_lock
    while IFS='|' read -r name service image _; do
        [ -n "$service" ] || continue
        note "запускаю $service"
        # Не поднялось одно — остальные всё равно запускаем: чем больше работает, тем лучше клиентам
        { IMAGE_TAG="${image##*:}" back_compose up -d --no-deps --pull never "$service" >&2 </dev/null &&
            wait_healthy "$name" 600; } || { failed="$failed $service"; docker logs --tail 60 "$name" >&2 || true; }
    done < <(app_list)
    while IFS='|' read -r name service image _; do
        [ -n "$service" ] || continue
        { IMAGE_TAG="${image##*:}" front_compose up -d --no-deps --pull never "$service" >&2 </dev/null &&
            wait_healthy "$name" 300; } || failed="$failed $service"
    done < <(front_list)
    if [ -z "$failed" ]; then ok 'Приложения запущены в текущем режиме'; else bad 'Приложения запущены в текущем режиме' "не поднялись:$failed"; fi
}
