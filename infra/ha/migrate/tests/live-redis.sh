#!/usr/bin/env bash
# Перенос Redis на НАСТОЯЩЕМ Redis: выгрузка скриптом старого сервера → временный Redis с копией → ключи
# в другой Redis, закрытый паролем → сверка. Заглушки такого не покажут. В run.sh не входит.
#
#   infra/ha/migrate/tests/live-redis.sh      на сервере с docker и образом redis:7, администратором
#
# Поднимает три своих контейнера april-migrate-live-*; слушают они только 127.0.0.1, порты берут свободные.
# Данные — во временной папке, в конце всё убирается. Контейнеры кластера, Redis узла и настройки не трогает.
set -euo pipefail
umask 077
HERE="$(cd "$(dirname "$0")" && pwd)"
IMAGE="${REDIS_IMAGE:-redis:7}"
OLD=april-migrate-live-old COPY=april-migrate-live-copy TARGET=april-migrate-live-target
[ "$(id -u)" = 0 ] || { echo 'нужен вход администратором' >&2; exit 2; }
docker image inspect "$IMAGE" >/dev/null 2>&1 || { echo "нет образа $IMAGE" >&2; exit 2; }

MIGRATE_NODE_ROOT=$(mktemp -d) # корень «узла»: временный Redis положит данные сюда, а не в /var/tmp сервера
WATCHER=""
finish() {
    [ -z "$WATCHER" ] || kill "$WATCHER" 2>/dev/null || true
    docker rm -f "$OLD" "$COPY" "$TARGET" >/dev/null 2>&1 || true
    rm -rf "$MIGRATE_NODE_ROOT"
}
trap finish EXIT
. "$HERE/../lib/common.sh"
. "$HERE/../node/common.sh"
. "$HERE/../node/redis-move.sh"

PASSED=0; MISSED=0
check_that() { # <название> <команда…>
    local name="$1"; shift
    if "$@"; then PASSED=$((PASSED + 1)); printf '  ok   %s\n' "$name"; else MISSED=$((MISSED + 1)); printf '  НЕТ  %s\n' "$name"; fi
}
not() { ! "$@"; }
gone() { ! docker inspect "$1" >/dev/null 2>&1; } # <контейнер>
free_port() { # <с какого искать>
    local port
    for port in $(seq "$1" $(($1 + 50))); do
        (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null || { printf '%s' "$port"; return 0; }
    done
    echo 'нет свободного порта' >&2; return 1
}
wait_ping() { # <команда redis…>
    local i
    for i in $(seq 1 50); do [ "$("$@" ping 2>/dev/null)" != PONG ] || return 0; sleep 0.2; done
    echo "временный Redis не ответил за 10 секунд: $*" >&2; return 1
}
old() { docker exec "$OLD" redis-cli "$@" </dev/null; }
target() { redis_target "$TARGET" 127.0.0.1 "$TARGET_PORT" "$@"; }
fill() { old "$@" >/dev/null; }

COPY_PORT=$(free_port 6410); TARGET_PORT=$(free_port 6470)
REDIS_TARGET_PASSWORD="live-$(od -An -N12 -tx1 /dev/urandom | tr -d ' \n')"

echo '== «старый» Redis и цель с паролем'
docker rm -f "$OLD" "$COPY" "$TARGET" >/dev/null 2>&1 || true
docker run -d --name "$OLD" --network none "$IMAGE" redis-server --save '' --appendonly no --enable-debug-command local >/dev/null
docker run -d --name "$TARGET" --network host "$IMAGE" redis-server --bind 127.0.0.1 --port "$TARGET_PORT" \
    --save '' --appendonly no --enable-debug-command local >/dev/null
wait_ping old
wait_ping docker exec "$TARGET" redis-cli -p "$TARGET_PORT"
# Пароль — через stdin: в параметрах запуска его показал бы список процессов
printf 'CONFIG SET requirepass %s\n' "$REDIS_TARGET_PASSWORD" | docker exec -i "$TARGET" redis-cli -p "$TARGET_PORT" >/dev/null
wait_ping target

echo '== образцы'
fill set 'строка' 'значение с "кавычками" и русскими буквами'
fill set 'имя с пробелом' 1 EX 600
fill set "кавычка ' и \" вместе" 2 PX 900000
fill set '{"json":"в имени","n":[1,2]}' 3
fill hset hash a 1 b 'два слова'
fill rpush list 1 2 3
fill sadd set a b c
fill zadd zset 1 a 2.5 b
fill xadd stream '*' field value
fill expire hash 1200
fill -n 1 set 'вторая база' 4 EX 700
fill eval "return redis.call('SET', KEYS[1], string.rep('x', 8 * 1024 * 1024))" 1 'крупный'
fill debug populate 20000 cache 200
fill set 'просрочен' 5 PX 50
fill rpush bull:q:wait 1 2
fill zadd bull:q:delayed 1 3
fill hset bull:q:1 name job
fill -n 1 rpush bull:other:wait 1
fill set portal_example.bitrix24.ru '{"id":1}' EX 36000
fill set portal-notes 6
sleep 1
EXPIRING=('0 имя с пробелом' "0 кавычка ' и \" вместе" '0 hash' '1 вторая база')
WANT=20012 # 11 образцов нулевой базы, 1 первой, 20000 одинаковых

echo '== выгрузка скриптом старого сервера'
export_part() { env -u SSH_ORIGINAL_COMMAND BACKUP_ENV="$ROOT/none" REDIS_CONTAINER="$OLD" bash "$HERE/../../../backup/server/backup-export.sh" "$1"; }
said=$(export_part redis-ping) || said=""
printf '  %s\n' "$said"
check_that 'redis-ping: «ok», ключи обеих баз, занятая память' grep -qE '^ok 200[0-9]{2} [0-9]+$' <<<"$said"
rc=0; export_part redis > "$ROOT/old.rdb.gz" || rc=$?
check_that 'redis: выгрузка закончилась без ошибки' test "$rc" = 0
check_that 'снимок целый и начинается с REDIS' test "$(gunzip -c "$ROOT/old.rdb.gz" | head -c 5 | tr -d '\0' || true)" = REDIS

echo '== временный Redis с копией'
mkdir -p "$ROOT/var/tmp"
gunzip -c "$ROOT/old.rdb.gz" 2>/dev/null | head -c 100000 | gzip > "$ROOT/broken.rdb.gz" || true
check_that 'недописанный снимок не принят' not redis_temp_start "$COPY" "$COPY_PORT" "$IMAGE" "$ROOT/broken.rdb.gz" --network host 2>/dev/null
check_that 'снимок принят' redis_temp_start "$COPY" "$COPY_PORT" "$IMAGE" "$ROOT/old.rdb.gz" --network host
said=$(redis_count redis_source "$COPY" "$COPY_PORT") || said=""
printf '  ключей к переносу, из них со сроком жизни, очередей, карт порталов: %s\n' "$said"
check_that 'счёт: ключи обеих баз, очереди и карты порталов отдельно, просроченного нет' test "$said" = "$WANT 4 4 1"

echo '== перенос'
# Пароль не должен мелькнуть в списке процессов ни на миг
(while :; do ps -eww -o args; done > "$ROOT/processes") & WATCHER=$!
sleep 1; started=$(now_epoch)
rc=0; said=$(redis_push "$COPY" "$COPY_PORT" 127.0.0.1 "$TARGET_PORT") || rc=$?
printf '  за %s с, код %s %s\n' "$(($(now_epoch) - started))" "$rc" "$said"
check_that 'ключи переданы без ошибок' test "$rc:$said" = 0:
rc=0; said=$(redis_same "$COPY" "$COPY_PORT" 127.0.0.1 "$TARGET_PORT") || rc=$?
check_that 'сверка: ключей поровну' test "$rc:$said" = "0:$WANT"
kill "$WATCHER"; wait "$WATCHER" 2>/dev/null || true; WATCHER=""
check_that 'список процессов снимался во время переноса' grep -q -- '--pipe' "$ROOT/processes"
# Сам образец — через файл: в параметрах grep он был бы виден
printf '%s\n' "$REDIS_TARGET_PASSWORD" > "$ROOT/password"
check_that 'пароля в списке процессов не было' not grep -qFf "$ROOT/password" "$ROOT/processes"

echo '== что получилось'
said=$(redis_count target) || said=""
check_that 'очередей и карт порталов у цели нет' test "$said" = "$WANT 4 0 0"
check_that 'карты portal_example.bitrix24.ru в цели нет, в источнике есть' test "$(target exists portal_example.bitrix24.ru):$(old exists portal_example.bitrix24.ru)" = 0:1
for pair in "${EXPIRING[@]}"; do
    db="${pair%% *}"; key="${pair#* }"
    was=$(old -n "$db" pexpiretime "$key"); now=$(target -n "$db" pexpiretime "$key"); shift_ms=$((now - was))
    check_that "срок жизни тот же, ±2 с: $key (разница ${shift_ms#-} мс)" test "$was" -gt 0 -a "$now" -gt 0 -a "${shift_ms#-}" -le 2000
done
check_that 'значение со словами и кавычками' test "$(target get 'строка')" = 'значение с "кавычками" и русскими буквами'
for key in hash list set zset stream 'крупный' "кавычка ' и \" вместе" '{"json":"в имени","n":[1,2]}'; do
    check_that "вид и значение те же: $key" test "$(target type "$key") $(target debug digest-value "$key")" = "$(old type "$key") $(old debug digest-value "$key")"
done
# Без очередей и карт порталов содержимое должно совпасть целиком: отпечаток считает сам Redis по всем базам, ключам и значениям
fill del bull:q:wait bull:q:delayed bull:q:1 portal_example.bitrix24.ru
fill -n 1 del bull:other:wait
check_that 'отпечаток всего содержимого тот же' test "$(target debug digest)" = "$(old debug digest)"

echo '== повтор и отказы'
check_that 'повторный перенос проходит' redis_push "$COPY" "$COPY_PORT" 127.0.0.1 "$TARGET_PORT" 2>/dev/null
check_that 'и лишних ключей не добавляет' test "$(redis_count target)" = "$WANT 4 0 0"
target set alfa:x 1 >/dev/null
check_that 'ключ другой программы замечен' test "$(redis_foreign_count target)" = 1
target del alfa:x >/dev/null
check_that 'ключ другой программы убран — их ноль' test "$(redis_foreign_count target)" = 0
target del 'строка' >/dev/null
rc=0; said=$(redis_same "$COPY" "$COPY_PORT" 127.0.0.1 "$TARGET_PORT") || rc=$?
check_that 'пропавший ключ замечен' test "$rc:$said" = "1:в копии $WANT, перенесено $((WANT - 1))"
right="$REDIS_TARGET_PASSWORD"; REDIS_TARGET_PASSWORD=wrong
rc=0; said=$(redis_push "$COPY" "$COPY_PORT" 127.0.0.1 "$TARGET_PORT" 2>/dev/null) || rc=$?
printf '  с неверным паролем: код %s, «%s»\n' "$rc" "$said"
check_that 'неверный пароль — отказ с причиной' test "$rc" = 1 -a -n "$said"
check_that 'счёт с неверным паролем — ошибка, а не «ноль ключей»' not redis_count target 2>/dev/null
REDIS_TARGET_PASSWORD="$right"
redis_temp_clean "$COPY"
check_that 'временный Redis убран' gone "$COPY"

printf '\nпрошло: %s, не прошло: %s\n' "$PASSED" "$MISSED"
[ "$MISSED" = 0 ]
