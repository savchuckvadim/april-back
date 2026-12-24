#!/usr/bin/env bash
# Состояние синхронизации storage на этом узле: связь с соседями и сколько файлов ждёт загрузки.
#   /opt/april/back/infra/ha/files/status.sh
set -euo pipefail
. "$(dirname "$0")/common.sh"

files_api /rest/system/ping >/dev/null 2>&1 || { echo "$(hostname): Syncthing не отвечает (systemctl status april-files)"; exit 1; }
NAMES="$(files_api /rest/config/devices | jq -c 'map({(.deviceID): .name}) | add')"
ME="$(files_api /rest/system/status | jq -r .myID)"

echo "$(hostname):"
files_api /rest/system/connections | jq -r --argjson names "$NAMES" --arg me "$ME" '
    .connections | to_entries[] | select(.key != $me)
    | "  сосед \($names[.key] // .key[0:7]): \(if .value.connected then "на связи" else "НЕТ СВЯЗИ" end)"'
files_api "/rest/db/status?folder=$FILES_FOLDER" | jq -r '
    "  папка: \(.state); файлов здесь \(.localFiles) из \(.globalFiles); ждут загрузки \(.needFiles); ошибок \(.pullErrors // 0)"'
files_api "/rest/folder/errors?folder=$FILES_FOLDER" | jq -r '(.errors // [])[:5][] | "  ошибка: \(.path): \(.error)"'
