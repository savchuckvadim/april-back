#!/usr/bin/env bash
# Проверка ci-gate.sh без узла: во временном каталоге лежат подставные deploy-back.sh и deploy-front.sh,
# которые только записывают, с чем их вызвали. Ничего не ставит и никуда не ходит.
#   bash infra/ha/node/ci-gate.test.sh
set -uo pipefail
HERE="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
GATE="$HERE/ci-gate.sh"
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
mkdir -p "$T/opt/april/back/infra/ha/node" "$T/opt/april/front"
for kind in back front; do
    printf '#!/usr/bin/env bash\nprintf "%%s\\n" "%s $*" >> "%s/called"\n' "$kind" "$T" >"$T/opt/april/back/infra/ha/node/deploy-$kind.sh"
done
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

expect_ok 'бэк, два приложения' "back $SHA admin event-sales" "back $SHA admin event-sales"
expect_ok 'бэк, all' "back $SHA all" "back $SHA all"
expect_ok 'фронт, одно приложение' "front $SHA konstructor" "front $SHA konstructor"

expect_refuse 'пустая команда' ''
expect_refuse 'оболочка' 'bash'
expect_refuse 'чужая команда' 'cat /etc/shadow'
expect_refuse 'точка с запятой' "back $SHA admin; id"
expect_refuse 'подстановка' "back $SHA \$(id)"
expect_refuse 'обратные кавычки' "back $SHA \`id\`"
expect_refuse 'путь в имени приложения' "back $SHA ../../etc"
expect_refuse 'ключ вместо приложения' "back $SHA --help"
expect_refuse 'короткий номер коммита' 'back 0123abc admin'
expect_refuse 'latest вместо номера коммита' 'back latest all'
expect_refuse 'заглавные буквы в номере' "back ${SHA^^} admin"
expect_refuse 'нет приложений' "back $SHA"
expect_refuse 'ping с аргументом' 'ping now'
expect_refuse 'двадцать одно приложение' "back $SHA $(printf 'a%s ' $(seq 1 21))"
expect_refuse 'перевод строки' "back $SHA admin"$'\n''id'
expect_refuse 'длинная команда' "back $SHA $(printf 'abcdefghij%.0s' $(seq 1 45))"

# ping: без отметок, с отметкой версии infra и с compose фронта
answer="$(run ping)"
if [[ "$answer" =~ ^ok\ [A-Za-z0-9._-]+\ infra=unknown\ front=none$ ]]; then echo 'да   ping без отметок'; else echo "НЕТ  ping без отметок — «$answer»"; FAILED=1; fi
printf '%s\n' "$SHA" >"$T/opt/april/back/infra/.ref"
printf 'services: {}\n' >"$T/opt/april/front/docker-compose.prod.yml"
want="$(sha256sum "$T/opt/april/front/docker-compose.prod.yml" | cut -c1-64)"
answer="$(run ping)"
if [[ "$answer" =~ ^ok\ [A-Za-z0-9._-]+\ infra=$SHA\ front=$want$ ]]; then echo 'да   ping с отметками'; else echo "НЕТ  ping с отметками — «$answer»"; FAILED=1; fi
printf 'мусор\n' >"$T/opt/april/back/infra/.ref"
answer="$(run ping)"
if [[ "$answer" == *' infra=unknown '* ]]; then echo 'да   ping с испорченной отметкой'; else echo "НЕТ  ping с испорченной отметкой — «$answer»"; FAILED=1; fi

# Без подставных скриптов — отказ, а не молчание
rm -f "$T/opt/april/back/infra/ha/node/deploy-back.sh"
expect_refuse 'скрипта выкладки на узле нет' "back $SHA admin"

[ "$FAILED" -eq 0 ] && echo 'все проверки прошли' || echo 'ЕСТЬ ОШИБКИ'
exit "$FAILED"
