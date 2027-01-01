#!/usr/bin/env bash
# Разложить файлы отказоустойчивой схемы на узел. Ничего не запускает и не трогает данные:
# только кладёт файлы из запушенной ветки и создаёт сеть Docker. Запуск — по README.
#
#   infra/ha/provision.sh <ssh-хост> [ветка-бэка]     # по умолчанию origin/monorepo
#   infra/ha/provision.sh <ssh-хост> HEAD             # из текущего коммита, ещё не запушенного
#
# На узле получается:
#   /opt/april/cluster/      compose cluster (MySQL, Router, Redis, Sentinel) + скрипты
#   /opt/april/back/infra/   infra из репозитория: прод-compose бэка и дополнение infra/ha/back
# .env, ключи, WireGuard и данные — не трогаются: их готовят на узле вручную (README).
# Повторный запуск безопасен: обновляет только файлы из репозитория.
set -euo pipefail

HOST="${1:?укажи ssh-хост узла}"
REF="origin/${2:-monorepo}"
[ "${2:-}" != HEAD ] || REF=HEAD
REPO="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

echo "== файлы из $REF"
[ "$REF" = HEAD ] || git -C "$REPO" fetch -q origin "${REF#origin/}"
# autocrlf=false: на Windows git archive иначе отдаёт все файлы с CRLF, а на сервере нужен только LF
# (24.12.2026 CR попали в порты приложений и таблицы nginx)
git -C "$REPO" -c core.autocrlf=false archive "$REF" infra | tar -x -C "$TMP"
# Windows-checkout может дать CRLF — на сервере только LF
find "$TMP" -type f \( -name '*.sh' -o -name '*.yml' -o -name '*.cnf' \) -exec sed -i 's/\r$//' {} +
# Отметка версии: по ней выкладка из GitHub (node/ci-gate.sh, ping) видит, из какого коммита файлы infra узла,
# и отказывается раскладывать приложения, если с тех пор менялись compose или скрипты узла
git -C "$REPO" rev-parse "$REF^{commit}" >"$TMP/infra/.ref"

echo "== кладу на $HOST"
tar -C "$TMP" -czf - infra | ssh -o BatchMode=yes "$HOST" 'set -e
    install -d -m 755 /opt/april /opt/april/cluster /opt/april/back
    rm -rf /opt/april/back/infra.new && mkdir /opt/april/back/infra.new
    tar -xzf - -C /opt/april/back/infra.new --strip-components=1
    rm -rf /opt/april/back/infra && mv /opt/april/back/infra.new /opt/april/back/infra
    # cluster: файлы из репозитория обновляются, .env узла остаётся
    cp -a /opt/april/back/infra/ha/cluster/. /opt/april/cluster/
    # бит исполнения из git с Windows приезжает не у всех скриптов
    find /opt/april/cluster /opt/april/back/infra -name "*.sh" -exec chmod +x {} +
    docker network inspect april >/dev/null 2>&1 || docker network create april >/dev/null
    echo "готово: /opt/april/cluster, /opt/april/back/infra; сеть april есть"
    # Папка infra заменена целиком: сервер мониторинга держит прежние файлы, пока контейнеры не пересозданы
    # (31.12.2026 Grafana так потеряла папку с дашбордами узлов)
    if [ -n "$(docker ps -q --filter name=^monitoring-grafana)" ]; then
        echo "ДАЛЬШЕ: мониторинг работает на прежних файлах, пересоздать:"
        echo "  docker compose --env-file /opt/april/monitoring/.env -f /opt/april/back/infra/ha/monitoring/compose.yml up -d --no-deps --force-recreate prometheus grafana blackbox"
    fi
    [ -f /opt/april/cluster/.env ] || echo "ДАЛЬШЕ: /opt/april/cluster/.env по .env.example (права 600), затем README «Узел: первый запуск»"'
