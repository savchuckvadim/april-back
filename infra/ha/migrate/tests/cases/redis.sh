# shellcheck shell=bash disable=SC2016,SC2154
# Redis старого прода: копия, её проверка, загрузка в Redis узлов и сверка
new_sim
ON_NODE=2
node2="$SIM/node2"; state="$node2/var/lib/april-migrate-node"; copy="$state/redis-copy"
runs=0
# job <задание> [аргументы…]: выполнить на узле с копией и дождаться; ответ в $OUT, код задания в $RC
job() {
    local dir="$state/jobs/$1"
    runs=$((runs + 1)); on_node job-start "$1" "run-$runs" "${@:2}"
    [ "$RC" = 0 ] || return 0
    for _ in $(seq 1 240); do [ ! -e "$dir/rc" ] || break; "$REAL_SLEEP" 0.25; done
    OUT=$(cat "$dir/out"); RC=$(cat "$dir/rc")
}
answer_is() { [ "$RC" = "$1" ] && said "$2" "$3" "$4"; } # <код> <ok|fail> <название> <подробности>
field() { sed -n "s/^$1=//p" "$copy/info" | tail -n 1; }
main_untouched() { [ ! -e "$SIM/redis.log" ] && grep -q 'след проверки' "$SIM/redis-main"; }
nothing_left() { ! compgen -G "$node2/sim/april-migrate-redis-*" >/dev/null && ! compgen -G "$node2/var/tmp/april-migrate-redis-*" >/dev/null; }
# Содержимое Redis узлов — ровно ключи старого прода без очередей и карт порталов
main_is_old() { cmp -s <(sed '1d;$d' "$SIM/old-redis" | grep -vE $'\t(bull:|portal_)' | sort) <(sort "$SIM/redis-main"); }
stopped=$(($(date +%s) - 100))

# ---------- старый сервер ----------
on_node check-redis-source
check_that 'старый сервер отдаёт Redis: ключи всех баз и память' answer_is 0 ok 'Старый сервер отдаёт Redis' 'ключей 213, занято 50 МБ'
check_that 'памяти узла хватает: сколько есть и сколько нужно' said ok 'Памяти узла хватит на загрузку Redis' 'свободно 7812 МБ, нужно 1174'
touch "$SIM/old-export-outdated"; on_node check-redis-source
check_that 'прежний скрипт на старом сервере — «нет» и что делать' answer_is 1 fail 'Старый сервер отдаёт Redis' 'на нём прежний скрипт выгрузки — обновить его (инструкция по переезду, раздел «Redis»)'
rm "$SIM/old-export-outdated"; touch "$SIM/old-redis-stopped"; on_node check-redis-source
check_that 'Redis старого сервера остановлен — «нет» и что запустить' answer_is 1 fail 'Старый сервер отдаёт Redis' 'Redis на нём остановлен — запустить только его, приложения не запускать'
rm "$SIM/old-redis-stopped"; touch "$SIM/old-host-down"; on_node check-redis-source
check_that 'старый сервер не отвечает — «нет»' answer_is 1 fail 'Старый сервер отдаёт Redis' 'не отвечает: сервер и Redis на нём должны быть включены, остановлены только приложения'
rm "$SIM/old-host-down"; echo 4294967296 > "$SIM/redis-memory"; on_node check-redis-source
check_that 'памяти узла мало — видно до переезда' answer_is 1 fail 'Памяти узла хватит на загрузку Redis' 'свободно 7812 МБ, нужно 13312'
rm "$SIM/redis-memory"; sed -i 's/^PROD_SSH=.*/PROD_SSH=local/' "$node2/etc/april-mirror/mirror.env"; on_node check-redis-source
check_that 'копия уже снимается с узла — «нет»' answer_is 1 fail 'Старый сервер отдаёт Redis' 'копия уже снимается с узла, а не со старого прода'
sed -i 's/^PROD_SSH=.*/PROD_SSH=backup@old/' "$node2/etc/april-mirror/mirror.env"

# ---------- забрать ----------
touch "$SIM/old-redis-breaks"; job redis-fetch
check_that 'передача оборвалась — отказ' answer_is 1 fail 'Копия Redis снята' 'передача оборвалась, причина — в журнале шага. Прежняя копия не тронута'
rm "$SIM/old-redis-breaks"; gzip -c "$SIM/old-redis" | head -c 100 > "$SIM/redis-part"; job redis-fetch
check_that 'архив оборван — отказ' answer_is 1 fail 'Копия Redis снята' 'она оборвана на середине — снять заново'
echo 'не снимок' | gzip > "$SIM/redis-part"; job redis-fetch
check_that 'прислан не снимок Redis — отказ' answer_is 1 fail 'Копия Redis снята' 'старый сервер прислал не копию Redis'
check_that 'копии после отказов нет' not test -e "$copy"
on_node check-redis-proven "$stopped"
check_that 'копии нет — так и сказано' answer_is 1 fail 'Копия Redis проверена' 'проверенной копии нет'
rm "$SIM/redis-part"; job redis-fetch
check_that 'копия снята, отпечаток записан' test "$RC:$(field sum)" = "0:$(sha256sum "$copy/old.rdb.gz" | cut -d' ' -f1)"
on_node check-redis-proven "$stopped"
check_that 'снята, но не проверена — ещё «нет»' answer_is 1 fail 'Копия Redis проверена' 'проверенной копии нет'

# ---------- проверить ----------
job redis-prove "$(($(date +%s) + 5000))"
check_that 'копия снята до остановки — отказ' grep -q 'раньше остановки' <<<"$OUT"
job redis-prove "$stopped"
check_that 'копия читается' answer_is 0 ok 'Копия Redis читается' 'ключей 213'
check_that 'очереди не переносятся: сколько ключей и задач' said ok 'Очереди старого прода не переносятся' 'ключей очередей 3, задач в них 5'
check_that 'карты порталов не переносятся: сколько их' said ok 'Кэш карт порталов не переносится' 'ключей 2, приложения возьмут карты заново'
check_that 'посчитанное записано' test "$(field keys):$(field copy):$(field bull):$(field portal):$(field volatile):$(field pending):$(field memory):$(field dbs)" = 213:208:3:2:2:5:52428800:0,1
check_that 'временный Redis — без сети, той же версии, что у узлов' grep -q -- '--name april-migrate-redis-trial --network none .* redis:7 redis-server' "$node2/sim/docker.log"
check_that 'временный Redis убран' nothing_left
echo 4294967296 > "$SIM/redis-memory"; job redis-prove "$stopped"
check_that 'памяти мало — отказ' answer_is 1 fail 'Памяти узла хватит на загрузку Redis' 'свободно 7812 МБ, нужно 13312'
rm "$SIM/redis-memory"
job redis-fetch; check_that 'прежняя копия сохранена рядом' test -s "$copy.previous/old.rdb.gz"
cp "$SIM/old-redis" "$SIM/good"; sed -i '$d' "$SIM/old-redis"; job redis-fetch; job redis-prove "$stopped"
check_that 'снимок недописан — временный Redis его не принял, отказ сразу' answer_is 1 fail 'Копия Redis читается' 'временный Redis её не принял, причина — в журнале шага. Снять копию заново'
printf 'REDIS0012\n0\t0\t1\tbull:calls:wait\n0\t9\t0\tportal_example.bitrix24.ru\nEOF\n' > "$SIM/old-redis"; job redis-fetch; job redis-prove "$stopped"
check_that 'в копии одни очереди и карты порталов — отказ, а не «перенесено ноль»' answer_is 1 fail 'Копия Redis читается' 'переносить из неё нечего: похоже, Redis старого сервера пуст'
check_that 'и после отказов временного Redis не осталось' nothing_left
cp "$SIM/good" "$SIM/old-redis"; job redis-fetch; job redis-prove "$stopped"; on_node check-redis-proven "$stopped"
check_that 'проверенная копия принята' answer_is 0 ok 'Копия Redis проверена' 'ключей к переносу 208'

# ---------- загрузить: отказы до того, как что-то стёрто ----------
job redis-load "$stopped"
check_that 'приложения работают — отказ' answer_is 1 fail 'Приложения узла остановлены' 'ещё работают: app-bot app-event-sales'
sed -i 's/|running$/|exited/' "$node2/sim/back"
date +%s > "$state/activated"; job redis-load "$stopped"
check_that 'узел уже включали в работу — отказ' grep -q 'новые данные клиентов' <<<"$OUT"
rm "$state/activated"; job redis-load "$(($(date +%s) + 5000))"
check_that 'копия снята до остановки — отказ' answer_is 1 fail 'Копия Redis снята после остановки старого прода' 'нет — Redis узлов не тронут'
cp "$copy/old.rdb.gz" "$SIM/good.gz"; echo x >> "$copy/old.rdb.gz"; job redis-load "$stopped"
check_that 'копию изменили после проверки — отказ' answer_is 1 fail 'Копия Redis не изменилась после проверки' 'изменилась — Redis узлов не тронут'
cp "$SIM/good.gz" "$copy/old.rdb.gz"; touch "$SIM/replica-down"; job redis-load "$stopped"
check_that 'не все узлы Redis в строю — отказ' answer_is 1 fail 'Все узлы Redis в строю' 'не все — Redis узлов не тронут'
rm "$SIM/replica-down"
node -e 'const server = require("net").createServer((c) => { c.on("error", () => {}); c.end(); });
server.listen(6390, "127.0.0.1", () => require("fs").writeFileSync(process.argv[1], "ok")); setTimeout(() => process.exit(0), 60000);' "$SIM/port-taken" &
listener=$!
for _ in $(seq 1 100); do [ -s "$SIM/port-taken" ] && break; "$REAL_SLEEP" 0.1; done
job redis-load "$stopped"
check_that 'порт временного Redis занят — отказ' answer_is 1 fail 'Временный Redis с копией запущен' 'порт 6390 на узле занят другой программой — Redis узлов не тронут'
kill "$listener" 2>/dev/null; wait "$listener" 2>/dev/null
on_node check-redis-foreign
check_that 'ключей других программ нет — порядок' answer_is 0 ok 'В Redis узлов нет ключей других программ' ''
cp "$SIM/redis-main" "$SIM/main-before"; printf '0\t0\t0\talfa:cache:1\n1\t60\t0\talfa:session:7\n' >> "$SIM/redis-main"
on_node check-redis-foreign
check_that 'ключи другой программы найдены во всех базах' answer_is 1 fail 'В Redis узлов нет ключей других программ' 'ключей 2 по шаблону alfa:* — очистка стёрла бы их'
job redis-load "$stopped"
check_that 'с ключами другой программы загрузка отказывает' answer_is 1 fail 'В Redis узлов нет ключей других программ' 'ключей 2 по шаблону alfa:* — очистка стёрла бы их'
check_that 'и её ключи на месте, очистки не было' test "$(cat "$SIM/redis.log" 2>/dev/null):$(grep -c 'alfa:' "$SIM/redis-main")" = :2
mv "$SIM/main-before" "$SIM/redis-main"
check_that 'ни один отказ не тронул Redis узлов' main_untouched

# ---------- загрузить ----------
touch "$SIM/pipe-fails"; job redis-load "$stopped"
check_that 'Redis ответил ошибкой — отказ с его словами' answer_is 1 fail 'Ключи переданы в Redis узлов' 'Redis ответил: IOERR error or timeout reading to target instance. В Redis узлов неполные данные: запустить шаг ещё раз — загрузка начнётся заново'
rm "$SIM/pipe-fails"; touch "$SIM/pipe-loses"; job redis-load "$stopped"
check_that 'ключей меньше, чем в копии, — отказ с числами' answer_is 1 fail 'Ключей в Redis узлов столько же, сколько в копии' 'в копии 208, перенесено 207. В Redis узлов неполные данные: запустить шаг ещё раз — загрузка начнётся заново'
rm "$SIM/pipe-loses"; on_node check-redis-loaded "$stopped"
check_that 'незаконченная загрузка — «нет»' answer_is 1 fail 'Redis старого прода загружен' 'нет: после остановки старого прода загрузка не закончена'
check_that 'временный Redis убран и после сбоя' nothing_left
: > "$SIM/redis.log"; touch "$SIM/replica-lag"; job redis-load "$stopped"
check_that 'загружено' answer_is 0 ok 'Redis узлов заменён копией старого прода' 'ключей 208, без очередей и карт порталов'
check_that 'на узлах ровно ключи старого прода: пробелы и кавычки в именах, вторая база, без очередей, карт порталов и следов проверок' main_is_old
check_that 'сначала очистка, потом ожидание двух других узлов — до ответа «оба»' test "$(paste -sd' ' "$SIM/redis.log")" = 'flush wait wait'
check_that 'временный Redis слушает только этот узел' grep -q -- '--name april-migrate-redis-source --network host .* redis-server --bind 127.0.0.1 --port 6390 ' "$node2/sim/docker.log"
check_that 'временный Redis убран' nothing_left

# ---------- сверить ----------
on_node check-redis-loaded "$stopped"
check_that 'загрузка подтверждена' test "$RC:$(grep -c '^val' <<<"$OUT"):$(said ok 'Redis старого прода загружен' "ключей 208, $(. "$HERE/../lib/common.sh"; msk_time "$(field loaded)") МСК" && echo да)" = 0:2:да
on_node check-redis-loaded "$(($(date +%s) + 5000))"
check_that 'загрузка раньше остановки не считается' test "$RC" = 1
sed -i 's/^loaded_keys=.*/loaded_keys=205/' "$copy/info"; on_node check-redis-loaded "$stopped"
check_that 'загружено меньше, чем могло кончиться сроков жизни, — «нет»' answer_is 1 fail 'Redis старого прода загружен' 'ключей 205, а в копии 208'
ON_NODE=1; on_node check-redis-keys 208 2
check_that 'узел сверен' answer_is 0 ok 'Redis узла совпал с копией' 'ключей 208'
grep -v lock:nightly "$SIM/redis-main" > "$SIM/node1/sim/redis-own"; on_node check-redis-keys 208 2
check_that 'у ключа кончился срок жизни — порядок, и это сказано' answer_is 0 ok 'Redis узла совпал с копией' 'ключей 207, у 1 кончился срок жизни'
sed -i '1,5d' "$SIM/node1/sim/redis-own"; on_node check-redis-keys 208 2
check_that 'на узле ключей не хватает — «нет»' answer_is 1 fail 'Redis узла совпал с копией' 'ключей 202, а в копии 208'
on_node check-redis-keys 201 2
check_that 'на узле ключей больше, чем в копии, — «нет»' answer_is 1 fail 'Redis узла совпал с копией' 'ключей 202, а в копии 201'
: > "$SIM/node1/opt/april/cluster/.env"; on_node check-redis-keys 208 2
check_that 'Redis не принял пароль — «нет», а не «ключей ноль»' answer_is 1 fail 'Redis узла совпал с копией' 'Redis узла не отвечает'

# ---------- вид аргументов ----------
refuses() { on_node "$@"; [ "$RC:$OUT" = 2: ]; }
check_that 'лишний аргумент — отказ' refuses check-redis-source 1
check_that 'лишний аргумент у проверки чужих ключей — отказ' refuses check-redis-foreign 1
check_that 'проверка копии без времени остановки — отказ' refuses check-redis-proven
check_that 'не число вместо времени — отказ' refuses check-redis-loaded вчера
check_that 'сверка без второго числа — отказ' refuses check-redis-keys 208
check_that 'пустое число — отказ' refuses check-redis-keys 208 ''
check_that 'загрузка без времени остановки — отказ' refuses job-start redis-load run-1
check_that 'загрузка с лишним адресом — отказ' refuses job-start redis-load run-1 "$stopped" 10.10.0.3
check_that 'копия с лишним аргументом — отказ' refuses job-start redis-fetch run-1 "$stopped"
check_that 'паролей нет ни в ответах, ни в командах, ни в журналах' not grep -rqE "$DB_SECRET|$APP_SECRET" "$SIM/all-output" "$SIM"/node?/sim/docker.log "$SIM/old-docker.log" "$state/jobs" "$copy/info"

# ---------- со стороны переезда ----------
new_sim
for id in ready final-copy load-data; do m run "$id" --dry-run --text; printf '%s\n' "$OUT"; done > "$SIM/dry"
check_that 'пробный запуск: Redis забирают, проверяют и загружают' test "$(grep -oE 'job-start redis-(fetch|prove|load)|check-stopped' "$SIM/dry" | uniq | paste -sd' ' -)" = 'job-start redis-fetch job-start redis-prove check-stopped job-start redis-load'
check_that 'и на узлы при этом не ходят' not test -e "$SIM/ssh.log"
touch "$SIM/old-export-outdated"
m check ready;                          expect 'прежний скрипт на старом сервере виден на шаге «Готовность узлов»' 1 'bad().length === 1 && bad()[0].node === "Второй" && bad()[0].detail.includes("обновить")'
rm "$SIM/old-export-outdated"; cp "$SIM/redis-main" "$SIM/main-before"; printf '0\t0\t0\talfa:cache:1\n' >> "$SIM/redis-main"
m check ready;                          expect 'ключи другой программы видны на шаге «Готовность узлов»' 1 'bad().length === 1 && bad()[0].node === "Второй" && bad()[0].name === "В Redis узлов нет ключей других программ" && bad()[0].detail.includes("alfa:*")'
mv "$SIM/main-before" "$SIM/redis-main"
reach load-data
cp "$SIM/node2/var/lib/april-migrate-node/redis-copy/info" "$SIM/info"
stopped=$(cat "$SIM/state/facts/stopped_epoch")
sed -i "s/^taken=.*/taken=$((stopped - 60))/" "$SIM/node2/var/lib/april-migrate-node/redis-copy/info"
m run load-data --yes;                  expect 'копия Redis старше остановки — шаг не начат' 1 'bad().length === 1 && bad()[0].name.includes("Копия Redis снята") && bad()[0].detail.includes("потерялись бы")'
cp "$SIM/info" "$SIM/node2/var/lib/april-migrate-node/redis-copy/info"
cp "$SIM/redis-main" "$SIM/main-before"; printf '0\t0\t0\talfa:cache:1\n' >> "$SIM/redis-main"
m run load-data --yes;                  expect 'в Redis узлов ключи другой программы — шаг не начат' 1 'bad().length === 1 && bad()[0].name === "В Redis узлов нет ключей других программ"'
mv "$SIM/main-before" "$SIM/redis-main"
{ cat "$SIM/redis-main"; printf '0\t0\t0\tлишний\n'; } > "$SIM/node3/sim/redis-own"
m run load-data --yes;                  expect 'на одном узле содержимое другое — шаг не выполнен, узел назван' 1 'bad().length === 1 && bad()[0].node === "Третий" && bad()[0].name === "Redis узла совпал с копией"'
rm "$SIM/node3/sim/redis-own"
m run load-data --yes;                  expect 'повтор после сбоя' 0 'j.ok && j.items.filter((i) => i.name === "Redis узла совпал с копией" && i.detail === "ключей 208").length === 3'

new_sim; setting 'MIGRATE_REDIS_COPY=no'
touch "$SIM/old-export-outdated"; cp "$SIM/redis-main" "$SIM/main-before"; printf '0\t0\t0\talfa:cache:1\n' >> "$SIM/redis-main"
m check ready;                          expect 'перенос выключен — это видно в списке одной строкой, ни старый Redis, ни ключи других программ не спрашивают' 0 'j.ok && item("Redis старого прода не переносится").detail === "выключено в настройках переезда" && j.items.filter((i) => i.name.includes("не переносится")).length === 1 && !item("отдаёт Redis") && !item("ключей других программ")'
mv "$SIM/main-before" "$SIM/redis-main"
m run load-data --dry-run --text
check_that 'перенос выключен: в пробном запуске его нет' test "$(grep -c 'redis-load' <<<"$OUT"):$(grep -c 'Redis старого прода не переносится' <<<"$OUT")" = 0:1
reach activate
check_that 'перенос выключен: копии нет, Redis узлов не тронут' test "$(test -e "$SIM/node2/var/lib/april-migrate-node/redis-copy" && echo есть):$(cat "$SIM/redis-main" | cut -f4)" = ':след проверки'
check_that 'перенос выключен: итог шага без ключей' not grep -q 'ключей Redis' "$SIM/state/steps/final-copy.state"
setting 'MIGRATE_REDIS_COPY=maybe'
m check ready;                          expect 'непонятное значение настройки — отказ' 2 'j.error.includes("перенос Redis")'
ON_NODE=1
