#!/usr/bin/env bash
# Syncthing для папки storage на узлах — с рабочей машины: поставить, познакомить узлы, подключить папку.
#   infra/ha/files/setup.sh <ssh-хост>:<номер узла> <ssh-хост>:<номер узла> …
#
# Берёт скрипты из HEAD (только закоммиченное). Перед запуском папки storage на узлах должны совпадать:
# иначе Syncthing начнёт сводить различия сам (новее — побеждает, проигравшее уходит в storage-trash).
# Повторный запуск безопасен: добавить узел — перечислить все узлы, включая новый.
set -euo pipefail

[ "$#" -ge 2 ] || { echo "использование: setup.sh <ssh-хост>:<номер узла> … (не меньше двух)" >&2; exit 1; }
cd "$(dirname "$0")/../../.."
DIR=/opt/april/back/infra/ha/files

PEERS=()
for spec in "$@"; do
    host="${spec%%:*}"; node="${spec##*:}"
    [[ "$node" =~ ^[0-9]+$ ]] || { echo "не разобрал «$spec»: ожидается <ssh-хост>:<номер узла>" >&2; exit 1; }
    # core.autocrlf=false: на Windows архив иначе уходит с переводами строк CRLF
    git -c core.autocrlf=false archive HEAD infra/ha/files | ssh "$host" 'tar -x -C /opt/april/back'
    id="$(ssh "$host" "bash $DIR/node-install.sh" | tee /dev/stderr | sed -n 's/^ID=//p')"
    [ -n "$id" ] || { echo "$host: не получил идентификатор узла" >&2; exit 1; }
    PEERS+=("$id=10.10.0.$node=node$node")
done

for spec in "$@"; do
    ssh "${spec%%:*}" "bash $DIR/node-join.sh ${PEERS[*]}"
done

sleep 15
for spec in "$@"; do
    ssh "${spec%%:*}" "bash $DIR/status.sh" || true
done
