# shellcheck shell=bash disable=SC2016,SC2154
# Весь путь вперёд и то, что при этом оказалось на узлах
new_sim
back() { printf '%s/node%s/opt/april/back' "$SIM" "$1"; }

m run ready --yes
expect 'готовность: выполнен, строки по всем узлам' 0 'j.ok && goodItems() && ["Первый","Второй","Третий"].every((n) => j.items.some((i) => i.node === n)) && j.summary.includes("1f3d07da") && j.items.filter((i) => i.name === "Почтовый сервер отвечает с узла").length === 3 && j.items.filter((i) => i.name === "Источник карты порталов отвечает с узла").length === 3 && item("Старый сервер отдаёт Redis").node === "Второй"'
expect 'остающихся имён в настройках нет — строки о них нет' 0 '!item("Имена, оставшиеся") && item("нет ключей других программ").node === "Второй"'
m run ready --yes;                      expect 'повтор выполненного — отказ' 2 'j.error.includes("уже выполнен")'
setting 'MIGRATE_STAY_NAMES="other.example"'
m run ready --yes --again;              expect 'повтор с указанием — можно; имя, которое остаётся, на старом сервере' 0 'j.ok && item("Имена, оставшиеся на старом сервере").detail === "имён: 1"'

m confirm old-prod-stop --yes "${MARKS_STOP[@]}"
expect 'старый прод ещё отвечает — подтвердить нельзя' 1 'j.ok === false && bad()[0].detail.includes("ещё отвечает: api.example pages.example")'
m status;                               expect 'неудачная проверка: «нельзя» и причина' 0 'step("old-prod-stop").state === "blocked" && step("old-prod-stop").summary.includes("отвечает")'
echo 502 > "$SIM/old-code"
m confirm old-prod-stop --yes;          expect 'без отметок — отказ' 2 'j.error.includes("не отмечено")'
m confirm old-prod-stop --yes "${MARKS_STOP[@]:0:2}"; expect 'одна отметка из двух — отказ' 2 'j.error.includes("Выкладка")'
m confirm old-prod-stop --yes "${MARKS_STOP[@]}" --checked 'что-то ещё'; expect 'чужая отметка — отказ' 2 'j.error.includes("такой отметки")'
m confirm old-prod-stop --yes "${MARKS_STOP[@]}"; expect 'остановка подтверждена' 0 'j.ok && goodItems()'

touch "$SIM/flaky.node2"
m run final-copy --yes;                 expect 'копия снята и проверена, обрыв связи пережит' 0 'j.ok && j.summary.includes("таблиц 3, строк 127, ключей Redis 208")'
m run load-data --yes
expect 'загрузка: строки сверены на трёх узлах' 0 'j.ok && j.items.filter((i) => i.name.includes("Таблицы и строки совпали") && i.detail === "таблиц 3, строк 127").length === 3 && item("Приложения узла остановлены").ok'
expect 'загрузка: ключи Redis сверены на трёх узлах' 0 'j.items.filter((i) => i.name === "Redis узла совпал с копией" && i.detail === "ключей 208").length === 3 && item("Redis старого прода загружен").ok'
check_that 'Redis узлов очищен один раз, в нём ключи старого прода без очередей и карт порталов' test "$(grep -c flush "$SIM/redis.log"):$(grep -c . "$SIM/redis-main"):$(grep -cE 'bull:|portal_|след проверки' "$SIM/redis-main")" = 1:208:0
check_that 'база заменена один раз, после пробной' test "$(paste -sd' ' "$SIM/db.log")" = 'load trial drop load online'
for n in 1 2 3; do
    check_that "узел $n: файлы, ключи и настройки из копии" test "$(cat "$(back "$n")/storage/new.txt")$(cat "$(back "$n")/keys/key.json")$(tail -n 1 "$(back "$n")/.env")$(cat "$(back "$n")/../front/.env")" = 'новый файл{"key":"new"}NEW_SETTING=1A=2'
    check_that "узел $n: прежний ключ сохранён" grep -q old "$(back "$n")/storage-trash/before-migrate-keys/key.json"
    check_that "узел $n: прежние настройки сохранены" test -n "$(find "$SIM/node$n/var/lib/april-migrate-node/settings-before" -name .env)"
    check_that "узел $n: свои настройки узла не тронуты" grep -q '^APP_ROLE=standby$' "$(back "$n")/node.env"
done
[ "$(uname -o)" = Msys ] || check_that 'права на настройки закрыты' test "$(stat -c %a "$(back 1)/.env")" = 600
for n in 1 2 3; do
    [ "$(uname -o)" = Msys ] || check_that "узел $n: ключ читает только владелец" test "$(stat -c %a "$(back "$n")/keys/key.json")" = 600
done
[ ! -e "$SIM/rsync-keys.log" ] || check_that 'ключи раскладываются с закрытыми правами на каждом узле' \
    test "$(grep -c -- '--chmod=go-rwx' "$SIM/rsync-keys.log"):$(grep -c '' "$SIM/rsync-keys.log")" = 3:3

m run activate --yes
expect 'рабочий режим: роль, выход, расписание, строгие очереди' 0 'j.ok && item("Режим узла").ok && item("Выход приложений").ok && item("Расписание").ok && item("Строгие очереди").detail.includes("узел 2 — 9")'
check_that 'на всех узлах рабочая роль' test "$(cat "$SIM"/node?/opt/april/back/node.env | grep -c '^APP_ROLE=active$')" = 3
check_that 'приложения запущены теми же версиями, без скачивания' grep -q -- '--pull never bot' "$SIM/node1/sim/docker.log"
m run load-data --yes --again;          expect 'после включения узлов базу не заменить' 2 'j.error.includes("новые данные клиентов")'
m confirm old-prod-stop --yes --again "${MARKS_STOP[@]}"; expect 'после включения узлов остановку не переподтвердить' 2 'j.error.includes("новые данные")'

m confirm smoke --yes "${MARKS_SMOKE[@]}"; expect 'проверка до клиентов: сайты каждого узла' 0 'j.items.filter((i) => i.name === "Живые обновления подключаются").length === 3 && item("Файлы отдаются").ok && j.items.filter((i) => i.name === "Почтовый сервер отвечает из приложений" && i.detail === "2").length === 3 && j.items.filter((i) => i.name === "Источник карты порталов отвечает из приложений" && i.detail === "2").length === 3'
m check dns;                            expect 'DNS ещё старый — видно куда показывает' 1 'bad()[0].detail.includes("203.0.113.9")'
cp "$SIM/dns" "$SIM/dns.other.example" # своя запись у имени, которое остаётся
printf '198.51.100.1\n203.0.113.9\n' > "$SIM/dns"
m check dns;                            expect 'один из адресов старый — тоже нельзя' 1 'bad().length === 1'
printf '198.51.100.1\n198.51.100.2\n198.51.100.3\n' > "$SIM/dns"
mv "$SIM/dns.other.example" "$SIM/own-record"
m check dns;                            expect 'остающееся имя уехало вместе с общей записью — нельзя, сказано что делать' 1 'bad().length === 1 && bad()[0].name.includes("оставшиеся на старом сервере") && bad()[0].detail.includes("other.example — 198.51.100.1") && bad()[0].detail.includes("завести запись с адресом старого сервера")'
mv "$SIM/own-record" "$SIM/dns.other.example"
m confirm dns --yes --checked 'Имена сайтов направлены на узлы'; expect 'DNS переключён' 0 'j.ok'
if m run after --yes; [ "$RC" = 1 ] && grep -q 'утренние' <<<"$OUT"; then
    pass 'после переезда: утром не начинается (сейчас утро)'
else
    expect 'после переезда: копия с узла снята, в облаке, восстановлена' 0 'j.ok && item("Копия с узла в архиве").ok'
    check_that 'источник копии — сам узел' grep -q '^PROD_SSH=local$' "$SIM/node2/etc/april-mirror/mirror.env"
    m status;                           expect 'всё пройдено: следующего шага нет' 0 'j.current === null && j.steps.slice(0, 8).every((s) => s.state === "done" && s.startedAt && s.finishedAt && s.by)'
fi

m log load-data --tail 5;               check_that 'журнал шага: последние строки' test "$(wc -l <<<"$OUT")" = 5
check_that 'общий журнал ведётся' grep -q 'load-data  выполнен' "$SIM/state/journal.log"
secrets() { grep -rlE "$DB_SECRET|$APP_SECRET|$OLD_DB_SECRET" "$SIM/state" "$SIM/all-output" "$SIM/ssh.log" "$SIM"/node?/sim/docker.log "$SIM"/node?/var/lib/april-migrate-node/jobs 2>/dev/null; }
check_that 'паролей и ключей нет ни в ответах, ни в журналах, ни в командах' not secrets
check_that 'адрес старой базы никуда не попал' not grep -rq '10.9.9.9' "$SIM/state" "$SIM/all-output" "$SIM/ssh.log"
