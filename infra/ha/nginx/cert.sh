#!/usr/bin/env bash
# Сертификат Let's Encrypt на все имена из таблиц (включая alias=), проверка DNS-01 через Yandex Cloud DNS (acme.sh).
# Запускается на узле от root. Повторный запуск безопасен: пока сертификат свежий и список имён
# не менялся, ничего не выпускается.
#
#   cert.sh issue     поставить acme.sh, выпустить (или перевыпустить при смене списка доменов)
#   cert.sh renew     продлить, если пора; вызывается ночным таймером april-cert-renew
#   cert.sh check     репетиция: пробный выпуск на тестовом сервере Let's Encrypt, рабочие файлы не трогает.
#                     Запускать на первом узле перед issue: у настоящего сервера лимит — 5 выпусков
#                     одного набора имён в неделю и 5 неудачных проверок имени в час
#
# Почему DNS-01: у каждого узла свой сертификат, а проверка по http может попасть на соседний узел.
# Почему без wildcard: «*.example.ru» не покрывает «api.admin.example.ru» — перечисляем имена явно.
# Файлы: acme.sh — /opt/april/nginx/acme, готовый сертификат — /opt/april/nginx/certs.
set -euo pipefail
. "$(dirname "$(readlink -f "$0")")/lib.sh"

ACME_HOME="$APRIL_NGINX_DIR/acme"
ACME="$ACME_HOME/acme.sh"
# Скачивание с github бывает недоступно из России — адрес можно подменить (зеркало, свой архив)
ACME_URL="${ACME_URL:-https://github.com/acmesh-official/acme.sh/archive/refs/heads/master.tar.gz}"
HASH_FILE="$APRIL_NGINX_DIR/domains.issued"
SELF_DIR="$(dirname "$(readlink -f "$0")")"

require_root
[ -f "$YANDEX_ENV" ] || die "нет $YANDEX_ENV — образец: infra/ha/nginx/yandex.env.example"
[ "$(stat -c %a "$YANDEX_ENV")" = 600 ] || die "права на $YANDEX_ENV должны быть 600: chmod 600 $YANDEX_ENV"
set -a; . "$YANDEX_ENV"; set +a
grep -v '^#' "$YANDEX_ENV" | grep -q '<' && die "в $YANDEX_ENV остались заполнители <…> — впишите настоящие значения"
[[ "${NODE:-}" =~ ^([1-9]|10)$ ]] || die "в $YANDEX_ENV нужен NODE — номер узла 1–9 (10 — сервер мониторинга)"
[ -n "${ACME_EMAIL:-}" ] || die "в $YANDEX_ENV нужен ACME_EMAIL"
[ -s "${YC_SA_Key_File_Path:-/nonexistent}" ] || [ -n "${YC_SA_Key_File_PEM_b64:-}" ] \
    || die "нет файла закрытого ключа YC_SA_Key_File_Path (или YC_SA_Key_File_PEM_b64)"

# Let's Encrypt стоит за Cloudflare, из России отдельные соединения не открываются (24.12.2026, FirstVDS:
# 2 из 12), а curl внутри acme.sh без предела ждёт каждое около двух минут. Свой .curlrc: ждать 5 с и повторить
install -d -m 755 "$ACME_HOME"
printf 'connect-timeout = 5\nretry = 6\nretry-delay = 2\nretry-connrefused\n' > "$ACME_HOME/.curlrc"
export CURL_HOME="$ACME_HOME"

install_acme() {
    [ -x "$ACME" ] && return
    log "ставлю acme.sh"
    command -v openssl >/dev/null && command -v curl >/dev/null || die "нужны openssl и curl"
    local tmp; tmp="$(mktemp -d)"
    if ! curl -fsSL "$ACME_URL" | tar -xz -C "$tmp" --strip-components=1; then
        rm -rf "$tmp"
        die "не скачался acme.sh с $ACME_URL — задать ACME_URL на доступное зеркало"
    fi
    # --nocron: продлением управляет наш таймер; --noprofile: не трогать .bashrc root
    (cd "$tmp" && ./acme.sh --install --home "$ACME_HOME" --accountemail "$ACME_EMAIL" --nocron --noprofile >/dev/null)
    rm -rf "$tmp"
    "$ACME" --home "$ACME_HOME" --set-default-ca --server letsencrypt >/dev/null
}

# Перевыпуск нужен, если список доменов изменился: acme.sh сам сравнивает не всегда, поэтому помним сами
domains_hash() { printf '%s\n' "${CERT_NAMES[@]}" | sort | sha256sum | cut -d' ' -f1; }

issue() {
    load_sites
    install_acme
    local args=() d force=() rc=0
    for d in "${CERT_NAMES[@]}"; do args+=(-d "$d"); done
    if [ ! -f "$HASH_FILE" ] || [ "$(cat "$HASH_FILE")" != "$(domains_hash)" ]; then
        force=(--force); echo "список доменов новый или изменился — выпускаю заново"
    fi
    "$ACME" --home "$ACME_HOME" --log "$ACME_HOME/acme.log" --issue --dns dns_yc --server letsencrypt "${args[@]}" "${force[@]}" \
        --keylength ec-384 --dnssleep 60 || rc=$?
    # код 2 у acme.sh — «пока не пора продлевать», это не ошибка
    [ "$rc" = 0 ] || [ "$rc" = 2 ] || die "acme.sh не выпустил сертификат (код $rc) — см. вывод выше"
    install -d -m 700 "$CERT_DIR"
    "$ACME" --home "$ACME_HOME" --install-cert --ecc -d "${CERT_NAMES[0]}" \
        --fullchain-file "$CERT_FULLCHAIN" --key-file "$CERT_KEY" \
        --reloadcmd "bash $SELF_DIR/render.sh"
    chmod 600 "$CERT_KEY"
    domains_hash > "$HASH_FILE"
    echo "сертификат на ${#CERT_NAMES[@]} имён лежит в $CERT_DIR"
}

check() {
    load_sites
    install_acme
    local args=() d tmp rc=0
    for d in "${CERT_NAMES[@]}"; do args+=(-d "$d"); done
    tmp="$(mktemp -d)"
    "$ACME" --home "$ACME_HOME" --config-home "$tmp" --cert-home "$tmp/certs" --issue --dns dns_yc --server letsencrypt_test \
        "${args[@]}" --keylength ec-384 --dnssleep 60 || rc=$?
    rm -rf "$tmp"
    [ "$rc" = 0 ] || die "пробный выпуск не прошёл (код $rc) — настоящий пока не запускать"
    echo "пробный выпуск на ${#CERT_NAMES[@]} имён прошёл"
}

renew() {
    [ -x "$ACME" ] || die "acme.sh не установлен — сначала cert.sh issue"
    # Тот же issue: если пора — продлит и вызовет render.sh (nginx -t + reload), если рано — ничего
    issue
}

case "${1:-}" in
    issue) issue ;;
    renew) renew ;;
    check) check ;;
    *) sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
