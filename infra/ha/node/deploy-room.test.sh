#!/usr/bin/env bash
# Проверка deploy-room.sh без узла: df, docker и april-image-clean подставные, лежат во временном
# каталоге и пишут, в каком порядке их вызвали. Ничего не ставит и никуда не ходит.
#   bash infra/ha/node/deploy-room.test.sh
set -uo pipefail
HERE="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
LIB="$HERE/deploy-room.sh"
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
FAILED=0

# Подставные команды. Сколько «свободно», говорит файл free; пустой файл — df ничего не ответил
cat >"$T/df" <<EOF
#!/usr/bin/env bash
echo "df \$*" >> "$T/called"
[ -s "$T/free" ] || exit 1
printf 'Avail\n%sG\n' "\$(cat "$T/free")"
EOF
cat >"$T/docker" <<EOF
#!/usr/bin/env bash
echo "docker \$1" >> "$T/called"
[ "\$1" = info ] && echo /var/lib/docker
exit 0
EOF
cat >"$T/april-image-clean" <<EOF
#!/usr/bin/env bash
echo "clean" >> "$T/called"
EOF
chmod +x "$T/df" "$T/docker" "$T/april-image-clean"

# Один вызов в чистой оболочке: <свободно ГБ|пусто> [порог] — печатает ответ, код возврата — код функции
room() {
    : >"$T/called"
    printf '%s' "$1" >"$T/free"
    PATH="$T:$PATH" DEPLOY_MIN_FREE_GB="${2-}" bash -c '
        [ -n "$DEPLOY_MIN_FREE_GB" ] || unset DEPLOY_MIN_FREE_GB
        . "$0"; deploy_make_room бэк' "$LIB" 2>&1
}
order() { tr '\n' ' ' <"$T/called" | sed 's/ $//'; }

expect_ok() { # <название> <свободно> [порог]
    local out code
    out="$(room "$2" "${3-}")"; code=$?
    if [ "$code" -eq 0 ] && [[ "$out" == "место на диске: свободно $2 ГБ"* ]]; then echo "да   $1"
    else echo "НЕТ  $1 — код $code, ответ «$out»"; FAILED=1; fi
}
expect_refuse() { # <название> <свободно> <порог|пусто> <что должно быть в ответе>
    local out code
    out="$(room "$2" "$3")"; code=$?
    if [ "$code" -ne 0 ] && [[ "$out" == ОШИБКА:*"$4"*"узел не тронут"* ]]; then echo "да   отказ: $1"
    else echo "НЕТ  отказ: $1 — код $code, ответ «$out»"; FAILED=1; fi
}

expect_ok 'места с запасом' 70
expect_ok 'ровно порог — хватает' 25
expect_refuse 'на гигабайт меньше порога' 24 '' 'свободно 24 ГБ, нужно не меньше 25'
expect_refuse 'диск полон' 0 '' 'свободно 0 ГБ, нужно не меньше 25'
expect_ok 'порог из переменной: 10 ГБ хватает при пороге 10' 10 10
expect_refuse 'порог из переменной: 40 ГБ мало при пороге 50' 40 50 'свободно 40 ГБ, нужно не меньше 50'
expect_refuse 'df не ответил' '' '' 'не удалось узнать свободное место'
expect_refuse 'порог не число' 70 'много' 'DEPLOY_MIN_FREE_GB'

room 70 >/dev/null
if [ "$(order)" = 'clean docker info df --output=avail -BG /var/lib/docker' ]; then echo 'да   сначала чистка, потом замер на разделе Docker'
else echo "НЕТ  порядок вызовов: «$(order)»"; FAILED=1; fi

room 70 'много' >/dev/null
if [ -z "$(order)" ]; then echo 'да   при негодном пороге ничего не запускается'
else echo "НЕТ  при негодном пороге вызвано: «$(order)»"; FAILED=1; fi

# Без своего скрипта чистки узла — запасной путь: только безымянные слои
mv "$T/april-image-clean" "$T/april-image-clean.off"
if ! command -v april-image-clean >/dev/null 2>&1; then
    room 70 >/dev/null
    if [ "$(order)" = 'docker image docker info df --output=avail -BG /var/lib/docker' ]; then echo 'да   без april-image-clean — docker image prune'
    else echo "НЕТ  запасная чистка: «$(order)»"; FAILED=1; fi
else
    echo 'пропуск: на этой машине установлен настоящий april-image-clean'
fi
mv "$T/april-image-clean.off" "$T/april-image-clean"

# Сторож: в обоих скриптах выкладки проверка места стоит раньше первого скачивания и первого запуска
for script in deploy-back.sh deploy-front.sh; do
    line_of() { grep -n -m 1 -E "$1" "$HERE/$script" | cut -d: -f1; }
    room_line="$(line_of '^deploy_make_room (бэк|фронт) \|\| exit 1$')"
    pull_line="$(line_of '^ *compose pull ')"
    up_line="$(line_of '^ *compose up ')"
    clean_line="$(grep -n -E '^deploy_clean_images$' "$HERE/$script" | tail -n 1 | cut -d: -f1)"
    if [ -n "$room_line" ] && [ -n "$pull_line" ] && [ -n "$up_line" ] && [ -n "$clean_line" ] &&
        [ "$room_line" -lt "$pull_line" ] && [ "$room_line" -lt "$up_line" ] && [ "$clean_line" -gt "$pull_line" ]; then
        echo "да   $script: чистка и проверка места до скачивания и запуска, чистка в конце"
    else
        echo "НЕТ  $script: проверка места в строке ${room_line:-нет}, скачивание ${pull_line:-нет}, запуск ${up_line:-нет}, чистка в конце ${clean_line:-нет}"
        FAILED=1
    fi
done

[ "$FAILED" -eq 0 ] && echo 'все проверки прошли' || { echo 'ЕСТЬ ОШИБКИ'; exit 1; }
