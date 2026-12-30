#!/usr/bin/env bash
# Открыть Grafana сервера мониторинга по её имени: nginx + сертификат Let's Encrypt.
# Запускается на сервере мониторинга от root:
#   bash infra/ha/monitoring/bin/grafana-site.sh check     только сказать, что готово, ничего не менять
#   bash infra/ha/monitoring/bin/grafana-site.sh install   поставить nginx, выпустить сертификат, открыть 80 и 443
# Повторный запуск безопасен. Продлевает сертификат штатный таймер certbot.
#
# Имя берётся из GRAFANA_ROOT_URL в /opt/april/monitoring/.env, почта для Let's Encrypt — ACME_EMAIL там же.
# Проверка HTTP-01, а не DNS-01, как на узлах: сервер один, запрос проверки не попадёт к соседу,
# а ключ от зоны DNS сюда класть незачем. Поэтому сначала имя должно показывать на этот сервер.
set -euo pipefail

MONITORING_HOME="${MONITORING_HOME:-/opt/april/monitoring}"
SELF_DIR="$(cd "$(dirname "$0")/.." && pwd)"
TEMPLATE="$SELF_DIR/nginx/grafana.conf.tmpl"
CONF="${GRAFANA_NGINX_CONF:-/etc/nginx/conf.d/april-grafana.conf}"
WEBROOT="${GRAFANA_ACME_WEBROOT:-/var/www/april-acme}"
LIVE_DIR="${LETSENCRYPT_LIVE:-/etc/letsencrypt/live}"

say() { printf '%s\n' "$*"; }
die() { printf 'ОШИБКА: %s\n' "$*" >&2; exit 1; }

setting() { # <имя> — значение из .env, без исполнения файла
    [ -r "$MONITORING_HOME/.env" ] || die "нет файла настроек $MONITORING_HOME/.env"
    sed -n "s/^$1=//p" "$MONITORING_HOME/.env" 2>/dev/null | tail -n 1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/"
}

site_name() {
    local url name
    url=$(setting GRAFANA_ROOT_URL)
    case "$url" in https://*) ;; *) die "GRAFANA_ROOT_URL в $MONITORING_HOME/.env должен начинаться с https:// (сейчас «${url:-пусто}»)" ;; esac
    name=${url#https://}; name=${name%%/*}
    case "$name" in *[!a-z0-9.-]*|''|*.) die "GRAFANA_ROOT_URL: имя «$name» не похоже на имя сайта" ;; esac
    say "$name"
}

# Свои адреса сервера и адреса, на которые показывает имя
own_addresses() { ip -4 -o addr show scope global | awk '{ sub(/\/.*/, "", $4); print $4 }'; }
name_addresses() { getent ahostsv4 "$1" | awk '{ print $1 }' | sort -u; }

points_here() { # <имя>
    local found own
    found=$(name_addresses "$1")
    [ -n "$found" ] || return 1
    own=$(own_addresses)
    # Все адреса имени должны быть нашими: иначе часть проверок Let's Encrypt уйдёт на другой сервер
    while read -r address; do grep -qx "$address" <<<"$own" || return 1; done <<<"$found"
}

cert_ready() { [ -s "$LIVE_DIR/$1/fullchain.pem" ] && [ -s "$LIVE_DIR/$1/privkey.pem" ]; }

render() { # <имя> — с https, только если сертификат уже есть
    local name="$1" https='/^#https#/d'
    if cert_ready "$name"; then https='s/^#https# \{0,1\}//'; fi
    sed -e "$https" -e "s|__NAME__|$name|g" -e "s|__WEBROOT__|$WEBROOT|g" "$TEMPLATE"
}

check() {
    local name; name=$(site_name)
    say "имя Grafana: $name"
    if points_here "$name"; then say 'да   имя показывает на этот сервер'; else say "нет  имя показывает не сюда (сейчас: $(name_addresses "$name" | tr '\n' ' '))"; fi
    if command -v nginx >/dev/null; then say 'да   nginx установлен'; else say 'нет  nginx не установлен'; fi
    if cert_ready "$name"; then say "да   сертификат есть, до $(openssl x509 -noout -enddate -in "$LIVE_DIR/$name/fullchain.pem" | cut -d= -f2)"; else say 'нет  сертификата нет'; fi
    if [ -n "$(setting ACME_EMAIL)" ]; then say 'да   почта для Let'"'"'s Encrypt задана'; else say "нет  в $MONITORING_HOME/.env нет ACME_EMAIL"; fi
    if curl -fsS -m 5 -o /dev/null http://127.0.0.1:3000/api/health; then say 'да   Grafana отвечает на 127.0.0.1:3000'; else say 'нет  Grafana не отвечает на 127.0.0.1:3000'; fi
}

install_site() {
    local name email
    [ "$(id -u)" -eq 0 ] || die 'запускать от root'
    name=$(site_name)
    email=$(setting ACME_EMAIL)
    [ -n "$email" ] || die "в $MONITORING_HOME/.env нужен ACME_EMAIL — почта для писем Let's Encrypt о сертификате"
    # До любых изменений: без этого проверка Let's Encrypt не пройдёт, а попытки у него считаны
    points_here "$name" || die "имя $name пока показывает не на этот сервер — сначала запись в DNS, потом этот скрипт"
    curl -fsS -m 5 -o /dev/null http://127.0.0.1:3000/api/health || die 'Grafana не отвечает на 127.0.0.1:3000 — сначала docker compose up -d'

    command -v nginx >/dev/null && command -v certbot >/dev/null ||
        apt-get install -y -q -o DPkg::Lock::Timeout=300 nginx certbot >/dev/null
    rm -f /etc/nginx/sites-enabled/default
    install -d -m 755 "$WEBROOT"

    render "$name" > "$CONF"
    nginx -t 2>/dev/null || { nginx -t; die "nginx не принял $CONF"; }
    systemctl enable --now nginx >/dev/null 2>&1
    systemctl reload nginx
    ufw allow 80/tcp comment 'grafana: проверка сертификата и переход на https' >/dev/null
    ufw allow 443/tcp comment 'grafana' >/dev/null

    if ! cert_ready "$name"; then
        say "выпускаю сертификат для $name"
        certbot certonly --webroot -w "$WEBROOT" -d "$name" --non-interactive --agree-tos -m "$email" \
            --deploy-hook 'systemctl reload nginx' || die 'сертификат не выпущен — причина выше; nginx работает только на порту 80'
    fi
    render "$name" > "$CONF"
    nginx -t 2>/dev/null || { nginx -t; die "nginx не принял $CONF с https"; }
    systemctl reload nginx
    curl -fsS -m 10 -o /dev/null "https://$name/api/health" || die "https://$name/api/health не отвечает — см. journalctl -u nginx"
    say "готово: https://$name открывается, сертификат продлевает таймер certbot"
}

case "${1:-}" in
    check) check ;;
    install) install_site ;;
    *) die 'нужно: check или install' ;;
esac
