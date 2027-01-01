#!/usr/bin/env bash
# Обновить Alfacentr на ЭТОМ узле до заданной версии образа. Запускается на узле от root
# (из GitHub — через node/ci-gate-alfa.sh).
#
#   deploy-alfa.sh api   <полный sha коммита Alfacentr>
#   deploy-alfa.sh front <полный sha коммита Alfacentr>
#
# Файлы compose и настройки кладёт infra/ha/alfa/setup.sh; роль узла (APP_ROLE) выкладка не меняет.
# Порядок: замок → чистка и проверка свободного места → скачивание образа → новая версия в .env → запуск
# → ожидание healthy. До скачивания узел не тронут. Новая версия не поднялась — в .env возвращается прежняя
# и запускается она же: узел остаётся рабочим, выкладка завершается с ошибкой, следующие узлы не обновляются.
# Версии образов хранятся в корневом .env: API_TAG / FRONT_TAG и предыдущие в API_TAG_PREV / FRONT_TAG_PREV.
#
# Проверка без узла: infra/ha/node/deploy-alfa.test.sh
set -euo pipefail
umask 077

PART="${1:-}"
TAG="${2:-}"
HOME_DIR="${ALFA_HOME:-/var/www/html/alfacentr}"
LOCK="${APRIL_DEPLOY_LOCK:-/run/lock/april-deploy.lock}"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-300}"
# Образы Alfacentr — меньше гигабайта на оба; порог ниже, чем у April (deploy-room.sh, 25 ГБ)
export DEPLOY_MIN_FREE_GB="${DEPLOY_MIN_FREE_GB:-5}"
log() { printf '%s %s\n' "$(date +%T)" "$*"; }
die() { printf 'ОШИБКА: %s\n' "$*" >&2; exit 1; }

case "$PART" in
    api) SERVICE=api-alfacentr; VAR=API_TAG ;;
    front) SERVICE=front-alfacentr; VAR=FRONT_TAG ;;
    *) die 'первый аргумент — api или front' ;;
esac
[[ "$TAG" =~ ^[0-9a-f]{40}$ ]] || die "версия — полный sha коммита (40 знаков), получено «$TAG»"
for file in docker-compose.yml docker-compose.ha.yml .env apps/back/.env; do
    [ -f "$HOME_DIR/$file" ] || die "нет файла $HOME_DIR/$file — сначала infra/ha/alfa/setup.sh с рабочей машины"
done
ROOM_LIB="$(dirname "$(readlink -f "$0")")/deploy-room.sh"
[ -f "$ROOM_LIB" ] || die "нет файла $ROOM_LIB — разложить infra на узел (infra/ha/provision.sh)"

# Одна выкладка на узле за раз — общий замок с бэком и фронтом April и ночной чисткой образов
exec 9>"$LOCK"
flock -w 1800 9 || die 'полчаса ждал, пока закончится другая выкладка на этом узле — Alfacentr не тронут'
export APRIL_DEPLOY_LOCKED=1
cd "$HOME_DIR"

env_get() { sed -n "s/^$1=//p" .env | tail -n 1 | tr -d '\r'; }
# Заменить или дописать строку в .env; запись через временный файл рядом, права 600
env_set() { # <имя> <значение>
    local tmp
    tmp="$(mktemp .env.XXXXXX)"
    grep -v "^$1=" .env >"$tmp" || true
    printf '%s=%s\n' "$1" "$2" >>"$tmp"
    chmod 600 "$tmp"
    mv "$tmp" .env
}
state() { docker inspect -f '{{.State.Status}}/{{if .State.Health}}{{.State.Health.Status}}{{end}}' "$(docker compose ps -aq "$SERVICE")" 2>/dev/null || true; }
wait_healthy() {
    local elapsed=0
    until [ "$(state)" = running/healthy ]; do
        [ "$elapsed" -lt "$HEALTH_TIMEOUT" ] || return 1
        sleep 3
        elapsed=$((elapsed + 3))
    done
}
# Оставить две версии образа: новую и предыдущую. Ночная чистка April знает только образы april-*
clean_images() { # <оставить> <оставить>
    local repo tag
    repo="$(docker inspect -f '{{.Config.Image}}' "$(docker compose ps -aq "$SERVICE")" 2>/dev/null | sed 's/:[^:/]*$//')" || repo=''
    [ -n "$repo" ] || return 0
    docker images "$repo" --format '{{.Tag}}' | while IFS= read -r tag; do
        case "$tag" in "$1" | "$2" | '<none>' | '') ;; *) docker rmi "$repo:$tag" >/dev/null 2>&1 || true ;; esac
    done
}

PREV="$(env_get "$VAR")"
[[ "$PREV" =~ ^[0-9a-f]{40}$ ]] || die "в $HOME_DIR/.env нет $VAR — сначала infra/ha/alfa/setup.sh с рабочей машины"
PREV_PREV="$(env_get "${VAR}_PREV")"
log "узел $(hostname): Alfacentr $PART $PREV → $TAG"
if [ "$PREV" = "$TAG" ] && [ "$(state)" = running/healthy ]; then
    log "узел $(hostname): $SERVICE уже на этой версии и здоров — ничего не меняю"
    exit 0
fi

# shellcheck source=infra/ha/node/deploy-room.sh
. "$ROOM_LIB"
deploy_make_room Alfacentr || exit 1
# Переменная окружения важнее строки в .env: образ скачивается, а .env ещё прежний
env "$VAR=$TAG" docker compose pull -q "$SERVICE" || die "$SERVICE: образ $TAG не скачался — узел не тронут"

# Повтор той же версии (контейнер был не здоров) предыдущую не затирает
if [ "$PREV" != "$TAG" ]; then env_set "${VAR}_PREV" "$PREV"; fi
env_set "$VAR" "$TAG"
docker compose up -d --no-deps "$SERVICE"
if ! wait_healthy; then
    docker compose logs --tail 60 "$SERVICE" || true
    env_set "$VAR" "$PREV"
    if [ -n "$PREV_PREV" ]; then env_set "${VAR}_PREV" "$PREV_PREV"; fi
    docker compose up -d --no-deps "$SERVICE" || true
    if wait_healthy; then
        die "$SERVICE не поднялся на $TAG за $HEALTH_TIMEOUT с — возвращена прежняя версия $PREV, узел работает"
    fi
    die "$SERVICE не поднялся на $TAG за $HEALTH_TIMEOUT с, прежняя версия $PREV тоже не поднялась — узел без $SERVICE"
fi
clean_images "$TAG" "$PREV"
docker compose ps --format 'table {{.Name}}\t{{.Status}}'
log "узел $(hostname): $SERVICE обновлён до $TAG"
