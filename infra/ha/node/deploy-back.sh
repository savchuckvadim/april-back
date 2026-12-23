#!/usr/bin/env bash
# Обновить приложения бэка на ЭТОМ узле до заданной версии образов. Запускается на узле от root —
# руками или выкладкой (.github/workflows/deploy-ha.yml), которая обходит узлы по одному.
#
#   deploy-back.sh <тег образов> all
#   deploy-back.sh <тег образов> admin event-sales
#
# Тег — полный sha коммита: образы с ним собирает обычная выкладка. Откат — тот же скрипт с прошлым тегом.
# Узел ничего не собирает и репозиторий не скачивает: файлы infra кладёт выкладка или provision.sh.
#
# Настройки узла лежат ВНЕ каталога infra (его целиком заменяет выкладка):
#   /opt/april/back/.env        окружение приложений — то же, что корневой .env прода
#   /opt/april/back/ports.env   порты приложений на 127.0.0.1 (по infra/compose/ports.env.example)
#   /opt/april/back/node.env    своё у узла: NODE_ID, WG_IP, GHCR_OWNER, HA_DATABASE_URL, HA_REDIS_PASSWORD
set -euo pipefail

TAG="${1:?укажи тег образов (sha коммита)}"
shift
[ $# -gt 0 ] || { echo "укажи приложения или all" >&2; exit 1; }

HOME_DIR=/opt/april/back
PORTS_ENV="$HOME_DIR/ports.env"
NODE_ENV_FILE="$HOME_DIR/node.env"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-600}"

log() { printf '%s %s\n' "$(date +%T)" "$*"; }
die() { printf 'ОШИБКА: %s\n' "$*" >&2; exit 1; }

[[ "$TAG" =~ ^[0-9a-f]{40}$|^latest$ ]] || die "тег — полный sha коммита (40 знаков) или latest, получено «$TAG»"
for file in "$HOME_DIR/.env" "$PORTS_ENV" "$NODE_ENV_FILE" "$HOME_DIR/infra/ha/back/compose.ha.yml"; do
    [ -f "$file" ] || die "нет файла $file (infra/ha/README.md, «Узел: первый запуск»)"
done

# Две выкладки на одном узле одновременно пересоздавали бы одни и те же контейнеры
exec 9>/run/lock/april-deploy-back.lock
flock -n 9 || die "на узле уже идёт выкладка бэка"

cd "$HOME_DIR"
# Переменная окружения важнее файлов --env-file: версия образов — та, что передана
export IMAGE_TAG="$TAG"
compose() {
    docker compose -p back --env-file "$PORTS_ENV" --env-file "$NODE_ENV_FILE" \
        -f infra/compose/docker-compose.prod.yml -f infra/ha/back/compose.ha.yml "$@"
}
clean_images() {
    if command -v april-image-clean >/dev/null; then april-image-clean || true; else docker image prune -f >/dev/null || true; fi
}

# Приложения — сервисы с нашими образами (ghcr.io/…/april-*); остальное в файле — инфраструктура
ALL_APPS="$(compose config --format json | jq -r '.services | to_entries[] | select((.value.image // "") | test("/april-")) | .key' | sort | tr '\n' ' ')"
[ -n "$ALL_APPS" ] || die "не удалось прочитать список приложений из compose"
if [ "$1" = all ]; then APPS="$ALL_APPS"; else APPS="$*"; fi
for app in $APPS; do
    case " $ALL_APPS " in *" $app "*) ;; *) die "нет приложения «$app». Есть: $ALL_APPS" ;; esac
done

wait_healthy() {
    local svc="$1" cname="app-$1" elapsed=0 status health
    while true; do
        status="$(docker inspect -f '{{.State.Status}}' "$cname" 2>/dev/null || echo missing)"
        health="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$cname" 2>/dev/null || echo unknown)"
        if [ "$status" = running ] && { [ "$health" = healthy ] || [ "$health" = none ]; }; then
            log "готово: $svc ($status/$health)"
            return 0
        fi
        if [ "$elapsed" -ge "$HEALTH_TIMEOUT" ]; then
            log "не поднялся за $HEALTH_TIMEOUT с: $svc (status=$status health=$health)"
            docker logs "$cname" --tail 100 || true
            return 1
        fi
        sleep 5
        elapsed=$((elapsed + 5))
    done
}

log "узел $(hostname): версия $TAG, приложения: $APPS"
# Место под новую версию — до скачивания: одна версия всех образов занимает десятки гигабайт
clean_images

# Вспомогательные сервисы: приложения стартуют с --no-deps и сами их не поднимут.
# Redis, Prometheus и Grafana на узле не запускаются (compose.ha.yml): Redis кластерный, мониторинг — на своём сервере
compose up -d gotenberg clickhouse node-exporter
compose up -d cadvisor || log "cadvisor не поднялся — метрик по контейнерам с этого узла не будет"

# Образы с частным доступом: логин только если выкладка передала токен
if [ -n "${GHCR_PAT:-}" ] && [ -n "${GHCR_USER:-}" ]; then
    printf '%s' "$GHCR_PAT" | docker login ghcr.io -u "$GHCR_USER" --password-stdin >/dev/null
fi

for app in $APPS; do
    started=$(date +%s)
    log "скачиваю и запускаю: $app"
    compose pull -q "$app"
    pulled=$(date +%s)
    compose up -d --no-deps "$app"
    # Не поднялось — останавливаемся: остальные приложения узла и остальные узлы остаются на прежней версии
    wait_healthy "$app" || die "$app не поднялся — выкладка остановлена. Откат: $0 <прошлый тег> $app"
    log "$app: скачивание $((pulled - started)) с, запуск $(($(date +%s) - pulled)) с"
done

clean_images
compose ps --format 'table {{.Name}}\t{{.Status}}'
log "узел $(hostname) обновлён до $TAG"
