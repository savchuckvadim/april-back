#!/usr/bin/env bash
# Проверить сборщик журналов: настройки читаются, разбор и маскирование верны. Ничего не отправляет.
#   infra/ha/logs/test.sh             нужен Docker на этой машине
#   infra/ha/logs/test.sh <ssh-хост>  то же на сервере
# Файлы идут потоком в одноразовый контейнер без сети: на диске сервера ничего не остаётся.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"

IMAGE=$(sed -n 's/^ *image: *//p' compose.yml)
INSIDE='mkdir -p /etc/vector/secrets && cd /etc/vector/secrets &&
printf u > user && printf p > password &&
cd /t && tar -xf - && vector validate --no-environment vector.yaml && vector test vector.yaml vector.tests.yaml'
RUN=(docker run --rm -i --network none --tmpfs /t -e LOGS_NODE=node9 --entrypoint sh "$IMAGE" -c "$INSIDE")

pack() { tar -cf - vector.yaml vector.tests.yaml; }
if [ -n "${1:-}" ]; then pack | ssh -o BatchMode=yes "$1" "$(printf '%q ' "${RUN[@]}")"; else pack | "${RUN[@]}"; fi
