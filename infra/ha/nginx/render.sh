#!/usr/bin/env bash
# Собрать конфиг nginx из таблиц /opt/april/nginx/sites.d/*.sites и применить. Запускается на узле от root.
#   render.sh                       собрать, проверить nginx -t, применить (reload)
#   render.sh --print               только собрать и напечатать в stdout: без root, без nginx, без записи в /etc
#   render.sh --print --assume-cert то же, но считать, что сертификат есть (посмотреть https-часть без файлов)
# Повторный запуск безопасен. Если сертификата ещё нет — пишет только порт 80 (чтобы nginx
# запустился и install.sh мог выпустить сертификат); когда сертификат появится — запустить снова.
#
# Запасные соседи: для каждого порта пишется группа april_p<порт>: свой сервер 127.0.0.1 и соседи
# по закрытой сети (PEERS из node.env) как backup. Пока приложение на этом узле перезапускается при
# выкладке или упало, nginx отдаёт запрос соседу, и клиент ошибки не видит.
# Проверка готовности /api/health/ready идёт МИМО группы, только на 127.0.0.1: сторожам нужна правда
# об этом сервере, сосед не должен её подменять.
#
# Один файл /etc/nginx/conf.d/april.conf: conf.d подключается в http{} штатным nginx.conf Ubuntu,
# файл принадлежит нам целиком и пересоздаётся каждый раз — руками его не править.
# Перед заменой — nginx -t; при ошибке возвращается прежний файл и nginx не трогается.
set -euo pipefail
. "$(dirname "$(readlink -f "$0")")/lib.sh"

OUT="${OUT:-/etc/nginx/conf.d/april.conf}"
STOCK_CONF="${STOCK_CONF:-/etc/nginx/nginx.conf}"   # штатный конфиг: что в нём уже задано, повторно не пишем

PRINT=0; ASSUME_CERT=0
for arg in "$@"; do
    case "$arg" in
        --print) PRINT=1 ;;
        --assume-cert) ASSUME_CERT=1 ;;
        *) sed -n '2,5p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
    esac
done
[ "$ASSUME_CERT" = 0 ] || [ "$PRINT" = 1 ] || die "--assume-cert бывает только вместе с --print"

if [ "$PRINT" = 0 ]; then
    require_root
    command -v nginx >/dev/null || die "nginx не установлен — сначала install.sh"
    for inc in "$PROXY_INC" "$PROXY_BASE_INC" "$PROXY_FILES_INC"; do
        [ -f "$inc" ] || die "нет $inc — его кладёт install.sh"
    done
fi
load_sites
load_peers

have_cert() { [ "$ASSUME_CERT" = 1 ] || cert_ready; }

# В штатном nginx.conf директива уже есть и активна: повтор на том же уровне nginx не принимает
# (gzip, server_tokens, ssl_protocols — «directive is duplicate»), поэтому такие не пишем.
stock_has() { [ -r "$STOCK_CONF" ] && grep -Eq "^[[:space:]]*$1[[:space:]]" "$STOCK_CONF"; }
SSL_PROTOCOLS_LINE="ssl_protocols TLSv1.2 TLSv1.3;"
# Если штатный конфиг уже задаёт ssl_protocols (старые TLS в нём включены), то на уровне http писать нельзя —
# тогда строка идёт в каждый https-сервер.
SSL_IN_SERVER=0; stock_has ssl_protocols && SSL_IN_SERVER=1

emit_http_common() {
    cat <<'EOT'
map $http_upgrade $connection_upgrade { default upgrade; '' close; }
EOT
    stock_has server_tokens || echo "server_tokens off;"
    stock_has gzip || echo "gzip on;"
    stock_has gzip_min_length || echo "gzip_min_length 1024;"
    stock_has gzip_types || echo "gzip_types application/json application/javascript text/javascript text/css image/svg+xml application/xml text/xml;"
    [ "$SSL_IN_SERVER" = 1 ] || echo "$SSL_PROTOCOLS_LINE"
    echo "ssl_session_cache shared:april_ssl:10m;"
}

# Журнал запросов для общей базы (infra/ha/logs): сайт, код ответа и время — в штатном access.log их нет.
# Строки запроса здесь нет намеренно: в ней приезжают ключи Битрикса и одноразовые ссылки.
# Удачные проверки готовности — три четверти всех запросов, их не пишем.
ACCESS_LOG="${ACCESS_LOG:-/var/log/nginx/april-access.log}"
emit_access_log() {
    cat <<'EOT'

map $request_uri $april_path { default $request_uri; "~^(?<april_head>[^?]*)\?" $april_head; }
map "$status:$april_path" $april_logged { default 1; "~^2\d\d:/api/health" 0; }
log_format april escape=json '{"time":"$time_iso8601","ip":"$remote_addr","host":"$host","method":"$request_method",'
    '"path":"$april_path","status":"$status","bytes":"$body_bytes_sent","took":"$request_time",'
    '"upstream":"$upstream_addr","agent":"$http_user_agent"}';
EOT
    echo "access_log $ACCESS_LOG april if=\$april_logged;"
}

emit_upstreams() {
    local port peer
    for port in "${UP_PORTS[@]}"; do
        echo
        echo "upstream april_p$port {"
        echo "    server 127.0.0.1:$port max_fails=2 fail_timeout=5s;"
        for peer in ${PEER_LIST[@]+"${PEER_LIST[@]}"}; do echo "    server $peer:$port backup;"; done
        echo "}"
    done
}

emit_ssl_lines() {
    echo "    ssl_certificate $CERT_FULLCHAIN;"
    echo "    ssl_certificate_key $CERT_KEY;"
    [ "$SSL_IN_SERVER" = 0 ] || echo "    $SSL_PROTOCOLS_LINE"
}

emit_server_head() { # $1 имя, $2 alias'ы, $3 размер тела
    cat <<EOT

server {
    listen 443 ssl;
    listen [::]:443 ssl;
    http2 on;
    server_name $1${2:+ $2};
$(emit_ssl_lines)
    client_max_body_size $3;
EOT
}

emit_loc() { # $1 заголовок location, $2 порт, $3 таймаут чтения/отправки (пусто — не задавать), $4 доп. строки, $5 набор proxy_* (по умолчанию общий)
    echo
    echo "    location $1 {"
    echo "        proxy_pass http://april_p$2;"
    echo "        include ${5:-$PROXY_INC};"
    if [ -n "${3:-}" ]; then
        echo "        proxy_read_timeout $3;"
        echo "        proxy_send_timeout $3;"
    fi
    [ -z "${4:-}" ] || printf '%s\n' "$4"
    echo "    }"
}

emit_ws() { emit_loc "/socket.io/" "$1" 86400s; }

# Адреса, по которым приложения отдают файлы из storage (ссылки на документы конструктора,
# картинки и видео сайта). Свежий файл первые секунды есть только на узле, где создан, поэтому
# при 404 nginx спрашивает соседей (proxy-files.inc). Пишутся у каждого сайта видов api и api-all:
# где такого адреса нет, приложение ответит 404 — как и раньше.
FILE_PREFIXES=("/api/files/" "/api/site-media/")
emit_files() { # $1 порт, $2 таймаут
    local prefix
    for prefix in "${FILE_PREFIXES[@]}"; do emit_loc "^~ $prefix" "$1" "$2" "" "$PROXY_FILES_INC"; done
}

# Готовность для сторожей: только свой сервер (мимо группы и без повторов на соседей),
# без кэша и без подмены ошибок nginx'ом.
emit_health() {
    cat <<EOT

    # готовность этого узла: напрямую на 127.0.0.1, не через группу — сосед не должен подменять правду
    location = /api/health/ready {
        proxy_pass http://127.0.0.1:$1;
        include $PROXY_BASE_INC;
        proxy_next_upstream off;
        proxy_cache off;
        proxy_intercept_errors off;
        proxy_read_timeout 10s;
        proxy_send_timeout 10s;
        add_header Cache-Control "no-store" always;
    }
EOT
}

emit_site() { # $1 индекс
    local i="$1" kind port
    kind="${S_KIND[$i]}"; port="${S_TARGET[$i]}"
    emit_server_head "${S_NAME[$i]}" "${S_ALIAS[$i]}" "${S_BODY[$i]}"
    case "$kind" in
        api)
            emit_ws "$port"
            emit_health "$port"
            emit_files "$port" "${S_TIMEOUT[$i]}"
            emit_loc "^~ /api/" "$port" "${S_TIMEOUT[$i]}"
            emit_loc "^~ /docs/" "$port" "${S_TIMEOUT[$i]}"
            printf '\n    location / {\n        return 404;\n    }\n' ;;
        api-all)
            [ "${S_WS[$i]}" = 0 ] || emit_ws "$port"
            emit_health "$port"
            emit_files "$port" "${S_TIMEOUT[$i]}"
            emit_loc "/" "$port" "${S_TIMEOUT[$i]}" ;;
        front)
            [ "${S_WS[$i]}" = 0 ] || emit_ws "$port"
            emit_loc "/_next/static/" "$port" "${S_TIMEOUT[$i]}" '        add_header Cache-Control "public, max-age=31536000, immutable";'
            emit_loc "/" "$port" "${S_TIMEOUT[$i]}" ;;
        special)
            echo
            echo "    # шаблон special/$port"
            sed -e 's/[[:space:]]*\r\{0,1\}$//' -e 's/^\(.\)/    \1/' "$SPECIAL_DIR/$port" ;;
    esac
    echo "}"
}

render() {
    echo "# Создано infra/ha/nginx/render.sh из таблиц $SITES_DIR/*.sites. Руками не править — перезапишется."
    emit_http_common
    emit_access_log
    emit_upstreams
    cat <<'EOT'

# http: всё уходит на https
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name _;
    return 301 https://$host$request_uri;
}
EOT
    have_cert || { echo "# сертификата ещё нет: https-серверы появятся после cert.sh и повторного render.sh"; return 0; }
    cat <<EOT

# неизвестное имя: обрываем соединение без ответа
server {
    listen 443 ssl default_server;
    listen [::]:443 ssl default_server;
    http2 on;
    server_name _;
$(emit_ssl_lines)
    return 444;
}
EOT
    local i
    for i in "${!S_NAME[@]}"; do emit_site "$i"; done
}

if [ "$PRINT" = 1 ]; then
    render
    exit 0
fi

NEW="$(mktemp)"; BACKUP="$(mktemp)"
trap 'rm -f "$NEW" "$BACKUP"' EXIT
render > "$NEW"

HAD_OLD=0
if [ -f "$OUT" ]; then cp -p "$OUT" "$BACKUP"; HAD_OLD=1; fi
install -m 644 "$NEW" "$OUT"
# nginx создал бы журнал открытым на чтение всем; дальше права держит штатный logrotate
[ -e "$ACCESS_LOG" ] || install -m 640 -o www-data -g adm /dev/null "$ACCESS_LOG"
if ! nginx -t 2>/tmp/april-nginx-test.log; then
    cat /tmp/april-nginx-test.log >&2
    if [ "$HAD_OLD" = 1 ]; then cp -p "$BACKUP" "$OUT"; else rm -f "$OUT"; fi
    die "nginx -t не прошёл — прежний конфиг возвращён, nginx не тронут"
fi
if systemctl is-active --quiet nginx; then systemctl reload nginx; else systemctl enable --now nginx; fi
echo "конфиг $OUT применён: сайтов ${#S_NAME[@]}, групп серверов ${#UP_PORTS[@]}, https: $(cert_ready && echo да || echo 'нет, сертификата ещё нет')"
