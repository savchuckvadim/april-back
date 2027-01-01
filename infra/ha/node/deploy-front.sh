#!/usr/bin/env bash
# Обновить фронты на ЭТОМ узле до заданной версии образов. Запускается на узле от root.
#
#   deploy-front.sh <тег образов> all
#   deploy-front.sh <тег образов> admin event-sales
#
# Тег — полный sha коммита фронта или latest. Настройки кладёт infra/ha/front/setup.sh.
# Приложение не поднялось — скрипт останавливается, остальные остаются на прежней версии.
set -euo pipefail

TAG="${1:?укажи тег образов (sha коммита) или latest}"
shift
[ $# -gt 0 ] || { echo "укажи приложения или all" >&2; exit 1; }
HOME_DIR=/opt/april/front
OVERLAY=/opt/april/back/infra/ha/front/compose.ha.yml
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-300}"
log() { printf '%s %s\n' "$(date +%T)" "$*"; }
die() { printf 'ОШИБКА: %s\n' "$*" >&2; exit 1; }

[[ "$TAG" =~ ^[0-9a-f]{40}$|^latest$ ]] || die "тег — полный sha коммита (40 знаков) или latest, получено «$TAG»"
for file in "$HOME_DIR/docker-compose.prod.yml" "$HOME_DIR/.env" "$HOME_DIR/node.env" "$OVERLAY"; do
    [ -f "$file" ] || die "нет файла $file — сначала infra/ha/front/setup.sh с рабочей машины"
done
# Одна выкладка на узле за раз — общий замок бэка, фронта и ночной чистки образов: чистка в конце одной
# выкладки удаляла слои, которые в эту секунду скачивала другая (24.12.2026, два узла из трёх)
exec 9>/run/lock/april-deploy.lock
flock -w 1800 9 || die "полчаса ждал, пока закончится другая выкладка на этом узле — фронт не тронут"
export APRIL_DEPLOY_LOCKED=1

cd "$HOME_DIR"
export IMAGE_TAG="$TAG"
compose() { docker compose -p front --env-file .env --env-file node.env -f docker-compose.prod.yml -f "$OVERLAY" "$@"; }
ALL="$(compose config --services | sed -n 's/^front-//p' | sort | tr '\n' ' ')"
[ -n "$ALL" ] || die "не удалось прочитать список фронтов из compose"
if [ "$1" = all ]; then APPS="$ALL"; else APPS="$*"; fi
for app in $APPS; do case " $ALL " in *" $app "*) ;; *) die "нет фронта «$app». Есть: $ALL" ;; esac; done
# Чистка старых версий образов и проверка свободного места — общие с бэком
ROOM_LIB="$(dirname "$(readlink -f "$0")")/deploy-room.sh"
[ -f "$ROOM_LIB" ] || die "нет файла $ROOM_LIB — разложить infra на узел (infra/ha/provision.sh)"
# shellcheck source=infra/ha/node/deploy-room.sh
. "$ROOM_LIB"

log "узел $(hostname): фронт $TAG, приложения: $APPS"
# Как у бэка: чистка → проверка свободного места → скачивание. Мало места — отказ, узел не тронут
deploy_make_room фронт || exit 1
for app in $APPS; do
    compose pull -q "front-$app" || die "front-$app: образ не скачался — остальные фронты не тронуты"
    compose up -d "front-$app"
    elapsed=0
    until [ "$(docker inspect -f '{{.State.Health.Status}}' "$(compose ps -aq "front-$app")" 2>/dev/null)" = healthy ]; do
        [ "$elapsed" -lt "$HEALTH_TIMEOUT" ] || { compose logs --tail 60 "front-$app"; die "front-$app не поднялся за $HEALTH_TIMEOUT с"; }
        sleep 3; elapsed=$((elapsed + 3))
    done
    log "готово: front-$app"
done
deploy_clean_images
compose ps --format 'table {{.Name}}\t{{.Status}}'
log "узел $(hostname): фронт обновлён до $TAG"
