#!/usr/bin/env bash
# Поставить nginx и сертификаты на узел. Запускается на узле от root: infra/ha/nginx/install.sh
# Повторный запуск безопасен: каждый шаг сначала проверяет, сделан ли он.
#
# Порядок: ставим nginx → ждём, пока вы заполните /opt/april/nginx/{domains,yandex.env,ключ}
# → пишем конфиг только с портом 80 → выпускаем сертификат → пишем полный конфиг с https
# → ставим ночной таймер продления. Если файлов нет — подскажет, что заполнить, и остановится.
set -euo pipefail
SELF_DIR="$(dirname "$(readlink -f "$0")")"
. "$SELF_DIR/lib.sh"
require_root

log "nginx"
export DEBIAN_FRONTEND=noninteractive
command -v nginx >/dev/null || apt-get install -y -q -o DPkg::Lock::Timeout=300 nginx curl openssl >/dev/null
# Сайт «Welcome to nginx» по умолчанию мешает: он занимает порт 80 раньше нашего
rm -f /etc/nginx/sites-enabled/default
install -d -m 755 "$APRIL_NGINX_DIR"
install -d -m 700 "$CERT_DIR"
echo "nginx: $(nginx -v 2>&1)"

log "файлы узла в $APRIL_NGINX_DIR"
missing=0
[ -f "$DOMAINS_FILE" ] || { warn "нет $DOMAINS_FILE — скопировать $SELF_DIR/domains.example и заполнить"; missing=1; }
if [ ! -f "$YANDEX_ENV" ]; then
    warn "нет $YANDEX_ENV — скопировать $SELF_DIR/yandex.env.example и заполнить (chmod 600), ключ сервисного аккаунта положить в yc-private.pem"
    missing=1
fi
[ "$missing" = 0 ] || die "заполните файлы выше и запустите install.sh ещё раз"

"$SELF_DIR/render.sh"
"$SELF_DIR/cert.sh" issue

# Ночное продление. Узлы идут с разницей в 20 минут: три узла с одним набором имён не должны
# одновременно писать проверочные записи _acme-challenge в одну зону DNS.
set -a; . "$YANDEX_ENV"; set +a
minutes=$((3 * 60 + NODE * 20))
cat > /etc/systemd/system/april-cert-renew.service <<EOT
[Unit]
Description=April: продлить сертификат nginx
[Service]
Type=oneshot
ExecStart=$SELF_DIR/cert.sh renew
EOT
cat > /etc/systemd/system/april-cert-renew.timer <<EOT
[Unit]
Description=April: ночное продление сертификата (узел $NODE)
[Timer]
OnCalendar=*-*-* $(printf '%02d:%02d' $((minutes / 60)) $((minutes % 60)))
Persistent=true
[Install]
WantedBy=timers.target
EOT
systemctl daemon-reload
systemctl enable --now april-cert-renew.timer >/dev/null
echo "продление: каждую ночь в $(printf '%02d:%02d' $((minutes / 60)) $((minutes % 60))) (узел $NODE), вручную: cert.sh renew"
log "готово. Проверка: curl -I https://<домен>/api/health/ready"
