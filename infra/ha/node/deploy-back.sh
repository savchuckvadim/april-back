#!/usr/bin/env bash
# Обновить приложения бэка на ЭТОМ узле до заданной версии образов. Запускается на узле от root —
# руками или выкладкой (задание deploy-nodes в .github/workflows/deploy-monorepo.yml, вход через ci-gate.sh), которая обходит узлы по одному.
#
#   deploy-back.sh <тег образов> all
#   deploy-back.sh <тег образов> admin event-sales
#
# Тег — полный sha коммита: образы с ним собирает обычная выкладка. Откат — тот же скрипт с прошлым тегом.
# Обычная выкладка собирает для коммита только изменённые приложения. Поэтому all обновляет те, для кого
# образ с этим тегом есть; остальные остаются на своей версии — как на проде.
# Первый запуск на пустом узле: deploy-back.sh latest all — последняя собранная версия каждого приложения.
# Узел ничего не собирает и репозиторий не скачивает: файлы infra кладёт выкладка или provision.sh.
#
# Настройки узла лежат ВНЕ каталога infra (его целиком заменяет выкладка):
#   /opt/april/back/.env        окружение приложений — то же, что корневой .env прода
#   /opt/april/back/ports.env   порты приложений на 127.0.0.1 (по infra/compose/ports.env.example)
#   /opt/april/back/node.env    своё у узла: NODE_ID, WG_IP, GHCR_OWNER, HA_DATABASE_URL, HA_REDIS_PASSWORD,
#                               HA_CLICKHOUSE_URL и HA_PROMETHEUS_URL — если журнал и метрики на сервере мониторинга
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

# Одна выкладка на узле за раз — общий замок бэка, фронта и ночной чистки образов: чистка в конце одной
# выкладки удаляла слои, которые в эту секунду скачивала другая (24.12.2026, два узла из трёх)
exec 9>/run/lock/april-deploy.lock
flock -w 1800 9 || die "полчаса ждал, пока закончится другая выкладка на этом узле — бэк не тронут"
export APRIL_DEPLOY_LOCKED=1

cd "$HOME_DIR"
# Переменная окружения важнее файлов --env-file: версия образов — та, что передана
export IMAGE_TAG="$TAG"
compose() {
    docker compose -p back --env-file "$PORTS_ENV" --env-file "$NODE_ENV_FILE" \
        -f infra/compose/docker-compose.prod.yml -f infra/ha/back/compose.ha.yml "$@"
}
# Чистка старых версий образов и проверка свободного места — общие с фронтом
ROOM_LIB="$(dirname "$(readlink -f "$0")")/deploy-room.sh"
[ -f "$ROOM_LIB" ] || die "нет файла $ROOM_LIB — разложить infra на узел (infra/ha/provision.sh)"
# shellcheck source=infra/ha/node/deploy-room.sh
. "$ROOM_LIB"

# Приложения — сервисы с нашими образами (ghcr.io/…/april-*); остальное в файле — инфраструктура
CONFIG_JSON="$(compose config --format json)"
ALL_APPS="$(jq -r '.services | to_entries[] | select((.value.image // "") | test("/april-")) | .key' <<<"$CONFIG_JSON" | sort | tr '\n' ' ')"
[ -n "$ALL_APPS" ] || die "не удалось прочитать список приложений из compose"
# Куда приложения пишут журнал: свой ClickHouse узла (значение по умолчанию в compose.ha.yml) или общий.
# В адресе общего нужны имя и пароль: без них приложения пойдут туда с паролем своего, получат отказ,
# и журнал пропадёт молча
LOCAL_LOGS=http://clickhouse:8123
LOGS_URL="$(jq -r '.services.back.environment.CLICKHOUSE_URL // ""' <<<"$CONFIG_JSON")"
[ "$LOGS_URL" = "$LOCAL_LOGS" ] || [[ "$LOGS_URL" =~ ^http://[^:@/]+:[^:@/]+@[^@/]+(/|$) ]] ||
    die "HA_CLICKHOUSE_URL в node.env — нужен вид http://<имя>:<пароль>@10.10.0.10:8123/logs"
if [ "$1" = all ]; then ASKED_ALL=1; APPS="$ALL_APPS"; else ASKED_ALL=0; APPS="$*"; fi
for app in $APPS; do
    case " $ALL_APPS " in *" $app "*) ;; *) die "нет приложения «$app». Есть: $ALL_APPS" ;; esac
done

# Образы с частным доступом: логин только если выкладка передала токен
if [ -n "${GHCR_PAT:-}" ] && [ -n "${GHCR_USER:-}" ]; then
    printf '%s' "$GHCR_PAT" | docker login ghcr.io -u "$GHCR_USER" --password-stdin >/dev/null
fi

# Есть ли образы с этим тегом — проверяем ДО любых изменений на узле. Обычная выкладка собирает
# для коммита только изменённые приложения, поэтому образ с тегом коммита есть не у всех:
#   приложение названо явно, образа нет                — ошибка;
#   all, образа нет, приложение на узле уже есть       — пропускаем, оно остаётся на своей версии (как на проде);
#   all, образа нет и приложения на узле ещё нет       — ошибка: первый раз ставится с тегом latest.
# Прежнее имя контейнера у переименованного приложения. Compose его сам не уберёт, а порт у них общий
old_container_of() { case "$1" in cabinet) echo app-bitrix-app-client ;; esac; }
on_node() {
    local old
    docker inspect "app-$1" >/dev/null 2>&1 && return 0
    old="$(old_container_of "$1")"
    [ -n "$old" ] && docker inspect "$old" >/dev/null 2>&1
}
image_of() { jq -r --arg svc "$1" '.services[$svc].image' <<<"$CONFIG_JSON"; }
# 0 — образ есть, 1 — такого тега нет, 2 — реестр не ответил или не пустил
probe_image() {
    local out
    if out="$(docker manifest inspect "$1" 2>&1 >/dev/null)"; then return 0; fi
    case "$out" in
        *"manifest unknown"*|*"no such manifest"*) return 1 ;;
        *) printf '%s\n' "$out" >&2; return 2 ;;
    esac
}
if [ "$TAG" != latest ]; then
    READY="" SKIPPED="" ABSENT=""
    for app in $APPS; do
        rc=0
        probe_image "$(image_of "$app")" || rc=$?
        if [ "$rc" = 0 ]; then
            READY="$READY $app"
        elif [ "$rc" = 1 ] && [ "$ASKED_ALL" = 1 ] && on_node "$app"; then
            SKIPPED="$SKIPPED $app"
        elif [ "$rc" = 1 ]; then
            ABSENT="$ABSENT $app"
        else
            die "реестр образов не ответил на проверку «$app» (причина выше) — на узле ничего не изменено"
        fi
    done
    [ -z "$ABSENT" ] || die "нет образа с тегом $TAG:$ABSENT. Обычная выкладка собирает только изменённые приложения. На узле ничего не изменено. Что делать: указать коммит, в котором приложение собиралось, или поставить последнюю собранную версию: $0 latest$ABSENT"
    [ -n "$READY" ] || die "для коммита $TAG обычная выкладка не собрала ни одного приложения — обновлять нечего, на узле ничего не изменено"
    [ -z "$SKIPPED" ] || log "образа с этим тегом нет, остаются на своей версии:$SKIPPED"
    APPS="${READY# }"
fi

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
# Место под новую версию — до скачивания и до любых изменений на узле: чистка, затем проверка.
# Мало места — отказ: полный диск остановил бы базу и приложения узла
deploy_make_room бэк || exit 1

# Вспомогательные сервисы: приложения стартуют с --no-deps и сами их не поднимут.
# Redis, Prometheus и Grafana на узле не запускаются (compose.ha.yml): Redis кластерный, мониторинг — на своём сервере
compose up -d gotenberg node-exporter
[ "$LOGS_URL" != "$LOCAL_LOGS" ] || compose up -d clickhouse
compose up -d cadvisor || log "cadvisor не поднялся — метрик по контейнерам с этого узла не будет"

for app in $APPS; do
    started=$(date +%s)
    log "скачиваю и запускаю: $app"
    compose pull -q "$app"
    pulled=$(date +%s)
    old="$(old_container_of "$app")"
    [ -z "$old" ] || docker rm -f "$old" >/dev/null 2>&1 || true
    compose up -d --no-deps "$app"
    # Не поднялось — останавливаемся: остальные приложения узла и остальные узлы остаются на прежней версии
    wait_healthy "$app" || die "$app не поднялся — выкладка остановлена. Откат: $0 <прошлый тег> $app"
    log "$app: скачивание $((pulled - started)) с, запуск $(($(date +%s) - pulled)) с"
done

# Журнал общий — свой ClickHouse больше не нужен. Убираем его последним: приложение, которое не обновилось
# в этот раз, до перезапуска пишет по прежнему адресу. Том с прежним журналом остаётся (rm без -v)
if [ "$LOGS_URL" != "$LOCAL_LOGS" ]; then
    writers=""
    for app in $ALL_APPS; do
        # Не grep -q: он закрыл бы трубу раньше, чем docker допишет, и pipefail счёл бы это ошибкой
        if docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "app-$app" 2>/dev/null |
            grep -xF "CLICKHOUSE_URL=$LOCAL_LOGS" >/dev/null; then writers="$writers $app"; fi
    done
    if [ -n "$writers" ]; then
        log "свой ClickHouse узла пока работает: в него ещё пишут$writers. Уберётся выкладкой, которая обновит и их"
    else
        compose rm -sf clickhouse || log "свой ClickHouse узла не убрался — уберёт следующая выкладка"
    fi
fi

deploy_clean_images
compose ps --format 'table {{.Name}}\t{{.Status}}'
log "узел $(hostname) обновлён до $TAG"
