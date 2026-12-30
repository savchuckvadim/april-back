#!/usr/bin/env bash
# Подготовить чистый Ubuntu-сервер под узел отказоустойчивой схемы. Запускается на узле от root.
# Повторный запуск безопасен: каждый шаг сначала проверяет, сделан ли он.
#
#   bootstrap.sh --node 3 --role voter
#   bootstrap.sh --node 1 --role full --name april-one --ssh-key "ssh-ed25519 AAAA… владелец"
#   bootstrap.sh --node 10 --role monitor          сервер мониторинга (infra/ha/monitoring)
# С рабочей машины удобнее: infra/ha/node/new-node.sh <ssh-хост> --node 3 --role voter
#
# Что делает: часовой пояс и время, пакеты (Docker из архива Ubuntu, WireGuard, ufw), настройки Docker
# (порт без явного адреса — только на 127.0.0.1, зеркало образов, ротация журналов, ежедневная чистка старых образов),
# замок выхода контейнеров в интернет (на полном узле; до переезда закрыт),
# подкачка и swappiness,
# вход по SSH только по ключам, ufw, автоматические обновления безопасности без перезагрузки,
# ключи WireGuard. Чего не делает: не пишет wg0.conf (нужны ключи соседей — wireguard/README.md),
# не трогает .env, пароли и данные, ничего не запускает из кластера; не ставит fail2ban, запрет входа
# к контейнерам с внешнего интерфейса и права на файлы с секретами — это делает и всё вместе проверяет
# security.sh рядом (new-node.sh выполняет его следом, требования — infra/ha/SECURITY.md).
# Порядок дальше — infra/ha/README.md, «Узел: первый запуск».
set -euo pipefail

NODE=""
ROLE=""
SRV_NAME=""
SSH_KEYS=()
WG_PORT=51820

usage() {
    sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'
    exit 1
}

while [ $# -gt 0 ]; do
    case "$1" in
        --node) NODE="${2:-}"; shift 2 ;;
        --role) ROLE="${2:-}"; shift 2 ;;
        --name) SRV_NAME="${2:-}"; shift 2 ;;
        --ssh-key) SSH_KEYS+=("${2:-}"); shift 2 ;;
        -h|--help) usage ;;
        *) echo "непонятный аргумент: $1" >&2; usage ;;
    esac
done

log() { printf '\n== %s\n' "$*"; }
warn() { printf '!! %s\n' "$*" >&2; }
die() { printf 'ОШИБКА: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "запускать от root"
[[ "$NODE" =~ ^([1-9]|10)$ ]] || die "--node: номер 1–9 для узлов, 10 для сервера мониторинга (адрес WireGuard 10.10.0.N)"
[[ "$ROLE" =~ ^(full|voter|monitor)$ ]] || die "--role: full (приложения + база), voter (только база) или monitor (сервер мониторинга)"

[ -z "$SRV_NAME" ] || [[ "$SRV_NAME" =~ ^[a-z][a-z0-9-]{1,30}$ ]] || die "--name: короткое имя сервера без точек, например april-three"

# ---------- проверки ----------
log "проверки"
# os-release задаёт свои переменные (NAME, ID, VERSION…): свои имена с ними не должны совпадать
. /etc/os-release
[ "${ID:-}" = ubuntu ] || die "нужна Ubuntu, а тут ${PRETTY_NAME:-неизвестно}"
VIRT="$(systemd-detect-virt 2>/dev/null || true)"
case "$VIRT" in
    openvz|lxc|lxc-libvirt) die "виртуализация $VIRT: Docker и WireGuard в таком контейнере не работают, нужен KVM" ;;
esac
echo "система: $PRETTY_NAME, виртуализация: ${VIRT:-нет}, узел $NODE, роль $ROLE"
MEM_GB="$(awk '/^MemTotal:/{printf "%.0f", $2/1048576}' /proc/meminfo)"
echo "ядра: $(nproc), память: $MEM_GB ГБ, свободно на /: $(df -h / | awk 'NR==2{print $4}')"
# Тариф «12 ГБ» система видит как 11 ГиБ
if [ "$ROLE" = full ] && [ "$MEM_GB" -lt 11 ]; then
    warn "полному узлу мало памяти: на нём и приложения, и MySQL"
fi

# Узел ставится на чистую Ubuntu. Панель хостинга (ISPmanager и подобные) приносит свои nginx,
# базу, почту, FTP и DNS: они занимают 80/443/3306 и память и открывают лишние порты.
# Свои сервисы (Docker, nginx узла) в список не входят — повторный запуск проходит.
FOREIGN=""
for unit in ihttpd mariadb mysql apache2 exim4 postfix dovecot proftpd vsftpd named; do
    if systemctl is-active --quiet "$unit" 2>/dev/null; then FOREIGN="$FOREIGN $unit"; fi
done
if [ -d /usr/local/mgr5 ]; then FOREIGN="$FOREIGN панель-ISPmanager"; fi
if [ -n "$FOREIGN" ] && [ "${ALLOW_FOREIGN:-}" != 1 ]; then
    die "сервер не чистый, работают:$FOREIGN. Переустановить Ubuntu в кабинете хостера без панели и без предустановленного ПО, потом запустить снова. Обход на свой риск: ALLOW_FOREIGN=1 bash /opt/april/bootstrap.sh …"
fi

# Живой сервер с контейнерами — не новый узел. Ниже скрипт переписывает daemon.json и перезапускает
# Docker: на сервере без live-restore это останавливает все контейнеры (так было бы на проде).
# Свой узел узнаём по отметке /etc/april/node — её ставит конец первого запуска, повторный проходит.
NODE_MARK=/etc/april/node
if [ -f "$NODE_MARK" ]; then
    MARK_NODE="$(sed -n 's/^node=//p' "$NODE_MARK")"
    if [ "$MARK_NODE" != "$NODE" ] && [ "${ALLOW_FOREIGN:-}" != 1 ]; then
        die "этот сервер уже подготовлен как узел $MARK_NODE, а запрошен узел $NODE — не тот сервер? Ничего не изменено. Обход на свой риск: ALLOW_FOREIGN=1 bash /opt/april/bootstrap.sh …"
    fi
elif command -v docker >/dev/null 2>&1; then
    HAVE_CONTAINERS="$({ docker ps -aq 2>/dev/null || true; } | wc -l)"
    if [ "$HAVE_CONTAINERS" -gt 0 ] && [ "${ALLOW_FOREIGN:-}" != 1 ]; then
        die "на сервере уже есть контейнеры Docker ($HAVE_CONTAINERS шт.), а отметки узла $NODE_MARK нет: это не новый узел (не рабочий ли это сервер?). Скрипт перезапустил бы Docker и остановил их. Ничего не изменено. Обход на свой риск: ALLOW_FOREIGN=1 bash /opt/april/bootstrap.sh …"
    fi
fi

# ---------- имя сервера ----------
# Хостер называет сервер по домену из заказа и вписывает это имя в /etc/hosts на публичный адрес.
# На узле такое имя вредно: рабочий домен открывался бы «в себя», минуя DNS и сторожей.
CUR_NAME="$(hostname)"
if [ -n "$SRV_NAME" ] && [ "$CUR_NAME" != "$SRV_NAME" ]; then
    log "имя сервера"
    hostnamectl set-hostname "$SRV_NAME"
    # строки /etc/hosts со старым именем убираем (localhost не трогаем)
    if [ "$CUR_NAME" != localhost ]; then
        sed -i -E "/(^|[[:space:]])${CUR_NAME//./\\.}([[:space:]]|\$)/d" /etc/hosts
    fi
    echo "имя сервера: $CUR_NAME → $SRV_NAME"
fi
if [ -n "$SRV_NAME" ]; then
    grep -qE "^127\.0\.1\.1[[:space:]]+$SRV_NAME([[:space:]]|\$)" /etc/hosts || echo "127.0.1.1 $SRV_NAME" >> /etc/hosts
    # cloud-init, если он есть, не должен вернуть прежнее имя при перезагрузке
    if [ -d /etc/cloud/cloud.cfg.d ]; then
        printf 'preserve_hostname: true\nmanage_etc_hosts: false\n' > /etc/cloud/cloud.cfg.d/99-april-hostname.cfg
    fi
fi
case "$(hostname)" in
    *.*) warn "имя сервера «$(hostname)» похоже на домен — задать короткое: --name april-<хостер>" ;;
esac

# ---------- время ----------
log "часовой пояс и синхронизация времени"
timedatectl set-timezone Europe/Moscow
timedatectl set-ntp true 2>/dev/null || warn "служба синхронизации времени не найдена — поставить chrony"
# Время важно: подписи сторожей и кластер базы не терпят расхождения часов
timedatectl show -p NTPSynchronized --value | grep -q yes || warn "время ещё не синхронизировано — проверить позже: timedatectl"

# ---------- пакеты ----------
log "пакеты"
export DEBIAN_FRONTEND=noninteractive
# Зеркало архива у хостера бывает посреди синхронизации — повторяем
for attempt in 1 2 3 4 5; do
    if apt-get update -qq -o DPkg::Lock::Timeout=300 -o APT::Update::Error-Mode=any; then break; fi
    [ "$attempt" = 5 ] && die "apt-get update не прошёл за 5 попыток"
    echo "apt-get update: попытка $attempt не удалась, жду 30 с"; sleep 30
done
# Docker — из архива Ubuntu: download.docker.com из России бывает недоступен
# На свежем сервере пакеты может держать автообновление — ждём блокировку до 5 минут
apt-get install -y -q -o DPkg::Lock::Timeout=300 ca-certificates curl jq rsync wireguard-tools ufw unattended-upgrades \
    docker.io docker-compose-v2 >/dev/null
systemctl enable --now docker >/dev/null
echo "docker: $(docker --version | cut -d, -f1), compose: $(docker compose version --short)"

# ---------- Docker ----------
log "настройки Docker"
DAEMON_JSON='{
  "ip": "127.0.0.1",
  "default-network-opts": { "bridge": { "com.docker.network.bridge.host_binding_ipv4": "127.0.0.1" } },
  "registry-mirrors": ["https://mirror.gcr.io"],
  "log-driver": "json-file",
  "log-opts": { "max-size": "50m", "max-file": "3" },
  "live-restore": true
}'
# ip и default-network-opts: порт, опубликованный без явного адреса, открывается только на 127.0.0.1.
#   Docker обходит ufw — порт «на всех адресах» был бы виден из интернета. Сам по себе ip действует
#   только на сеть Docker по умолчанию; сетям compose и нашей april то же задаёт default-network-opts,
#   и только тем, что созданы после настройки (проверено 23.12.2026 на Docker 29.1.3: без него порт
#   в сети april открывался на 0.0.0.0). Наши compose-файлы адрес пишут явно (127.0.0.1 или адрес
#   WireGuard) — это страховка от забытого адреса. База, Redis и Sentinel — в сети хоста, слушают
#   WireGuard сами;
# registry-mirrors: Docker Hub из России часто висит — зеркало Google;
# log-opts: журналы контейнеров не съедают диск;
# live-restore: перезапуск самого Docker не останавливает контейнеры
if [ "$(cat /etc/docker/daemon.json 2>/dev/null)" != "$DAEMON_JSON" ]; then
    printf '%s\n' "$DAEMON_JSON" > /etc/docker/daemon.json.new
    if ! dockerd --validate --config-file /etc/docker/daemon.json.new >/dev/null 2>&1; then
        rm -f /etc/docker/daemon.json.new
        die "Docker не принял новые настройки (dockerd --validate): daemon.json не тронут, Docker не перезапущен"
    fi
    mv /etc/docker/daemon.json.new /etc/docker/daemon.json
    systemctl restart docker
    echo "daemon.json обновлён, Docker перезапущен"
else
    echo "daemon.json уже такой"
fi
# Сеть april, созданная до настройки выше, её не получила — пересоздаём, пока к сети никто не привязан
BIND_OPT=com.docker.network.bridge.host_binding_ipv4
if ! docker network inspect april >/dev/null 2>&1; then
    docker network create april >/dev/null
elif [ "$(docker network inspect april -f "{{index .Options \"$BIND_OPT\"}}")" != 127.0.0.1 ]; then
    if [ -z "$(docker ps -aq --filter network=april)" ]; then
        docker network rm april >/dev/null && docker network create april >/dev/null
        echo "сеть april пересоздана: порт без явного адреса в ней теперь только на 127.0.0.1"
    else
        warn "сеть april создана до этой настройки и занята контейнерами: порт без явного адреса в ней откроется на всех адресах. Пересоздать при остановленных приложениях: docker network rm april && docker network create april"
    fi
fi
echo "сеть Docker april есть"

# ---------- выход контейнеров в интернет ----------
# До переезда узел работает рядом с действующим продом: приложения на нём запущены в режиме ожидания
# (APP_ROLE=standby). Замок — вторая защита: даже если по ошибке запустится крон или очередь,
# контейнер не достучится ни до Битрикса, ни до Telegram. Закрыт только выход через внешний
# интерфейс: база, Redis и соседи по WireGuard доступны; сам сервер (apt, docker pull) не ограничен.
# В день переезда — april-egress open на каждом узле. Состояние переживает перезагрузку.
if [ "$ROLE" = full ]; then
    log "замок выхода контейнеров в интернет"
    cat > /usr/local/sbin/april-egress <<'EOF'
#!/usr/bin/env bash
# Замок на выход контейнеров узла April в интернет: april-egress close|open|apply|status
# Ставится infra/ha/node/bootstrap.sh; apply выполняет служба april-egress после старта Docker.
set -euo pipefail
STATE_FILE=/etc/april/egress
TAG=april-egress
ext_if() { ip -4 route get 1.1.1.1 | awk '{for (i = 1; i < NF; i++) if ($i == "dev") print $(i + 1)}'; }
remove_rules() {
    local rule
    while rule=$(iptables -S DOCKER-USER 2>/dev/null | grep -- "--comment $TAG" | head -n1) && [ -n "$rule" ]; do
        # shellcheck disable=SC2086
        iptables ${rule/#-A /-D }
    done
}
add_rules() {
    local out
    out=$(ext_if)
    [ -n "$out" ] || { echo "не найден внешний интерфейс" >&2; exit 1; }
    iptables -N DOCKER-USER 2>/dev/null || true
    # Только новые исходящие соединения: ответы на входящие через nginx проходят
    iptables -I DOCKER-USER 1 -o "$out" -m conntrack --ctstate NEW -m comment --comment "$TAG" -j REJECT
}
case "${1:-status}" in
    close) remove_rules; add_rules; echo closed > "$STATE_FILE"; echo "выход контейнеров в интернет закрыт" ;;
    open) remove_rules; echo open > "$STATE_FILE"; echo "выход контейнеров в интернет открыт" ;;
    apply) remove_rules; [ "$(cat "$STATE_FILE" 2>/dev/null || echo closed)" = open ] || add_rules ;;
    status) if iptables -S DOCKER-USER 2>/dev/null | grep -q -- "--comment $TAG"; then echo closed; else echo open; fi ;;
    *) echo "использование: april-egress close|open|apply|status" >&2; exit 2 ;;
esac
EOF
    chmod 755 /usr/local/sbin/april-egress
    cat > /etc/systemd/system/april-egress.service <<'EOF'
[Unit]
Description=April: замок выхода контейнеров в интернет
After=docker.service
Requires=docker.service
[Service]
Type=oneshot
ExecStart=/usr/local/sbin/april-egress apply
RemainAfterExit=yes
[Install]
WantedBy=multi-user.target
EOF
    install -d -m 700 /etc/april
    # Новый узел — закрыт; на уже настроенном состояние не меняем
    [ -f /etc/april/egress ] || echo closed > /etc/april/egress
    systemctl daemon-reload
    systemctl enable april-egress.service >/dev/null 2>&1
    systemctl restart april-egress.service
    echo "выход контейнеров в интернет: $(/usr/local/sbin/april-egress status) (сменить: april-egress open|close)"
fi

# Чистка образов. Простого docker image prune мало: выкладка тянет наши образы по номеру коммита
# (IMAGE_TAG), поэтому старая версия остаётся С ИМЕНЕМ и «безымянной» не становится — prune её не видит,
# и версии копятся, пока не кончится диск. Поэтому свой скрипт: у каждого образа april-* остаются
# KEEP самых свежих версий (текущая и предыдущая — откат без обращения к GHCR), остальные удаляются.
# Если после этого свободно меньше MIN_FREE_GB — предыдущая версия тоже удаляется: одна версия всех
# образов сейчас ≈ 40 ГБ, и столько же нужно свободного места, чтобы скачать следующую выкладку.
# Безопасно в любой момент, в том числе во время выкладки: образ, на котором есть хоть один контейнер
# (работающий или остановленный), Docker удалить не даст; скачиваемый образ ещё не образ.
cat > /usr/local/sbin/april-image-clean <<'EOF'
#!/usr/bin/env bash
# Чистка образов Docker на узле April: безымянные + старые версии образов april-* (кроме KEEP свежих).
# Ставится infra/ha/node/bootstrap.sh; запускается таймером april-image-clean и в конце выкладки.
set -uo pipefail
KEEP="${KEEP:-2}"
MIN_FREE_GB="${MIN_FREE_GB:-40}"
removed=0
# Во время выкладки не чистим: удалились бы слои образа, который сейчас скачивается
if [ -z "${APRIL_DEPLOY_LOCKED:-}" ]; then
    exec 9>/run/lock/april-deploy.lock
    flock -n 9 || { echo "идёт выкладка — чистка образов пропущена"; exit 0; }
fi
free_gb() { df --output=avail -BG / | tail -1 | tr -dc '0-9'; }
# Удалить у каждого образа april-* всё, кроме $1 самых свежих версий
clean() {
  local keep="$1" repo ref
  while IFS= read -r repo; do
    [ -n "$repo" ] || continue
    # Свежие сверху. Считаем разные образы (ID), а не имена: у одного образа бывает два имени
    while IFS= read -r ref; do
        [ -n "$ref" ] || continue
        if docker rmi "$ref" >/dev/null 2>&1; then removed=$((removed + 1)); echo "удалён $ref"; fi
    done < <(docker images "$repo" --format '{{.CreatedAt}}\t{{.ID}}\t{{.Repository}}:{{.Tag}}' | sort -r |
        awk -F'\t' -v keep="$keep" '!($2 in seen) { seen[$2] = ++n } seen[$2] > keep && $3 !~ /:<none>$/ { print $3 }')
  done < <(docker images --format '{{.Repository}}' | grep -E '/april-[a-z0-9-]+$' | sort -u)
}

docker image prune -f >/dev/null 2>&1 || true
clean "$KEEP"
if [ "$KEEP" -gt 1 ] && [ "$(free_gb)" -lt "$MIN_FREE_GB" ]; then
    echo "свободно меньше $MIN_FREE_GB ГБ — предыдущие версии тоже удаляю"
    clean 1
fi
echo "чистка образов: удалено версий $removed, свободно на /: $(free_gb) ГБ"
[ "$(free_gb)" -ge "$MIN_FREE_GB" ] || echo "ВНИМАНИЕ: и после чистки свободно меньше $MIN_FREE_GB ГБ — следующая выкладка может не поместиться" >&2
EOF
chmod 755 /usr/local/sbin/april-image-clean
cat > /etc/systemd/system/april-image-clean.service <<'EOF'
[Unit]
Description=April: удалить старые версии образов Docker
[Service]
Type=oneshot
ExecStart=/usr/local/sbin/april-image-clean
EOF
cat > /etc/systemd/system/april-image-clean.timer <<'EOF'
[Unit]
Description=April: ежедневная чистка старых образов Docker
[Timer]
OnCalendar=*-*-* 04:30
Persistent=true
[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
systemctl enable --now april-image-clean.timer >/dev/null
echo "чистка старых образов — каждую ночь в 04:30 и вручную: april-image-clean"

# ---------- память ----------
log "подкачка"
if ! swapon --show --noheadings | grep -q .; then
    fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
    grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
    echo "создан /swapfile 2 ГБ"
fi
# База не должна уходить в подкачку раньше времени: подкачка — только запас на крайний случай
cat > /etc/sysctl.d/90-april.conf <<'EOF'
vm.swappiness = 10
EOF
sysctl -q --system
echo "подкачка: $(swapon --show --noheadings | awk '{print $1" "$3}' | paste -sd, -), swappiness 10"

# Системный журнал не больше 500 МБ
install -d /etc/systemd/journald.conf.d
printf '[Journal]\nSystemMaxUse=500M\n' > /etc/systemd/journald.conf.d/90-april.conf
systemctl restart systemd-journald

# ---------- SSH ----------
log "SSH: вход только по ключам"
install -d -m 700 /root/.ssh
touch /root/.ssh/authorized_keys && chmod 600 /root/.ssh/authorized_keys
for key in "${SSH_KEYS[@]}"; do
    [[ "$key" =~ ^ssh-(ed25519|rsa)\  ]] || die "--ssh-key: ожидается открытый ключ ssh-ed25519 или ssh-rsa"
    grep -qxF "$key" /root/.ssh/authorized_keys || { echo "$key" >> /root/.ssh/authorized_keys; echo "добавлен ключ: ${key##* }"; }
done
if ! grep -qE '^ssh-' /root/.ssh/authorized_keys; then
    warn "у root нет ни одного ключа — вход по паролю НЕ выключаю, иначе на сервер будет не попасть"
else
    # Файл с меньшим номером читается первым, а в sshd побеждает первое значение — перекрывает 50-cloud-init.
    # Блок Match нужен отдельно: в образе хостера бывает свой файл с «Match User root → PasswordAuthentication yes».
    # Блок Match сильнее общих строк; из подходящих блоков действует первый по порядку файлов
    cat > /etc/ssh/sshd_config.d/10-april.conf <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
Match all
    PasswordAuthentication no
    KbdInteractiveAuthentication no
    PermitRootLogin prohibit-password
EOF
    sshd -t || die "конфиг sshd с ошибкой — ничего не перезапускаю"
    # Проверяем то, что получит root при входе снаружи: sshd -T без -C блоки Match не учитывает
    sshd -T -C user=root,host=x,addr=203.0.113.9 | grep -qx 'passwordauthentication no' ||
        die "вход root по паролю остался открыт: смотри блоки Match в /etc/ssh/sshd_config и sshd_config.d — ничего не перезапускаю"
    systemctl reload ssh 2>/dev/null || systemctl restart ssh
    echo "вход по паролю выключен; ключей у root: $(grep -cE '^ssh-' /root/.ssh/authorized_keys)"
fi

# ---------- ufw ----------
log "ufw"
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw allow 22/tcp comment 'ssh' >/dev/null
ufw allow "$WG_PORT"/udp comment 'wireguard' >/dev/null
# Внутри WireGuard — всё: база, Router, Redis, Sentinel слушают только 10.10.0.N
ufw allow in on wg0 comment 'узлы по wireguard' >/dev/null
# Контейнеры сети Docker идут к базе и Redis СВОЕГО узла через адрес 10.10.0.N, но не через wg0 —
# без правила Router и приложения не видят соседнюю базу (24.12.2026: таймаут 110 на всех трёх узлах)
if [ "$ROLE" = full ]; then
    ufw allow proto tcp from 172.16.0.0/12 to "10.10.0.$NODE" port 3306,33060,6379,26379 \
        comment 'свои контейнеры к базе и redis' >/dev/null
fi
# monitor: Grafana открывается через nginx с сертификатом
if [ "$ROLE" = full ] || [ "$ROLE" = monitor ]; then
    ufw allow 80/tcp comment 'http' >/dev/null
    ufw allow 443/tcp comment 'https' >/dev/null
fi
ufw --force enable >/dev/null
ufw status | sed -n '1,20p'

# ---------- обновления ----------
log "автоматические обновления безопасности"
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
# Узел базы не перезагружается сам: перезагрузка — только по регламенту, по одному узлу
# Docker сам не обновляется: иначе все узлы перезапустили бы контейнеры в одно утро
cat > /etc/apt/apt.conf.d/52april-unattended <<'EOF'
Unattended-Upgrade::Automatic-Reboot "false";
Unattended-Upgrade::Package-Blacklist {
    "docker.io";
    "containerd";
    "runc";
};
EOF
echo "обновления безопасности ставятся сами; перезагрузка и обновление Docker — вручную, по одному узлу"

# ---------- WireGuard ----------
log "WireGuard"
install -d -m 700 /etc/wireguard
# Имена файлов — как в wireguard/README.md
if [ ! -s /etc/wireguard/private.key ]; then
    (umask 077 && wg genkey > /etc/wireguard/private.key)
    echo "сгенерирован ключ узла (закрытая часть не покидает сервер)"
fi
wg pubkey < /etc/wireguard/private.key > /etc/wireguard/public.key
echo "адрес узла в WireGuard: 10.10.0.$NODE"
echo "ОТКРЫТЫЙ КЛЮЧ УЗЛА (вписать соседям): $(cat /etc/wireguard/public.key)"
[ -f /etc/wireguard/wg0.conf ] || echo "wg0.conf ещё нет — собрать по infra/ha/wireguard/README.md"

install -d -m 755 /opt/april
# Отметка «это наш узел»: по ней повторный запуск отличает свой сервер от чужого с контейнерами
install -d -m 700 /etc/april
printf 'node=%s\nrole=%s\n' "$NODE" "$ROLE" > "$NODE_MARK"
SECURITY="$(cd "$(dirname "$0")" && pwd)/security.sh"
[ ! -f "$SECURITY" ] || echo "безопасность: new-node.sh дальше выполнит security.sh сам; если bootstrap.sh запущен вручную — выполнить: bash $SECURITY apply"
log "готово: узел $NODE ($ROLE). Дальше — infra/ha/README.md, «Узел: первый запуск»"
