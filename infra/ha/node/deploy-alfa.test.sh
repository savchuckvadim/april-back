#!/usr/bin/env bash
# Проверка deploy-alfa.sh без узла: docker, flock, df, sleep и april-image-clean подставные, лежат во
# временном каталоге и пишут, с чем их вызвали. Ничего не ставит и никуда не ходит.
#   bash infra/ha/node/deploy-alfa.test.sh
set -uo pipefail
HERE="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
SCRIPT="$HERE/deploy-alfa.sh"
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
FAILED=0
OLDER=1111111111111111111111111111111111111111
OLD=2222222222222222222222222222222222222222
NEW=3333333333333333333333333333333333333333
FRONT=4444444444444444444444444444444444444444
A="$T/alfacentr"
mkdir -p "$T/bin"

# Подставной docker. Состояние — в файлах каталога $T:
#   running-<сервис>  какая версия сейчас запущена;  bad-tags  версии, которые не становятся healthy;
#   images            теги образа на узле;            pull-fails  есть файл — скачивание не удаётся
cat >"$T/bin/docker" <<EOF
#!/usr/bin/env bash
T="$T"
EOF
cat >>"$T/bin/docker" <<'EOF'
var_of() { case "$1" in api-alfacentr) echo API_TAG ;; front-alfacentr) echo FRONT_TAG ;; esac; }
in_env() { sed -n "s/^$1=//p" .env | tail -n 1; }
case "$1 ${2:-}" in
    'info '*) echo /var/lib/docker ;;
    'compose pull')
        svc="$4"; var="$(var_of "$svc")"
        echo "pull $svc хочет=${!var:-} в-env=$(in_env "$var")" >>"$T/called"
        [ ! -f "$T/pull-fails" ] || exit 1
        echo "${!var}" >>"$T/images"
        ;;
    'compose up')
        svc="$5"; var="$(var_of "$svc")"
        echo "up $svc $(in_env "$var")" >>"$T/called"
        in_env "$var" >"$T/running-$svc"
        ;;
    'compose ps')
        case "$3" in -aq) echo "cid-$4" ;; *) echo 'NAME STATUS' ;; esac
        ;;
    'compose logs') echo 'строка журнала контейнера' ;;
    'inspect -f')
        svc="${4#cid-}"; tag="$(cat "$T/running-$svc" 2>/dev/null)"
        case "$3" in
            *Config.Image*) echo "ghcr.io/owner/alfacentr-x:$tag" ;;
            *) if [ -z "$tag" ]; then exit 1; elif grep -qx "$tag" "$T/bad-tags" 2>/dev/null; then echo running/unhealthy; else echo running/healthy; fi ;;
        esac
        ;;
    'images '*) sort -u "$T/images" ;;
    'rmi '*)
        echo "rmi ${2##*:}" >>"$T/called"
        grep -vx "${2##*:}" "$T/images" >"$T/images.new" || true
        mv "$T/images.new" "$T/images"
        ;;
    'image prune') echo 'prune' >>"$T/called" ;;
    *) echo "docker: неожиданный вызов: $*" >>"$T/called" ;;
esac
exit 0
EOF
printf '#!/usr/bin/env bash\n[ ! -f "%s/lock-busy" ]\n' "$T" >"$T/bin/flock"
printf '#!/usr/bin/env bash\nexit 0\n' >"$T/bin/sleep"
printf '#!/usr/bin/env bash\necho clean >> "%s/called"\n' "$T" >"$T/bin/april-image-clean"
cat >"$T/bin/df" <<EOF
#!/usr/bin/env bash
printf 'Avail\n%sG\n' "\$(cat "$T/free")"
EOF
chmod +x "$T/bin/"*

# Исходное состояние узла: бэк на OLD (до него был OLDER), фронт на FRONT, всё здорово, места 70 ГБ
reset() {
    rm -rf "$A"; mkdir -p "$A/apps/back"
    rm -f "$T/bad-tags" "$T/pull-fails" "$T/lock-busy"
    : >"$T/called"
    printf 'services: {}\n' >"$A/docker-compose.yml"
    printf 'services: {}\n' >"$A/docker-compose.ha.yml"
    printf 'X=1\n' >"$A/apps/back/.env"
    printf "COMPOSE_FILE=docker-compose.yml:docker-compose.ha.yml\nAPP_ROLE=active\nHA_REDIS_PASSWORD='пароль с пробелом'\nAPI_TAG=%s\nAPI_TAG_PREV=%s\nFRONT_TAG=%s\n" "$OLD" "$OLDER" "$FRONT" >"$A/.env"
    printf '%s\n%s\n' "$OLDER" "$OLD" >"$T/images"
    printf '%s\n' "$OLD" >"$T/running-api-alfacentr"
    printf '%s\n' "$FRONT" >"$T/running-front-alfacentr"
    printf '70' >"$T/free"
}
deploy() { PATH="$T/bin:$PATH" ALFA_HOME="$A" APRIL_DEPLOY_LOCK="$T/lock" HEALTH_TIMEOUT=6 bash "$SCRIPT" "$@" 2>&1; }
value() { sed -n "s/^$1=//p" "$A/.env" | tail -n 1; }
calls() { tr '\n' ';' <"$T/called" | sed 's/;$//'; }
check() { # <название> <условие как команда>
    if eval "$2"; then echo "да   $1"; else echo "НЕТ  $1 — код $CODE, вызвано «$(calls)», API_TAG=$(value API_TAG) API_TAG_PREV=$(value API_TAG_PREV), ответ «$(printf '%s' "$OUT" | tail -n 3 | tr '\n' ' ')»"; FAILED=1; fi
}

reset; OUT="$(deploy api "$NEW")"; CODE=$?
check 'бэк: новая версия встала' '[ "$CODE" -eq 0 ] && [ "$(value API_TAG)" = "$NEW" ] && [ "$(value API_TAG_PREV)" = "$OLD" ]'
check 'бэк: порядок — чистка, скачивание при прежнем .env, запуск, удаление только лишней версии' \
    '[ "$(calls)" = "clean;pull api-alfacentr хочет=$NEW в-env=$OLD;up api-alfacentr $NEW;rmi $OLDER" ]'
check 'бэк: остальные строки .env целы, одна строка на каждую версию' \
    '[ "$(value FRONT_TAG)" = "$FRONT" ] && [ "$(value APP_ROLE)" = active ] && [ "$(value HA_REDIS_PASSWORD)" = "'"'"'пароль с пробелом'"'"'" ] && [ "$(grep -c "^API_TAG=" "$A/.env")" = 1 ] && [ "$(grep -c "" "$A/.env")" = 6 ]'
check 'бэк: временных файлов рядом с .env не осталось' '[ "$(ls -A "$A" | grep -c "^\.env\.")" = 0 ]'

reset; OUT="$(deploy front "$NEW")"; CODE=$?
check 'фронт: обновляется свой сервис и своя строка, бэк не тронут' \
    '[ "$CODE" -eq 0 ] && [ "$(value FRONT_TAG)" = "$NEW" ] && [ "$(value FRONT_TAG_PREV)" = "$FRONT" ] && [ "$(value API_TAG)" = "$OLD" ] && [[ "$(calls)" == *"up front-alfacentr $NEW"* ]] && [[ "$(calls)" != *api-alfacentr* ]]'

reset; cp "$A/.env" "$T/env.before"; : >"$T/pull-fails"; OUT="$(deploy api "$NEW")"; CODE=$?
check 'образ не скачался: отказ, .env прежний, запуска не было' \
    '[ "$CODE" -ne 0 ] && [[ "$OUT" == *"узел не тронут"* ]] && cmp -s "$A/.env" "$T/env.before" && [[ "$(calls)" != *"up "* ]]'

reset; printf '%s\n' "$NEW" >"$T/bad-tags"; OUT="$(deploy api "$NEW")"; CODE=$?
check 'новая версия не поднялась: возвращена прежняя, выкладка с ошибкой' \
    '[ "$CODE" -ne 0 ] && [[ "$OUT" == *"возвращена прежняя версия $OLD, узел работает"* ]] && [ "$(value API_TAG)" = "$OLD" ] && [ "$(value API_TAG_PREV)" = "$OLDER" ]'
check 'новая версия не поднялась: запуск новой, затем прежней; образы не удалялись' \
    '[[ "$(calls)" == *"up api-alfacentr $NEW;up api-alfacentr $OLD" ]] && [[ "$(calls)" != *rmi* ]] && [ "$(cat "$T/running-api-alfacentr")" = "$OLD" ]'

reset; printf '%s\n%s\n' "$NEW" "$OLD" >"$T/bad-tags"; OUT="$(deploy api "$NEW")"; CODE=$?
check 'не поднялись ни новая, ни прежняя: об этом сказано прямо' \
    '[ "$CODE" -ne 0 ] && [[ "$OUT" == *"прежняя версия $OLD тоже не поднялась"* ]] && [ "$(value API_TAG)" = "$OLD" ]'

reset; cp "$A/.env" "$T/env.before"; OUT="$(deploy api "$OLD")"; CODE=$?
check 'та же версия и контейнер здоров: ничего не делается' \
    '[ "$CODE" -eq 0 ] && [[ "$OUT" == *"уже на этой версии"* ]] && [ -z "$(calls)" ] && cmp -s "$A/.env" "$T/env.before"'

reset; : >"$T/running-api-alfacentr"; OUT="$(deploy api "$OLD")"; CODE=$?
check 'та же версия, но контейнера нет: запускается, предыдущая версия в .env не затирается' \
    '[ "$CODE" -eq 0 ] && [[ "$(calls)" == *"up api-alfacentr $OLD"* ]] && [ "$(value API_TAG_PREV)" = "$OLDER" ]'

reset; cp "$A/.env" "$T/env.before"; printf '3' >"$T/free"; OUT="$(deploy api "$NEW")"; CODE=$?
check 'мало места на диске: отказ до скачивания' \
    '[ "$CODE" -ne 0 ] && [[ "$OUT" == *"свободно 3 ГБ, нужно не меньше 5"*"узел не тронут"* ]] && [[ "$(calls)" != *pull* ]] && cmp -s "$A/.env" "$T/env.before"'

reset; : >"$T/lock-busy"; OUT="$(deploy api "$NEW")"; CODE=$?
check 'идёт другая выкладка: отказ, ничего не вызвано' '[ "$CODE" -ne 0 ] && [[ "$OUT" == *"Alfacentr не тронут"* ]] && [ -z "$(calls)" ]'

for bad in "back $NEW" "api 0123abc" "front latest" "api ${NEW}0" "api"; do
    reset
    # shellcheck disable=SC2086
    OUT="$(deploy $bad)"; CODE=$?
    check "негодные аргументы «$bad»: отказ, ничего не вызвано" '[ "$CODE" -ne 0 ] && [[ "$OUT" == ОШИБКА:* ]] && [ -z "$(calls)" ]'
done

reset; rm "$A/docker-compose.ha.yml"; OUT="$(deploy api "$NEW")"; CODE=$?
check 'на узле нет файла compose: подсказка про setup.sh' '[ "$CODE" -ne 0 ] && [[ "$OUT" == *"infra/ha/alfa/setup.sh"* ]] && [ -z "$(calls)" ]'

reset; grep -v '^API_TAG=' "$A/.env" >"$T/env.new"; mv "$T/env.new" "$A/.env"; OUT="$(deploy api "$NEW")"; CODE=$?
check 'в .env нет текущей версии: отказ, ничего не вызвано' '[ "$CODE" -ne 0 ] && [[ "$OUT" == *"нет API_TAG"* ]] && [ -z "$(calls)" ]'

[ "$FAILED" -eq 0 ] && echo 'все проверки прошли' || { echo 'ЕСТЬ ОШИБКИ'; exit 1; }
