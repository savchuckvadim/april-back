#!/usr/bin/env bash
# Подготовить новый узел с рабочей машины: отправить на сервер bootstrap.sh, выполнить его
# и замерить то, от чего зависит роль узла — задержку до соседей и скорость записи диска.
#
#   infra/ha/node/new-node.sh <ssh-хост> --node 3 --role voter [--ssh-key "ssh-ed25519 …"]… [--ping <адрес соседа>]…
#   infra/ha/node/new-node.sh april-three --node 3 --role voter --name april-three --ping <адрес узла 2>
# Роли: full — приложения и база, voter — только база, monitor — сервер мониторинга (--node 10).
#
# Нужно заранее: на сервере Ubuntu и вход root по ключу (ssh <ssh-хост> работает без пароля).
# Повторный запуск безопасен. Адреса соседей в репозиторий не пишем — он публичный.
set -euo pipefail

HOST="${1:?укажи ssh-хост узла}"
shift
HERE="$(cd "$(dirname "$0")" && pwd)"
REMOTE_ARGS=()
PEERS=()
while [ $# -gt 0 ]; do
    case "$1" in
        --ping) PEERS+=("${2:?--ping: адрес соседа}"); shift 2 ;;
        --node|--role|--name|--ssh-key) REMOTE_ARGS+=("$1" "${2:?$1: нужно значение}"); shift 2 ;;
        *) echo "непонятный аргумент: $1" >&2; exit 1 ;;
    esac
done

echo "== подготовка $HOST"
# Аргументы экранируются для удалённой оболочки: в ключе есть пробелы
# Файлом, а не через stdin: установка пакетов может прочитать stdin и «съесть» остаток скрипта.
# Копия остаётся на узле — подготовку можно повторить и с самого сервера
sed 's/\r$//' "$HERE/bootstrap.sh" |
    ssh -o BatchMode=yes "$HOST" 'mkdir -p /opt/april && cat > /opt/april/bootstrap.sh && chmod 700 /opt/april/bootstrap.sh'
ssh -o BatchMode=yes "$HOST" "bash /opt/april/bootstrap.sh $(printf '%q ' "${REMOTE_ARGS[@]}")"

echo
echo "== замеры"
for peer in "${PEERS[@]}"; do
    # Между полными узлами нужно 1–3 мс; до голосующего допустимо больше
    ssh -o BatchMode=yes "$HOST" "ping -c 10 -q $(printf '%q' "$peer") | tail -1" | sed "s|^|задержка до $peer: |"
done
# 2000 записей по 4 КБ с подтверждением каждой — так пишет база. На SSD — секунды; десятки секунд — диск медленный
ssh -o BatchMode=yes "$HOST" 'dd if=/dev/zero of=/root/.april-disk-test bs=4k count=2000 oflag=dsync 2>&1 | tail -1; rm -f /root/.april-disk-test' |
    sed 's|^|диск, 2000 записей с подтверждением: |'

cat <<'EOF'

== дальше (infra/ha/README.md, «Новый узел с нуля»)
1. WireGuard: открытый ключ узла напечатан выше — вписать соседям, собрать wg0.conf (wireguard/README.md)
2. Файлы: infra/ha/provision.sh <ssh-хост>
3. /opt/april/cluster/.env по .env.example (права 600); на голосующем — COMPOSE_FILE=compose.voter.yml
4. Запуск и вход в кластер — README, «Узел: первый запуск»
EOF
