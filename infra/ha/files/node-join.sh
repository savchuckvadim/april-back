#!/usr/bin/env bash
# Познакомить узел с соседями и подключить папку storage.
#   /opt/april/back/infra/ha/files/node-join.sh <ID>=<адрес в закрытой сети>=<имя> …   (все узлы, включая этот)
#
# Папка: двусторонняя, полная копия на каждом узле. Удалённое и перезаписанное соседом 30 дней лежит
# в /opt/april/back/storage-trash (рядом со storage, а не внутри: приложения её не видят).
# Повторный запуск приводит настройки к тем же значениям.
set -euo pipefail
. "$(dirname "$0")/common.sh"

[ "$#" -ge 2 ] || { echo "использование: node-join.sh <ID>=<адрес>=<имя> … (не меньше двух узлов)" >&2; exit 1; }
files_wait_api
ME="$(files_api /rest/system/status | jq -r .myID)"

DEVICES='[]'
SEEN_ME=no
for spec in "$@"; do
    IFS='=' read -r id addr name <<<"$spec"
    [ -n "$id" ] && [ -n "$addr" ] && [ -n "$name" ] || { echo "не разобрал «$spec»" >&2; exit 1; }
    DEVICES="$(jq -c --arg id "$id" '. + [{deviceID: $id}]' <<<"$DEVICES")"
    if [ "$id" = "$ME" ]; then
        SEEN_ME=yes
        continue
    fi
    jq -n --arg id "$id" --arg name "$name" --arg addr "tcp://$addr:22000" \
        '{deviceID: $id, name: $name, addresses: [$addr], compression: "metadata",
          introducer: false, autoAcceptFolders: false, paused: false}' \
        | files_api "/rest/config/devices/$id" -X PUT -d @- >/dev/null
done
[ "$SEEN_ME" = yes ] || { echo "в списке нет этого узла ($ME)" >&2; exit 1; }

# Метка папки: без неё Syncthing считает, что диск не подключён, и ничего не трогает
mkdir -p "$FILES_STORAGE/.stfolder"
# Файлы-замки LibreOffice живут секунды и нужны только на своём узле
[ -f "$FILES_STORAGE/.stignore" ] || printf '%s\n' '// не синхронизируется: замки LibreOffice' '(?d).~lock.*' >"$FILES_STORAGE/.stignore"

# Полная сверка раз в минуту, а не раз в час: Syncthing 1.29.5 перестаёт следить за папкой, которую
# удалили и создали заново под тем же именем, — новые файлы в ней он видит только при сверке.
# Сверка 2,3 тыс. файлов занимает меньше секунды (содержимое не перечитывается, только даты и размеры).
jq -n --arg id "$FILES_FOLDER" --arg path "$FILES_STORAGE" --arg trash "$FILES_TRASH" --argjson devices "$DEVICES" \
    '{id: $id, label: "storage", path: $path, type: "sendreceive", devices: $devices,
      rescanIntervalS: 60, fsWatcherEnabled: true, fsWatcherDelayS: 5,
      ignorePerms: false, maxConflicts: 10, paused: false,
      minDiskFree: {value: 5, unit: "GB"},
      versioning: {type: "trashcan", params: {cleanoutDays: "30"}, cleanupIntervalS: 86400,
                   fsPath: $trash, fsType: "basic"}}' \
    | files_api "/rest/config/folders/$FILES_FOLDER" -X PUT -d @- >/dev/null

echo "$(hostname): папка $FILES_FOLDER подключена, соседей: $(($# - 1))"
