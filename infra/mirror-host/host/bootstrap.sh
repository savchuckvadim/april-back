#!/usr/bin/env bash
# Подготовка чистого Ubuntu-сервера под зеркало прода. Повторный запуск безопасен.
#
# Что делает:
#   - SSH только по ключу, root только по ключу;
#   - файрвол: входящие только 22 (80/443 открывает failover или учения);
#   - Docker публикует порты контейнеров только на 127.0.0.1 — Docker обходит ufw,
#     поэтому наружу контейнеры не выходят никогда, только через nginx;
#   - пакеты: docker + compose, nginx, certbot, restic, jq;
#   - каталоги /opt/april-mirror (код и настройки) и /var/lib/april-mirror (данные).
#
# Запуск — с рабочей машины через provision.sh, руками: bash bootstrap.sh
set -euo pipefail

log() { echo "$(date '+%F %T') bootstrap: $*"; }
[ "$(id -u)" = 0 ] || { echo "нужен root" >&2; exit 1; }

log "SSH: только ключи"
cat > /etc/ssh/sshd_config.d/00-keys-only.conf <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
PubkeyAuthentication yes
EOF
# cloud-init кладёт свой файл с PasswordAuthentication yes
for f in /etc/ssh/sshd_config.d/*.conf; do
    [ "$f" = /etc/ssh/sshd_config.d/00-keys-only.conf ] && continue
    sed -i 's/^\s*PasswordAuthentication\s\+yes/PasswordAuthentication no/' "$f"
done
sed -i '/beget-access-key/d' /root/.ssh/authorized_keys 2>/dev/null || true
sshd -t && systemctl reload ssh

log "пакеты"
export DEBIAN_FRONTEND=noninteractive
# Свой репозиторий хостера нам не нужен: ставим только из Ubuntu.
rm -f /etc/apt/sources.list.d/beget-packages.sources
# Сеть хостера может прозрачно уводить archive.ubuntu.com в своё зеркало, а оно
# бывает посреди синхронизации («File has unexpected size») — повторяем.
for attempt in 1 2 3 4 5; do
    if apt-get update -qq -o APT::Update::Error-Mode=any; then break; fi
    [ "$attempt" = 5 ] && { echo "apt-get update не прошёл за 5 попыток" >&2; exit 1; }
    log "apt-get update: попытка $attempt не удалась, жду 60 с"; sleep 60
done
apt-get install -y -qq docker.io docker-compose-v2 nginx certbot python3-certbot-nginx \
    restic jq curl ufw unattended-upgrades >/dev/null

log "Docker: порты контейнеров только на 127.0.0.1, ротация логов"
mkdir -p /etc/docker
cat > /etc/docker/daemon.json <<'EOF'
{
  "ip": "127.0.0.1",
  "log-driver": "json-file",
  "log-opts": { "max-size": "10m", "max-file": "3" }
}
EOF
systemctl enable --now docker >/dev/null
systemctl restart docker

log "nginx: без сайтов по умолчанию"
rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl enable --now nginx >/dev/null && systemctl reload nginx

log "файрвол: входящие только 22"
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw allow 22/tcp >/dev/null
ufw --force enable >/dev/null

log "подкачка 8 ГБ (памяти меньше, чем у прода)"
if ! swapon --show | grep -q /swapfile; then
    [ -f /swapfile ] || { fallocate -l 8G /swapfile; chmod 600 /swapfile; mkswap /swapfile >/dev/null; }
    swapon /swapfile
    grep -q "^/swapfile" /etc/fstab || echo "/swapfile none swap sw 0 0" >> /etc/fstab
fi

log "каталоги"
install -d -m 700 /opt/april-mirror /etc/april-mirror /var/lib/april-mirror
install -d -m 700 /var/lib/april-mirror/restic /var/lib/april-mirror/restore

log "готово: $(docker --version), $(docker compose version --short), restic $(restic version | cut -d' ' -f2)"
ufw status | sed -n '1,6p'
