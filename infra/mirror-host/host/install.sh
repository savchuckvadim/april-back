#!/usr/bin/env bash
# Установка зеркала поверх подготовленного хоста (после bootstrap.sh). Повторный запуск
# безопасен: существующие пароли, ключи и настройки не перезаписываются.
set -euo pipefail

KIT=/opt/april-mirror/kit
CONF=/etc/april-mirror/mirror.env
log() { echo "$(date '+%F %T') install: $*"; }

chmod 700 "$KIT"/host/*.sh "$KIT"/backup/*.sh
timedatectl set-timezone Europe/Moscow

# Пароли генерируются здесь и не покидают сервер. Только буквы и цифры:
# пароль MySQL подставляется в DATABASE_URL без экранирования.
gen() { tr -dc 'A-Za-z0-9' < /dev/urandom | head -c "$1"; }

if [ ! -f /etc/april-mirror/restic-password ]; then
    log "пароль архива копий зеркала"
    gen 40 > /etc/april-mirror/restic-password
    chmod 600 /etc/april-mirror/restic-password
fi

if [ ! -f /etc/april-mirror/prod_backup_ed25519 ]; then
    log "ключ для забора копии с прода"
    ssh-keygen -q -t ed25519 -N '' -C april-backup-mirror -f /etc/april-mirror/prod_backup_ed25519
fi

if [ ! -f "$CONF" ]; then
    log "настройки $CONF"
    cat > "$CONF" <<EOF
# Настройки зеркала. Права 600. Секреты сюда пишет только install.sh или владелец.
APP_ROLE=standby

# Откуда забирать копию: прод и ключ, разрешённый на проде только для backup-export.sh
PROD_SSH=${PROD_SSH:?передай PROD_SSH=root@<адрес прода> — provision.sh делает это сам}
PROD_SSH_KEY=/etc/april-mirror/prod_backup_ed25519
PROD_HEALTH_URL=https://api.event-sales.april-app.ru/api/health

RESTIC_REPOSITORY=/var/lib/april-mirror/restic
RESTIC_PASSWORD_FILE=/etc/april-mirror/restic-password
RESTIC_KEEP="--keep-daily 3 --keep-weekly 2"

MIRROR_MYSQL_ROOT_PASSWORD=$(gen 32)
MIRROR_MYSQL_IMAGE=mysql:8.0
MIRROR_MYSQL_BUFFER_POOL=1G

GHCR_OWNER=savchuckvadim
IMAGE_TAG=latest
GOTENBERG_REPLICAS=2

# Необязательно: итог ночной проверки в Telegram (через прокси, если Telegram недоступен напрямую)
TELEGRAM_BOT_TOKEN=
TELEGRAM_CHAT_ID=
TELEGRAM_API_BASE=
TELEGRAM_PROXY_TOKEN=
EOF
    chmod 600 "$CONF"
fi

log "systemd: замок выхода контейнеров и ночная проверка"
cat > /etc/systemd/system/april-mirror-egress.service <<EOF
[Unit]
Description=April mirror: замок выхода контейнеров в интернет
After=docker.service
Requires=docker.service

[Service]
Type=oneshot
ExecStart=$KIT/host/egress-guard.sh apply
RemainAfterExit=yes

[Install]
WantedBy=multi-user.target
EOF
cat > /etc/systemd/system/april-mirror-nightly.service <<EOF
[Unit]
Description=April mirror: копия с прода, восстановление, проверка
After=docker.service network-online.target

[Service]
Type=oneshot
ExecStart=/bin/bash -c '$KIT/host/mirror.sh nightly >> /var/log/april-mirror.log 2>&1'
TimeoutStartSec=4h
EOF
cat > /etc/systemd/system/april-mirror-nightly.timer <<EOF
[Unit]
Description=April mirror: каждую ночь в 00:00 МСК (у дальних клиентов, Иркутск МСК+5, ещё ночь)

[Timer]
OnCalendar=*-*-* 00:00:00
Persistent=true

[Install]
WantedBy=timers.target
EOF
[ -f /etc/april-mirror/egress ] || echo closed > /etc/april-mirror/egress
systemctl daemon-reload
systemctl enable --now april-mirror-egress.service >/dev/null
systemctl enable --now april-mirror-nightly.timer >/dev/null
ln -sf "$KIT/host/mirror.sh" /usr/local/bin/mirror

log "готово. Выход контейнеров: $("$KIT/host/egress-guard.sh" status)"
echo "--- ключ для прода (в /root/.ssh/authorized_keys прода, с принудительной командой):"
echo "command=\"/opt/april-backup/backup-export.sh\",no-port-forwarding,no-X11-forwarding,no-agent-forwarding,no-pty $(cat /etc/april-mirror/prod_backup_ed25519.pub)"
