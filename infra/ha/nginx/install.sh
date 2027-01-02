#!/usr/bin/env bash
# Поставить nginx и сертификаты на узел. Запускается на узле от root: bash infra/ha/nginx/install.sh
# Повторный запуск безопасен: каждый шаг сначала проверяет, сделан ли он.
#
# Порядок: ставим nginx → раскладываем таблицы и общие правила, ждём, пока вы заполните /opt/april/nginx/{yandex.env, ключ}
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

# Если упадёт сам nginx, systemd поднимет его через 2 с. В пакете Ubuntu этого нет: узел остался бы жив, но закрыт
# для клиентов, пока nginx не запустят руками. OOMPolicy: при нехватке памяти ядро снимает один рабочий процесс,
# nginx заводит новый сам; по умолчанию systemd из-за этого остановил бы всю службу (проверено 02.01.2027, README).
install -d -m 755 /etc/systemd/system/nginx.service.d
cat > /etc/systemd/system/nginx.service.d/april.conf <<'EOT'
# Пишет infra/ha/nginx/install.sh
[Unit]
# Не сдаваться после пяти неудачных запусков подряд
StartLimitIntervalSec=0
[Service]
Restart=on-failure
RestartSec=2
OOMPolicy=continue
EOT
systemctl daemon-reload

log "таблицы, шаблоны и общие правила → $APRIL_NGINX_DIR"
# Скрипты запускаются из этого каталога репозитория; на узел кладутся данные. Таблицы и шаблоны
# из репозитория перезаписываются при каждом запуске (правда — в репозитории), лишние локальные файлы не удаляются.
install -d -m 755 "$SITES_DIR" "$SPECIAL_DIR"
for f in "$SELF_DIR"/sites/*.sites; do install -m 644 "$f" "$SITES_DIR/"; done
for f in "$SELF_DIR"/special/*; do [ -f "$f" ] && install -m 644 "$f" "$SPECIAL_DIR/"; done
install -m 644 "$SELF_DIR/proxy.inc" "$PROXY_INC"
install -m 644 "$SELF_DIR/proxy-base.inc" "$PROXY_BASE_INC"
install -m 644 "$SELF_DIR/proxy-files.inc" "$PROXY_FILES_INC"
if [ ! -f "$NODE_ENV" ]; then
    cat > "$NODE_ENV" <<'EOT'
# Настройки этого узла для nginx. Читает render.sh.
# PEERS — адреса соседних узлов в закрытой сети через пробел, например: PEERS="10.10.0.1 10.10.0.3"
# Пока приложение на этом узле перезапускается или упало, nginx отдаёт запрос соседу.
# Пусто — соседей нет, при перезапуске приложения клиенты увидят ошибку.
PEERS=
EOT
    chmod 644 "$NODE_ENV"
    warn "создан $NODE_ENV с пустым PEERS — впишите адреса соседей и запустите render.sh"
fi

log "файлы узла в $APRIL_NGINX_DIR"
missing=0
if [ ! -f "$YANDEX_ENV" ]; then
    warn "нет $YANDEX_ENV — скопировать $SELF_DIR/yandex.env.example и заполнить (chmod 600), ключ сервисного аккаунта положить в yc-private.pem"
    missing=1
fi
[ "$missing" = 0 ] || die "заполните файлы выше и запустите install.sh ещё раз"

# Соседние скрипты зовём через bash, а не напрямую: каталог infra на узле каждый раз кладётся заново,
# и бит исполнения у файла может не доехать — ночное продление тогда молча перестало бы работать
bash "$SELF_DIR/render.sh"
bash "$SELF_DIR/cert.sh" issue

# Ночное продление. Узлы идут с разницей в 20 минут: три узла с одним набором имён не должны
# одновременно писать проверочные записи _acme-challenge в одну зону DNS.
set -a; . "$YANDEX_ENV"; set +a
minutes=$((3 * 60 + NODE * 20))
cat > /etc/systemd/system/april-cert-renew.service <<EOT
[Unit]
Description=April: продлить сертификат nginx
[Service]
Type=oneshot
ExecStart=/bin/bash $SELF_DIR/cert.sh renew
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
