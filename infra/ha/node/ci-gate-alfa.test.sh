#!/usr/bin/env bash
# Проверка ci-gate-alfa.sh без узла: во временном каталоге лежит подставной deploy-alfa.sh, который только
# записывает, с чем его вызвали. Ничего не ставит и никуда не ходит.
#   bash infra/ha/node/ci-gate-alfa.test.sh
set -uo pipefail
HERE="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
GATE="$HERE/ci-gate-alfa.sh"
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
mkdir -p "$T/opt/april/back/infra/ha/node" "$T/var/www/html/alfacentr"
printf '#!/usr/bin/env bash\nprintf "%%s\\n" "alfa $*" >> "%s/called"\n' "$T" >"$T/opt/april/back/infra/ha/node/deploy-alfa.sh"
SHA=0123456789abcdef0123456789abcdef01234567
FAILED=0

run() { SSH_ORIGINAL_COMMAND="$1" bash "$GATE" --root "$T" 2>&1; }
expect_ok() { # <название> <команда> <что должно быть вызвано>
    : >"$T/called"
    if run "$2" >/dev/null && [ "$(cat "$T/called")" = "$3" ]; then echo "да   $1"; else echo "НЕТ  $1 — вызвано «$(cat "$T/called")»"; FAILED=1; fi
}
expect_refuse() { # <название> <команда>
    local out code
    : >"$T/called"
    out="$(run "$2")"; code=$?
    if [ "$code" -eq 64 ] && [ ! -s "$T/called" ] && [[ "$out" == ОТКАЗ:* ]]; then echo "да   отказ: $1"
    else echo "НЕТ  отказ: $1 — код $code, вызвано «$(cat "$T/called")», ответ «$out»"; FAILED=1; fi
}
expect_ping() { # <название> <шаблон ответа>
    local answer
    answer="$(run ping)"
    if [[ "$answer" =~ $2 ]]; then echo "да   $1"; else echo "НЕТ  $1 — «$answer»"; FAILED=1; fi
}

expect_ok 'бэк' "api $SHA" "alfa api $SHA"
expect_ok 'фронт' "front $SHA" "alfa front $SHA"

expect_refuse 'пустая команда' ''
expect_refuse 'оболочка' 'bash'
expect_refuse 'чужая команда' 'cat /etc/shadow'
expect_refuse 'действия April этим ключом' "back $SHA all"
expect_refuse 'точка с запятой' "api $SHA; id"
expect_refuse 'подстановка' "api \$(id)"
expect_refuse 'обратные кавычки' "api \`id\`"
expect_refuse 'ключ вместо номера коммита' 'api --help'
expect_refuse 'короткий номер коммита' 'api 0123abc'
expect_refuse 'latest вместо номера коммита' 'front latest'
expect_refuse 'заглавные буквы в номере' "api ${SHA^^}"
expect_refuse 'нет номера коммита' 'api'
expect_refuse 'лишний аргумент' "api $SHA front"
expect_refuse 'два номера коммита' "api $SHA $SHA"
expect_refuse 'ping с аргументом' 'ping now'
expect_refuse 'перевод строки' "api $SHA"$'\n''id'
expect_refuse 'длинная команда' "api $SHA $(printf 'abcdefghij%.0s' $(seq 1 10))"

# ping: без файлов, с файлами, с испорченными значениями
expect_ping 'ping без файлов' '^ok [A-Za-z0-9._-]+ infra=unknown compose=none api=none front=none role=unknown$'
A="$T/var/www/html/alfacentr"
printf '%s\n' "$SHA" >"$T/opt/april/back/infra/.ref"
printf 'services: {}\n' >"$A/docker-compose.yml"
expect_ping 'ping с одним файлом compose из двух — отпечатка нет' ' compose=none '
printf 'services:\n  api-alfacentr: {}\n' >"$A/docker-compose.ha.yml"
FRONT=89abcdef0123456789abcdef0123456789abcdef
printf 'APP_ROLE=standby\nHA_REDIS_PASSWORD=секрет не для ответа\nAPI_TAG=%s\nFRONT_TAG=%s\n' "$SHA" "$FRONT" >"$A/.env"
want="$(cat "$A/docker-compose.yml" "$A/docker-compose.ha.yml" | sha256sum | cut -c1-64)"
expect_ping 'ping с отметками' "^ok [A-Za-z0-9._-]+ infra=$SHA compose=$want api=$SHA front=$FRONT role=standby\$"
answer="$(run ping)"
if [[ "$answer" != *секрет* ]]; then echo 'да   ping не отдаёт остальные строки .env'; else echo "НЕТ  ping отдал лишнее — «$answer»"; FAILED=1; fi
printf 'APP_ROLE=active; id\nAPI_TAG=latest\nFRONT_TAG=%s\r\n' "$FRONT" >"$A/.env"
expect_ping 'ping с испорченными значениями: роль и версия не подставляются как есть' " api=none front=$FRONT role=unknown\$"
printf 'мусор\n' >"$T/opt/april/back/infra/.ref"
expect_ping 'ping с испорченной отметкой infra' ' infra=unknown '

# Без скрипта выкладки — отказ, а не молчание
rm -f "$T/opt/april/back/infra/ha/node/deploy-alfa.sh"
expect_refuse 'скрипта выкладки на узле нет' "api $SHA"

[ "$FAILED" -eq 0 ] && echo 'все проверки прошли' || echo 'ЕСТЬ ОШИБКИ'
exit "$FAILED"
