#!/usr/bin/env bash
# Общие функции скриптов infra/ha/nginx. Подключается через «. lib.sh», сам ничего не делает.

APRIL_NGINX_DIR="${APRIL_NGINX_DIR:-/opt/april/nginx}"
DOMAINS_FILE="$APRIL_NGINX_DIR/domains"
YANDEX_ENV="$APRIL_NGINX_DIR/yandex.env"
CERT_DIR="$APRIL_NGINX_DIR/certs"
CERT_FULLCHAIN="$CERT_DIR/fullchain.pem"
CERT_KEY="$CERT_DIR/privkey.pem"

log() { printf '\n== %s\n' "$*"; }
warn() { printf '!! %s\n' "$*" >&2; }
die() { printf 'ОШИБКА: %s\n' "$*" >&2; exit 1; }

require_root() { [ "$(id -u)" -eq 0 ] || die "запускать от root"; }

# Читает таблицу доменов и проверяет её. Заполняет массивы D_NAME, D_PORT, D_LONG (long или пусто).
# При любой ошибке — сообщение с номером строки и выход: лучше не применить ничего, чем половину.
load_domains() {
    [ -f "$DOMAINS_FILE" ] || die "нет файла $DOMAINS_FILE — образец: infra/ha/nginx/domains.example"
    D_NAME=(); D_PORT=(); D_LONG=()
    local n=0 line name port flag extra seen=" "
    while IFS= read -r line || [ -n "$line" ]; do
        n=$((n + 1))
        line="${line%%#*}"
        read -r name port flag extra <<<"$line"
        [ -n "$name" ] || continue
        [ -z "$extra" ] || die "строка $n: лишнее после пометки — формат «домен порт [long]»"
        [[ "$name" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] \
            || die "строка $n: «$name» не похоже на домен (маленькие буквы, без «*» и без http://)"
        [[ "$port" =~ ^[0-9]+$ ]] && [ "$port" -ge 1 ] && [ "$port" -le 65535 ] \
            || die "строка $n: порт «$port» должен быть числом 1–65535"
        [ -z "$flag" ] || [ "$flag" = long ] || die "строка $n: неизвестная пометка «$flag» (бывает только long)"
        case "$seen" in *" $name "*) die "строка $n: домен $name уже есть выше" ;; esac
        seen="$seen$name "
        D_NAME+=("$name"); D_PORT+=("$port"); D_LONG+=("$flag")
    done < "$DOMAINS_FILE"
    [ "${#D_NAME[@]}" -gt 0 ] || die "в $DOMAINS_FILE нет ни одного домена"
}

cert_ready() { [ -s "$CERT_FULLCHAIN" ] && [ -s "$CERT_KEY" ]; }
