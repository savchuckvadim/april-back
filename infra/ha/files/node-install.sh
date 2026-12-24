#!/usr/bin/env bash
# Syncthing на узле для папки storage: пакет, ключи узла, служба april-files.
#   /opt/april/back/infra/ha/files/node-install.sh        (от root)
#
# Слушает только адрес закрытой сети (WG_IP из /opt/april/back/node.env). Обнаружение, ретрансляторы,
# NAT и отчёты выключаются в настройках до первого запуска — наружу Syncthing не обращается.
# Папку не подключает: это делает node-join.sh, когда известны соседи. Повторный запуск ничего не меняет.
# Последняя строка вывода — «ID=<идентификатор узла>».
set -euo pipefail
. "$(dirname "$0")/common.sh"

[ "$(id -u)" = 0 ] || { echo "нужен root" >&2; exit 1; }
WG_IP="$(sed -n 's/^WG_IP=//p' /opt/april/back/node.env | tr -d '\r')"
[ -n "$WG_IP" ] || { echo "нет WG_IP в /opt/april/back/node.env" >&2; exit 1; }
[ -d "$FILES_STORAGE" ] || { echo "нет папки $FILES_STORAGE" >&2; exit 1; }

if ! command -v syncthing >/dev/null; then
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -q >/dev/null
    apt-get install -y -q -o DPkg::Lock::Timeout=300 syncthing >/dev/null
fi

install -d -m 700 "$FILES_HOME"
install -d -m 755 "$FILES_TRASH"

C="$FILES_HOME/config.xml"
if [ ! -f "$C" ]; then
    syncthing generate --home="$FILES_HOME" --no-default-folder --skip-port-probing >/dev/null
    sed -i \
        -e "s#<listenAddress>default</listenAddress>#<listenAddress>tcp://$WG_IP:22000</listenAddress>#" \
        -e 's#<globalAnnounceEnabled>true<#<globalAnnounceEnabled>false<#' \
        -e 's#<localAnnounceEnabled>true<#<localAnnounceEnabled>false<#' \
        -e 's#<relaysEnabled>true<#<relaysEnabled>false<#' \
        -e 's#<natEnabled>true<#<natEnabled>false<#' \
        -e 's#<crashReportingEnabled>true<#<crashReportingEnabled>false<#' \
        -e 's#<urAccepted>0<#<urAccepted>-1<#' \
        -e 's#<autoUpgradeIntervalH>[0-9]*<#<autoUpgradeIntervalH>0<#' \
        "$C"
    echo "созданы ключи и настройки Syncthing"
fi

# Запускать только если всё «внешнее» выключено: иначе узел объявит себя серверам обнаружения
for t in globalAnnounceEnabled localAnnounceEnabled relaysEnabled natEnabled crashReportingEnabled; do
    grep -q "<$t>false</$t>" "$C" || { echo "в $C не выключено $t — служба не запущена" >&2; exit 1; }
done
grep -q "<listenAddress>tcp://$WG_IP:22000</listenAddress>" "$C" \
    || { echo "в $C адрес приёма не $WG_IP:22000 — служба не запущена" >&2; exit 1; }
grep -q '<address>127.0.0.1:8384</address>' "$C" \
    || { echo "в $C панель управления не на 127.0.0.1:8384 — служба не запущена" >&2; exit 1; }

cat >/etc/systemd/system/april-files.service <<UNIT
[Unit]
Description=April: синхронизация storage между узлами (Syncthing)
After=network-online.target wg-quick@wg0.service
Wants=network-online.target

[Service]
ExecStart=/usr/bin/syncthing serve --home=$FILES_HOME --no-browser --no-restart --no-upgrade --logflags=0
Restart=on-failure
RestartSec=10
SuccessExitStatus=3 4
RestartForceExitStatus=3 4
Environment=HOME=/root
# Синхронизация не должна мешать приложениям: низкий приоритет процессора и диска, предел памяти
Nice=10
IOSchedulingClass=best-effort
IOSchedulingPriority=7
MemoryMax=1G
ProtectSystem=strict
ReadWritePaths=$FILES_HOME $FILES_STORAGE $FILES_TRASH
PrivateTmp=yes
NoNewPrivileges=yes

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now april-files >/dev/null 2>&1
files_wait_api

echo "ID=$(files_api /rest/system/status | jq -r .myID)"
