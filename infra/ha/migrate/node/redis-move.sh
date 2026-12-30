# shellcheck shell=bash
# Перенос ключей из одного Redis в другой. Про кластер, Sentinel и узлы здесь ничего не известно: этот же
# код на настоящем Redis проверяет tests/live-redis.sh.
#
# Источник — временный Redis с копией, без пароля. Цель — «адрес порт», её пароль — в переменной
# REDIS_TARGET_PASSWORD: в командах и в списке процессов его нет.

# Что не переносится — один список для счёта, переноса и сверки. Шаблон — начало имени и * в конце:
#   bull:*    очереди: незаконченные задачи старого прода выполнять заново не нужно;
#   portal_*  карты порталов, кэш на 10 часов. Приложение само возьмёт карту у источника. С готовым кэшем отказ
#             источника всплыл бы не на проверке до клиентов, а через несколько часов.
REDIS_SKIP=('bull:*' 'portal_*')
# Ключи других программ в общем Redis: при них очистка запрещена. Вид шаблонов — тот же
REDIS_FOREIGN=('alfa:*')

redis_source() { # <контейнер> <порт> <команда redis…>
    local name="$1" port="$2"; shift 2
    docker exec "$name" redis-cli -p "$port" "$@" </dev/null
}
redis_target() { # <контейнер, из которого спрашиваем> <адрес> <порт> <команда redis…>
    local from="$1" host="$2" port="$3"; shift 3
    REDISCLI_AUTH="$REDIS_TARGET_PASSWORD" docker exec -e REDISCLI_AUTH "$from" redis-cli -h "$host" -p "$port" "$@" </dev/null
}

# ---------- временный Redis с копией ----------
# Данные — в /var/tmp, на диск ничего не сохраняет, отвечает только этой же машине
redis_temp_clean() { docker rm -f "$1" >/dev/null 2>&1 || true; rm -rf "$ROOT/var/tmp/$1"; } # <имя>
redis_temp_start() { # <имя> <порт> <образ> <копия .rdb.gz> <параметры docker…>
    local name="$1" port="$2" image="$3" copy="$4" dir="$ROOT/var/tmp/$1" deadline; shift 4
    redis_temp_clean "$name"
    { mkdir -p "$dir" && gunzip -c "$copy" > "$dir/dump.rdb"; } || return 1
    docker run -d --name "$name" "$@" -v "$dir:/data" "$image" redis-server --bind 127.0.0.1 --port "$port" \
        --appendonly no --save '' --dir /data --dbfilename dump.rdb >/dev/null || return 1
    deadline=$(($(now_epoch) + 600))
    # Перевод строки в образце обязателен: рядом есть async_loading, она равна нулю и во время чтения копии
    until [[ "$(redis_source "$name" "$port" info persistence 2>/dev/null | tr -d '\r')" == *$'\n''loading:0'* ]]; do
        # Испорченную копию Redis не принимает и останавливается — ждать нечего
        if [ "$(docker inspect -f '{{.State.Running}}' "$name" 2>/dev/null)" != true ] || [ "$(now_epoch)" -ge "$deadline" ]; then
            docker logs --tail 20 "$name" >&2 || true
            return 1
        fi
        sleep 1
    done
}

# ---------- счёт ----------
# <команда redis> — функция с её первыми аргументами: redis_source <контейнер> <порт>
redis_dbs() { # <команда redis…>: номера баз, в которых есть ключи
    local said
    said=$("$@" info keyspace | tr -d '\r') || return 1
    # Отказ («нужен пароль») redis-cli отдаёт с кодом 0; без этой проверки он читался бы как «ключей нет»
    [[ "$said" == '# Keyspace'* ]] || return 1
    sed -n 's/^db\([0-9]*\):.*/\1/p' <<<"$said"
}
# Не DBSIZE: он считает и просроченные ключи, которые Redis ещё не убрал, а SCAN их не отдаёт
REDIS_COUNT_LUA="local n, c = {0, 0}, '0'
for i = 1, #ARGV do n[i + 2] = 0 end
local function place(k)
  for i, skip in ipairs(ARGV) do
    if string.sub(k, 1, #skip - 1) == string.sub(skip, 1, -2) then return i + 2 end
  end
  return 1
end
repeat
  local r = redis.call('SCAN', c, 'COUNT', 1000)
  c = r[1]
  for _, k in ipairs(r[2]) do
    local p = place(k)
    n[p] = n[p] + 1
    if p == 1 and redis.call('PTTL', k) >= 0 then n[2] = n[2] + 1 end
  end
until c == '0'
return table.concat(n, ' ')"
# Числа по всем базам: ключей к переносу, из них со сроком жизни, дальше — сколько ключей у каждого шаблона REDIS_SKIP
redis_count() { # <команда redis…>
    local dbs db said got i total=(0 0 "${REDIS_SKIP[@]/*/0}")
    dbs=$(redis_dbs "$@") || return 1
    for db in $dbs; do
        said=$("$@" -n "$db" EVAL "$REDIS_COUNT_LUA" 0 "${REDIS_SKIP[@]}" | tr -d '\r') || return 1
        [[ "$said" =~ ^[0-9]+(\ [0-9]+)+$ ]] || return 1
        read -ra got <<<"$said"
        [ "${#got[@]}" = "${#total[@]}" ] || return 1
        for i in "${!total[@]}"; do total[i]=$((total[i] + got[i])); done
    done
    printf '%s\n' "${total[*]}"
}
# Сколько во всех базах ключей других программ. Тот же счёт, только вместо REDIS_SKIP — шаблоны REDIS_FOREIGN
redis_foreign_count() { # <команда redis…>
    local REDIS_SKIP=("${REDIS_FOREIGN[@]}") said n total=0
    said=$(redis_count "$@") || return 1
    for n in $(cut -d' ' -f3- <<<"$said"); do total=$((total + n)); done
    printf '%s\n' "$total"
}

# ---------- перенос ----------
# Имена ключей из stdin → команды MIGRATE по 100 ключей, сразу в протоколе Redis: перед каждым словом его
# длина в байтах (LC_ALL=C), поэтому пробелы, кавычки и русские буквы в именах ничего не ломают.
# shellcheck disable=SC2016 # это программа awk
REDIS_MIGRATE_AWK='
function word(s) { printf "$%d\r\n", length(s); printf "%s\r\n", s }
function send(   i) {
    if (n == 0) return
    printf "*%d\r\n", 11 + n
    word("MIGRATE"); word(host); word(port); word(""); word(db); word("10000")
    word("COPY"); word("REPLACE"); word("AUTH"); word(ENVIRON["REDIS_TARGET_PASSWORD"]); word("KEYS")
    for (i = 1; i <= n; i++) word(key[i])
    n = 0
}
BEGIN { skips = split(skip, start, " ") }
{ for (s = 1; s <= skips; s++) if (substr($0, 1, length(start[s]) - 1) "*" == start[s]) next }
{ key[++n] = $0 }
n == 100 { send() }
END { send() }'

# Код 0 — источник отдал всё, цель приняла всё без ошибок. Иначе в stdout — что ответил Redis
redis_push() { # <контейнер-источник> <порт источника> <адрес цели> <порт цели>
    local dbs db said rc
    dbs=$(redis_dbs redis_source "$1" "$2") || { echo 'копия не ответила'; return 1; }
    for db in $dbs; do
        rc=0
        # Ждать ответа дольше обычных 30 с: сотня крупных ключей по сети идёт не мгновенно
        said=$(redis_source "$1" "$2" -n "$db" --scan |
            REDIS_TARGET_PASSWORD="$REDIS_TARGET_PASSWORD" LC_ALL=C awk -v host="$3" -v port="$4" -v db="$db" -v skip="${REDIS_SKIP[*]}" "$REDIS_MIGRATE_AWK" |
            docker exec -i "$1" redis-cli -p "$2" -n "$db" --pipe --pipe-timeout 600 2>&1) || rc=$?
        said=$(tr -d '\r' <<<"$said")
        printf 'база %s: %s\n' "$db" "$said" >&2
        if [ "$rc" != 0 ] || ! grep -q '^errors: 0, replies: [0-9]' <<<"$said"; then
            said=$(sed -E '/^(All data transferred|Last reply received|errors: )/d; /^$/d' <<<"$said")
            said="${said%%$'\n'*}"
            printf '%s\n' "${said:-передача оборвалась}"
            return 1
        fi
    done
}

# Перенесённых ключей у цели столько же, сколько в копии? В stdout — сколько их у цели или чем числа отличаются.
# Три попытки: у ключа срок жизни может кончиться между двумя счётами
redis_same() { # <контейнер-источник> <порт источника> <адрес цели> <порт цели>
    local try here there
    for try in 1 2 3; do
        [ "$try" = 1 ] || sleep 2
        here=$(redis_count redis_source "$1" "$2") && there=$(redis_count redis_target "$1" "$3" "$4") ||
            { echo 'посчитать не получилось'; return 1; }
        here="${here%% *}"; there="${there%% *}"
        [ "$here" != "$there" ] || { printf '%s\n' "$there"; return 0; }
    done
    printf 'в копии %s, перенесено %s\n' "$here" "$there"
    return 1
}
