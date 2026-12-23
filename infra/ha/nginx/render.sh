#!/usr/bin/env bash
# Собрать конфиг nginx из /opt/april/nginx/domains и применить. Запускается на узле от root.
# Повторный запуск безопасен. Если сертификата ещё нет — пишет только порт 80 (чтобы nginx
# запустился и install.sh мог выпустить сертификат); когда сертификат появится — запустить снова.
#
# Один файл /etc/nginx/conf.d/april.conf: conf.d подключается в http{} штатным nginx.conf Ubuntu,
# файл принадлежит нам целиком и пересоздаётся каждый раз — руками его не править.
# Перед заменой — nginx -t; при ошибке возвращается прежний файл и nginx не трогается.
set -euo pipefail
. "$(dirname "$(readlink -f "$0")")/lib.sh"

OUT="${OUT:-/etc/nginx/conf.d/april.conf}"
MAX_BODY="${MAX_BODY:-50m}"      # самый большой запрос (загрузка файлов)
READ_TIMEOUT="${READ_TIMEOUT:-120s}"
LONG_TIMEOUT="${LONG_TIMEOUT:-3600s}"   # для доменов с пометкой long (WebSocket)

require_root
load_domains
command -v nginx >/dev/null || die "nginx не установлен — сначала install.sh"

emit_proxy() { # $1 порт, $2 таймаут
    cat <<EOT
        proxy_pass http://127.0.0.1:$1;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection \$connection_upgrade;
        proxy_connect_timeout 5s;
        proxy_send_timeout $2;
        proxy_read_timeout $2;
EOT
}

render() {
    echo "# Создано infra/ha/nginx/render.sh из $DOMAINS_FILE. Руками не править — перезапишется."
    cat <<EOT
map \$http_upgrade \$connection_upgrade { default upgrade; '' close; }

# http: всё уходит на https
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name _;
    return 301 https://\$host\$request_uri;
}
EOT
    cert_ready || { echo "# сертификата ещё нет: https-серверы появятся после cert.sh и повторного render.sh"; return; }
    cat <<EOT

# неизвестное имя: обрываем соединение без ответа
server {
    listen 443 ssl default_server;
    listen [::]:443 ssl default_server;
    http2 on;
    server_name _;
    ssl_certificate $CERT_FULLCHAIN;
    ssl_certificate_key $CERT_KEY;
    return 444;
}
EOT
    local i t
    for i in "${!D_NAME[@]}"; do
        t="$READ_TIMEOUT"; [ "${D_LONG[$i]}" = long ] && t="$LONG_TIMEOUT"
        cat <<EOT

server {
    listen 443 ssl;
    listen [::]:443 ssl;
    http2 on;
    server_name ${D_NAME[$i]};
    ssl_certificate $CERT_FULLCHAIN;
    ssl_certificate_key $CERT_KEY;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_session_cache shared:april_ssl:10m;
    client_max_body_size $MAX_BODY;

    # готовность для сторожей: как есть, без кэша и без подмены ошибок nginx'ом
    location = /api/health/ready {
$(emit_proxy "${D_PORT[$i]}" 10s)
        proxy_cache off;
        proxy_intercept_errors off;
        proxy_next_upstream off;
        add_header Cache-Control "no-store" always;
    }

    location / {
$(emit_proxy "${D_PORT[$i]}" "$t")
    }
}
EOT
    done
}

NEW="$(mktemp)"; BACKUP="$(mktemp)"
trap 'rm -f "$NEW" "$BACKUP"' EXIT
render > "$NEW"

HAD_OLD=0
if [ -f "$OUT" ]; then cp -p "$OUT" "$BACKUP"; HAD_OLD=1; fi
install -m 644 "$NEW" "$OUT"
if ! nginx -t 2>/tmp/april-nginx-test.log; then
    cat /tmp/april-nginx-test.log >&2
    if [ "$HAD_OLD" = 1 ]; then cp -p "$BACKUP" "$OUT"; else rm -f "$OUT"; fi
    die "nginx -t не прошёл — прежний конфиг возвращён, nginx не тронут"
fi
if systemctl is-active --quiet nginx; then systemctl reload nginx; else systemctl enable --now nginx; fi
echo "конфиг $OUT применён: доменов ${#D_NAME[@]}, https: $(cert_ready && echo да || echo 'нет, сертификата ещё нет')"
