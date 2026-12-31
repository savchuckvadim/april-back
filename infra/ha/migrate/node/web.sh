# shellcheck shell=bash
# Узел глазами клиента: nginx, сертификат, страницы, WebSocket, файлы. Запросы идут на этот же узел
# под настоящими именами сайтов, DNS не участвует. Имена — из таблиц nginx узла.

SITES_DIR="$ROOT/opt/april/nginx/sites.d"
# Разделы next.april-app.ru: у каждого свой фронт (infra/ha/nginx/special/next.conf.tmpl)
NEXT_PATHS=(/ /sales /service /konstructor /kpi-service)

# Приложения с живыми обновлениями (подключают WsModule); у остальных на /socket.io/ честный 404.
# Список сверяет с кодом tests/cases/repo.sh
WS_APPS='event-sales|kpi-report-sales|kpi-report-service'

check_web() {
    local cert="$ROOT/opt/april/nginx/certs/fullchain.pem"
    if systemctl is-active --quiet nginx; then ok 'Приём запросов с сайтов работает'; else bad 'Приём запросов с сайтов работает' 'nginx не запущен'; fi
    if openssl x509 -checkend 1209600 -noout -in "$cert" >/dev/null 2>&1; then
        ok 'Сертификат сайтов действует'
    else
        bad 'Сертификат сайтов действует' 'нет или кончается раньше, чем через две недели'
    fi
}

# Строки «имя вид порт пометка» из таблиц nginx. Пометка — guest у сайта соседнего приложения, у своих «-»
site_rows() {
    cat "$SITES_DIR"/*.sites | sed 's/#.*//' | awk 'NF >= 3 && $1 != "-" {
        mark = "-"; for (i = 4; i <= NF; i++) if ($i == "guest") mark = "guest"
        print $1, $2, $3, mark }'
}
# Слушает ли кто-нибудь порт на этом узле: по нему видно, запущено ли соседнее приложение
port_listens() { # <порт>
    ss -H -tln 2>/dev/null | awk -v end=":$1" '
        { at = length($4) - length(end) + 1; if (at > 0 && substr($4, at) == end) found = 1 }
        END { exit !found }'
}
site_code() { # <имя> <путь> [параметры curl…]
    local name="$1" path="$2"; shift 2
    curl -s -o /dev/null -m 10 -w '%{http_code}' --resolve "$name:443:127.0.0.1" "$@" "https://$name$path" </dev/null || true
}

check_sites() {
    local name kind target path code bad_ready="" bad_pages="" bad_ws="" apis=0 pages=0 file size got
    local bot_port bot_name="" ws_ports answers guest waiting=""
    bot_port=$(sed -n 's/^BOT_HOST_PORT=//p' "$PORTS_FILE" | tr -d '\r')
    while read -r name kind target guest; do
        # Соседнее приложение ставит и запускает его проект, а не переезд April. Пока его порт молчит,
        # сайт не проверяем и говорим об этом отдельной строкой. Запущено — спрос как со своих
        if [ "$guest" = guest ] && ! port_listens "$target"; then waiting="$waiting $name"; continue; fi
        case "$kind" in
            api|api-all)
                apis=$((apis + 1))
                [ "$target" != "$bot_port" ] || bot_name="$name"
                [ "$(site_code "$name" /api/health/ready)" = 200 ] || bad_ready="$bad_ready $name" ;;
            front|special)
                for path in $([ "$target" = next.conf.tmpl ] && printf '%s ' "${NEXT_PATHS[@]}" || echo /); do
                    pages=$((pages + 1))
                    code=$(site_code "$name" "$path")
                    # 404 на корне — обычный ответ сайта без главной страницы; сбой — нет ответа или 5xx
                    case "$code" in 2??|3??|404) ;; *) bad_pages="$bad_pages $name$path" ;; esac
                done ;;
        esac
    done < <(site_rows)
    if [ "$apis" -gt 0 ] && [ -z "$bad_ready" ]; then ok 'Программные адреса готовы' "$apis"; else bad 'Программные адреса готовы' "не готовы:${bad_ready:- в таблице нет ни одного}"; fi
    if [ "$pages" -gt 0 ] && [ -z "$bad_pages" ]; then ok 'Страницы открываются' "$pages"; else bad 'Страницы открываются' "не открываются:${bad_pages:- в таблице нет ни одной}"; fi
    [ -z "$waiting" ] || ok 'Сайты соседних приложений' "ещё не запущены на узле, не проверялись:$waiting"

    # После удачного рукопожатия соединение остаётся открытым — curl обрываем через 3 с, код уже есть
    ws_ports=" $(app_ports | grep -E "^($WS_APPS) " | cut -d' ' -f2 | paste -sd' ' -) "
    answers=$(while read -r name kind target guest; do
        [[ "$kind" == api* && "$ws_ports" == *" $target "* ]] || continue
        { echo "$name $(site_code "$name" '/socket.io/?EIO=4&transport=websocket' --http1.1 -m 3 -H 'Connection: Upgrade' \
            -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==')"; } &
    done < <(site_rows); wait)
    bad_ws=$(awk '$2 != 101 { printf " %s", $1 }' <<<"$answers")
    if [ -n "$answers" ] && [ -z "$bad_ws" ]; then ok 'Живые обновления подключаются' "$(grep -c . <<<"$answers")"; else bad 'Живые обновления подключаются' "нет соединения:${bad_ws:- в таблице нет ни одного адреса}"; fi

    # Любая картинка сайта, которая уже лежит в общей папке: отдаётся целиком
    file=$(find "$BACK/storage/public/site-media/platform" -maxdepth 1 -type f 2>/dev/null | sort | head -n 1)
    if [ -z "$file" ] || [ -z "$bot_name" ]; then bad 'Файлы отдаются' 'для пробы нет ни одного файла'; return 0; fi
    size=$(stat -c %s "$file")
    got=$(curl -s -o /dev/null -m 20 -w '%{http_code} %{size_download}' --resolve "$bot_name:443:127.0.0.1" \
        "https://$bot_name/api/site-media/platform/files/$(basename "$file")" </dev/null || true)
    if [ "$got" = "200 $size" ]; then ok 'Файлы отдаются'; else bad 'Файлы отдаются' 'пробный файл не пришёл целиком'; fi
}

# Что отвечают внешние серверы DNS: «row имя сервер адреса»; «-» — сервер не ответил, «нет» — записи нет
act_dns() { # <серверы DNS через запятую> <имена через запятую>
    local server name kind answer
    command -v dig >/dev/null || refuse 'Проверка DNS' 'на узле нет программы для запросов DNS'
    for name in ${2//,/ }; do
        for server in ${1//,/ }; do
            {
                if answer=$(dig +short +time=3 +tries=2 "@$server" A "$name" </dev/null && dig +short +time=3 +tries=2 "@$server" AAAA "$name" </dev/null); then
                    answer=$(grep -E '^([0-9]+\.){3}[0-9]+$|^[0-9a-fA-F]*:[0-9a-fA-F:]+$' <<<"$answer" | sort | paste -sd, - || true)
                    row "$name" "$server" "${answer:-нет}"
                else
                    row "$name" "$server" -
                fi
            } &
        done
        wait
    done
}
