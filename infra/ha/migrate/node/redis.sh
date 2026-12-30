# shellcheck shell=bash
# Redis старого прода: копия на узле с архивом, её проверка и загрузка в Redis узлов.
# Что не переносится (очереди, карты порталов) и сам перенос ключей — redis-move.sh.

REDIS_COPY_DIR="$STATE/redis-copy"   # old.rdb.gz и info — строки «имя=значение»
REDIS_TRIAL=april-migrate-redis-trial
REDIS_FEED=april-migrate-redis-source; REDIS_FEED_PORT=6390

redis_info() { env_of "$REDIS_COPY_DIR/info" "$1"; }
redis_image() { docker inspect -f '{{.Config.Image}}' cluster-redis-1; } # та же версия, что у узлов
# Остановку владелец отмечает, когда приложения уже стоят, поэтому и та же секунда — «после»
redis_copy_is_fresh() { local taken; taken=$(redis_info taken); [ -n "$taken" ] && [ "$taken" -ge "$1" ]; } # <секунды остановки>

# Рядом с Redis узла встанет ещё один с копией, и сотня ключей идёт одним куском — берём втрое, и 1 ГБ остальным
check_redis_memory() { # <занято в Redis, байт>
    local free need
    free=$(awk '$1 == "MemAvailable:" { printf "%d", $2 / 1024 }' "$ROOT/proc/meminfo")
    need=$(($1 * 3 / 1048576 + 1024))
    if [ "${free:-0}" -ge "$need" ]; then
        ok 'Памяти узла хватит на загрузку Redis' "свободно $free МБ, нужно $need"
    else
        bad 'Памяти узла хватит на загрузку Redis' "свободно ${free:-0} МБ, нужно $need"
    fi
}

# ---------- копия со старого сервера ----------
check_redis_source() {
    local said
    if [ "$(env_of "$MIRROR_ENV" PROD_SSH)" = local ]; then bad 'Старый сервер отдаёт Redis' 'копия уже снимается с узла, а не со старого прода'; return 0; fi
    said=$(ask_old_server redis-ping 2>&1 | tr -d '\r') || true
    if [[ "${said##*$'\n'}" =~ ^ok\ ([0-9]{1,9})\ ([0-9]{1,15})$ ]]; then
        ok 'Старый сервер отдаёт Redis' "ключей ${BASH_REMATCH[1]}, занято $((BASH_REMATCH[2] / 1048576)) МБ"
        check_redis_memory "${BASH_REMATCH[2]}" # сейчас, а не только в день переезда: временный Redis займёт её при проверке копии
        return 0
    fi
    note "ответ старого сервера: $said"
    case "$said" in
        *'неизвестная команда'*) bad 'Старый сервер отдаёт Redis' 'на нём прежний скрипт выгрузки — обновить его (инструкция по переезду, раздел «Redis»)' ;;
        *'не запущен'*) bad 'Старый сервер отдаёт Redis' 'Redis на нём остановлен — запустить только его, приложения не запускать' ;;
        *) bad 'Старый сервер отдаёт Redis' 'не отвечает: сервер и Redis на нём должны быть включены, остановлены только приложения' ;;
    esac
}

job_redis_fetch() {
    local new="$REDIS_COPY_DIR.new" file="$REDIS_COPY_DIR.new/old.rdb.gz" started size
    [ "$(env_of "$MIRROR_ENV" PROD_SSH)" != local ] || refuse 'Источник копии' 'это уже сам узел, а не старый прод'
    started=$(now_epoch)
    rm -rf "$new"; mkdir -p "$new"
    note 'забираю Redis старого сервера'
    ask_old_server redis > "$file" || refuse 'Копия Redis снята' 'передача оборвалась, причина — в журнале шага. Прежняя копия не тронута'
    gzip -t "$file" 2>/dev/null || refuse 'Копия Redis снята' 'она оборвана на середине — снять заново'
    # head закрывает трубу раньше, чем gunzip дописал, — это не ошибка
    [ "$({ gunzip -c "$file" 2>/dev/null || true; } | head -c 5 | tr -d '\0')" = REDIS ] || refuse 'Копия Redis снята' 'старый сервер прислал не копию Redis'
    size=$(stat -c %s "$file")
    printf 'taken=%s\nsum=%s\nsize=%s\n' "$started" "$(sha256sum "$file" | cut -d' ' -f1)" "$size" > "$new/info"
    rm -rf "$REDIS_COPY_DIR.previous"
    [ ! -d "$REDIS_COPY_DIR" ] || mv "$REDIS_COPY_DIR" "$REDIS_COPY_DIR.previous"
    mv "$new" "$REDIS_COPY_DIR"
    ok 'Копия Redis снята' "$(msk_time "$started") МСК, в сжатом виде $((size / 1048576)) МБ"
}

# ---------- проба копии во временном Redis ----------
redis_trial() { redis_source "$REDIS_TRIAL" 6379 "$@"; }

job_redis_prove() { # <секунды остановки>
    local said keys copy expiring queues portal memory dbs db jobs pending=0
    [ -s "$REDIS_COPY_DIR/old.rdb.gz" ] || refuse 'Копия Redis читается' 'копии нет'
    redis_copy_is_fresh "$1" || refuse 'Копия Redis снята после остановки старого прода' "она от $(msk_time "$(redis_info taken)") МСК — раньше остановки"
    trap 'redis_temp_clean "$REDIS_TRIAL"' EXIT
    note 'читаю копию во временном Redis'
    redis_temp_start "$REDIS_TRIAL" 6379 "$(redis_image)" "$REDIS_COPY_DIR/old.rdb.gz" --network none ||
        refuse 'Копия Redis читается' 'временный Redis её не принял, причина — в журнале шага. Снять копию заново'
    { said=$(redis_count redis_trial) && dbs=$(redis_dbs redis_trial) &&
        memory=$(redis_trial info memory | tr -d '\r' | sed -n 's/^used_memory://p') && [ -n "$memory" ]; } ||
        refuse 'Копия Redis читается' 'временный Redis не ответил, причина — в журнале шага'
    read -r copy expiring queues portal <<<"$said" # порядок двух последних — как в REDIS_SKIP
    keys=$((copy + queues + portal))
    for db in $dbs; do
        jobs=$(redis_trial -n "$db" EVAL "$PENDING_LUA" 0 | tr -dc '0-9') || true
        pending=$((pending + 10#${jobs:-0}))
    done
    [ "$copy" -gt 0 ] || refuse 'Копия Redis читается' 'переносить из неё нечего: похоже, Redis старого сервера пуст'

    redis_temp_clean "$REDIS_TRIAL"
    check_redis_memory "$memory"
    [ "$FAILED" = 0 ] || exit 1
    # volatile — ключи со сроком жизни: к загрузке и сверке часть их закончится сама
    { grep -E '^(taken|sum|size)=' "$REDIS_COPY_DIR/info"
        printf '%s\n' "keys=$keys" "bull=$queues" "portal=$portal" "copy=$copy" "volatile=$expiring" "pending=$pending" \
            "memory=$memory" "dbs=$(paste -sd, - <<<"$dbs")"; } > "$REDIS_COPY_DIR/info.new"
    mv "$REDIS_COPY_DIR/info.new" "$REDIS_COPY_DIR/info"
    ok 'Копия Redis читается' "ключей $keys"
    ok 'Очереди старого прода не переносятся' "ключей очередей $queues, задач в них $pending"
    ok 'Кэш карт порталов не переносится' "ключей $portal, приложения возьмут карты заново"
}

check_redis_proven() { # <секунды остановки>
    local taken copy
    taken=$(redis_info taken); copy=$(redis_info copy)
    if [ -z "$taken" ] || [ -z "$copy" ] || [ ! -s "$REDIS_COPY_DIR/old.rdb.gz" ]; then bad 'Копия Redis проверена' 'проверенной копии нет'; return 0; fi
    val redis_copy "$copy"
    val redis_volatile "$(redis_info volatile)"
    val redis_taken "$taken"
    ok 'Копия Redis проверена' "ключей к переносу $copy"
    if redis_copy_is_fresh "$1"; then
        ok 'Копия Redis снята после остановки старого прода' "$(msk_time "$taken") МСК"
    else
        bad 'Копия Redis снята после остановки старого прода' "она от $(msk_time "$taken") МСК, прод остановлен $(msk_time "$1") МСК — изменения между ними потерялись бы"
    fi
}

# ---------- загрузка в Redis узлов: прежнее содержимое стирается, запись — только через главный ----------
port_busy() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; } # <порт>
redis_all_online() { # <адрес главного>: он главный и видит двух других
    local said
    said=$(redis_shell -h "$1" info replication | tr -d '\r') || return 1
    [[ "$said" == *role:master* ]] && [ "$(grep -c '^slave[0-9]*:.*state=online' <<<"$said" || true)" = 2 ]
}
# WAIT ждёт только записи своего же соединения, а ключи писало чужое. Поэтому сначала пишем и стираем
# отметку сами: записи идут по порядку, дошла она — дошло и всё до неё
redis_wait_others() { # <адрес главного>
    local deadline got
    deadline=$(($(now_epoch) + 600))
    while :; do
        got=$(printf 'SET april-migrate:mark 1\nDEL april-migrate:mark\nWAIT 2 60000\n' | redis_talk -h "$1" | tr -d '\r' | tail -n 1) || got=""
        [ "$got" != 2 ] || return 0
        [ "$(now_epoch)" -lt "$deadline" ] || return 1
        note "получили все данные других узлов: ${got:-нет ответа} из 2, жду"
        sleep 5
    done
}

# Загрузка стирает Redis узлов целиком, вместе с ключами любой программы, которая живёт в нём рядом
redis_foreign_words() { printf 'ключей %s по шаблону %s — очистка стёрла бы их' "$1" "${REDIS_FOREIGN[*]}"; } # <сколько>
check_redis_foreign() {
    local main foreign
    main=$(redis_main_address)
    if ! [[ "$main" =~ ^10\.10\.0\.[1-9]$ ]] || ! foreign=$(redis_foreign_count redis_shell -h "$main"); then
        bad 'В Redis узлов нет ключей других программ' 'главный Redis узлов не отвечает'
    elif [ "$foreign" = 0 ]; then
        ok 'В Redis узлов нет ключей других программ'
    else
        bad 'В Redis узлов нет ключей других программ' "$(redis_foreign_words "$foreign")"
    fi
}

job_redis_load() { # <секунды остановки>
    local main said keys foreign again='В Redis узлов неполные данные: запустить шаг ещё раз — загрузка начнётся заново'
    check_idle fresh
    check_apps_stopped
    [ "$FAILED" = 0 ] || exit 1
    [ -n "$(redis_info copy)" ] || refuse 'Копия Redis проверена' 'проверенной копии нет — Redis узлов не тронут'
    redis_copy_is_fresh "$1" || refuse 'Копия Redis снята после остановки старого прода' 'нет — Redis узлов не тронут'
    [ "$(sha256sum "$REDIS_COPY_DIR/old.rdb.gz" | cut -d' ' -f1)" = "$(redis_info sum)" ] || refuse 'Копия Redis не изменилась после проверки' 'изменилась — Redis узлов не тронут'
    REDIS_TARGET_PASSWORD=$(env_of "$CLUSTER_ENV" REDIS_PASSWORD)
    [ -n "$REDIS_TARGET_PASSWORD" ] || refuse 'Пароль Redis узла' 'не найден в настройках кластера'
    main=$(redis_main_address)
    [[ "$main" =~ ^10\.10\.0\.[1-9]$ ]] || refuse 'Главный Redis известен' 'нет ответа, какой Redis главный, — Redis узлов не тронут'
    redis_all_online "$main" || refuse 'Все узлы Redis в строю' 'не все — Redis узлов не тронут'

    trap 'redis_temp_clean "$REDIS_FEED"' EXIT
    redis_temp_clean "$REDIS_FEED" # мог остаться от оборванного запуска и держать порт
    ! port_busy "$REDIS_FEED_PORT" || refuse 'Временный Redis с копией запущен' "порт $REDIS_FEED_PORT на узле занят другой программой — Redis узлов не тронут"
    note 'читаю копию во временном Redis'
    redis_temp_start "$REDIS_FEED" "$REDIS_FEED_PORT" "$(redis_image)" "$REDIS_COPY_DIR/old.rdb.gz" --network host ||
        refuse 'Временный Redis с копией запущен' 'не запустился, причина — в журнале шага. Redis узлов не тронут'

    foreign=$(redis_foreign_count redis_target "$REDIS_FEED" "$main" 6379) ||
        refuse 'В Redis узлов нет ключей других программ' 'посчитать не получилось — Redis узлов не тронут'
    [ "$foreign" = 0 ] || refuse 'В Redis узлов нет ключей других программ' "$(redis_foreign_words "$foreign")"
    note 'заменяю содержимое Redis узлов'
    sed -i '/^loaded/d' "$REDIS_COPY_DIR/info"
    [ "$(redis_shell -h "$main" FLUSHALL | tr -d '\r')" = OK ] || refuse 'Прежнее содержимое Redis узлов стёрто' 'главный Redis отказал — запустить шаг ещё раз'
    said=$(redis_push "$REDIS_FEED" "$REDIS_FEED_PORT" "$main" 6379) || refuse 'Ключи переданы в Redis узлов' "Redis ответил: $said. $again"
    keys=$(redis_same "$REDIS_FEED" "$REDIS_FEED_PORT" "$main" 6379) || refuse 'Ключей в Redis узлов столько же, сколько в копии' "$keys. $again"
    note 'жду, пока данные дойдут до двух других узлов'
    redis_wait_others "$main" || refuse 'Все узлы Redis получили данные' 'не получили за 10 минут — проверить связь между узлами и запустить шаг ещё раз'
    printf 'loaded=%s\nloaded_keys=%s\n' "$(now_epoch)" "$keys" >> "$REDIS_COPY_DIR/info"
    ok 'Redis узлов заменён копией старого прода' "ключей $keys, без очередей и карт порталов"
}

# ---------- сверка ----------
# Меньше, чем было в копии, может стать только из-за ключей, у которых кончился срок жизни
redis_count_fits() { [ "$1" -le "$2" ] && [ "$1" -ge $((10#$2 - 10#$3)) ]; } # <есть> <было> <из них со сроком жизни>

check_redis_loaded() { # <секунды остановки>
    local loaded keys copy volatile
    loaded=$(redis_info loaded); keys=$(redis_info loaded_keys); copy=$(redis_info copy); volatile=$(redis_info volatile)
    val redis_copy "$copy"
    val redis_volatile "$volatile"
    if [ -z "$loaded" ] || [ -z "$copy" ] || [ "$loaded" -lt "$1" ]; then
        bad 'Redis старого прода загружен' 'нет: после остановки старого прода загрузка не закончена'
    elif redis_count_fits "$keys" "$copy" "$volatile"; then
        ok 'Redis старого прода загружен' "ключей $keys, $(msk_time "$loaded") МСК"
    else
        bad 'Redis старого прода загружен' "ключей $keys, а в копии $copy"
    fi
}

check_redis_keys() { # <сколько ожидается> <сколько из них со сроком жизни>
    local said keys
    said=$(redis_count redis_shell) || { bad 'Redis узла совпал с копией' 'Redis узла не отвечает'; return 0; }
    keys="${said%% *}"
    val redis_keys "$keys"
    if redis_count_fits "$keys" "$1" "$2"; then
        ok 'Redis узла совпал с копией' "ключей $keys$([ "$keys" = "$((10#$1))" ] || echo ", у $((10#$1 - keys)) кончился срок жизни")"
    else
        bad 'Redis узла совпал с копией' "ключей $keys, а в копии $1"
    fi
}
