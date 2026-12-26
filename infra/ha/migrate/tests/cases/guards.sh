# shellcheck shell=bash disable=SC2016,SC2154
# Отказы: два прода сразу, старая копия, чужие данные, обрывы. Узлы должны остаться нетронутыми
untouched() { not grep -q drop "$SIM/db.log" 2>/dev/null; }
all_standby() { [ "$(cat "$SIM"/node?/opt/april/back/node.env | grep -c '^APP_ROLE=standby$')" = 3 ]; }

# ---------- готовность ----------
new_sim
echo 502 > "$SIM/old-code"
m check ready;                          expect 'старый прод не виден до остановки — адрес неверен, дальше нельзя' 1 'bad()[0].name.includes("Старый прод отвечает")'
echo 200 > "$SIM/old-code"
echo active > "$SIM/node3/sim/role.bot"
m check ready;                          expect 'приложение в рабочем режиме до переезда' 1 'bad().some((i) => i.node === "Третий" && i.name.includes("Режим узла"))'
echo standby > "$SIM/node3/sim/role.bot"; echo open > "$SIM/node1/sim/egress"
m check ready;                          expect 'выход в интернет открыт до переезда' 1 'bad().length === 1 && bad()[0].node === "Первый"'
echo closed > "$SIM/node1/sim/egress"; : > "$SIM/node2/sim/no-strict"
m check ready;                          expect 'в версии приложений нет правила строгих очередей' 1 'bad()[0].name.includes("Строгие очереди") && bad()[0].detail.includes("дубли")'
rm "$SIM/node2/sim/no-strict"; echo 4 > "$SIM/leftover-jobs"; echo 10 > "$SIM/node1/sim/free"
m check ready;                          expect 'старые задачи в очередях и мало места' 1 'bad().some((i) => i.detail.includes("осталось задач: 4")) && bad().some((i) => i.name === "Место на диске")'
echo 0 > "$SIM/leftover-jobs"; echo 80 > "$SIM/node1/sim/free"
sed -i 's/event-sales:1f3d07da9/event-sales:other/' "$SIM/node1/sim/back"
m check ready;                          expect 'на узлах разные версии' 1 'bad().length === 1 && bad()[0].name.includes("одни и те же версии")'
sed -i 's/event-sales:other/event-sales:1f3d07da9/' "$SIM/node1/sim/back"; : > "$SIM/down.node3"
m check ready;                          expect 'узел недоступен — это неудача, а не пропуск' 1 'bad().some((i) => i.node === "Третий" && i.name === "Узел на связи")'
rm "$SIM/down.node3"

# ---------- старый прод ----------
reach final-copy
echo 200 > "$SIM/old-code"
m run final-copy --yes;                 expect 'старый прод снова отвечает — копию не снимаем' 1 'j.ok === false && bad()[0].name === "Старый прод не отвечает"'
m status;                               expect 'неудачная проверка не портит состояние шага' 0 'step("final-copy").state === "blocked" && step("final-copy").startedAt === null'
m check activate;                       expect 'проверка не в свою очередь: видно, какого шага не хватает' 1 'bad().some((i) => i.detail.includes("Свежая копия"))'
m status;                               expect 'и в состоянии она следа не оставляет' 0 'step("activate").checkedAt === null'
echo 502 > "$SIM/old-code"
sed -i 's/^MIGRATE_OLD_ADDRESSES=.*/MIGRATE_OLD_ADDRESSES="203.0.113.10"/' "$SIM/migrate.env"
m check final-copy;                     expect 'адрес старого прода в настройках подменили — молчание не считается' 1 'bad()[0].detail.includes("не видели")'
sed -i 's/^MIGRATE_OLD_ADDRESSES=.*/MIGRATE_OLD_ADDRESSES="203.0.113.9"/' "$SIM/migrate.env"
: > "$SIM/old-host-down"
m check final-copy;                     expect 'старый сервер выключен целиком — копию забрать неоткуда' 1 'bad()[0].name.includes("отдаёт копию")'
rm "$SIM/old-host-down"
reach load-data
echo 200 > "$SIM/old-code"
m run load-data --yes;                  expect 'загрузка при живом старом проде — отказ' 1 'bad()[0].name === "Старый прод не отвечает"'
check_that 'приложения узлов при отказе не остановлены' not grep -q '^stop' "$SIM/node1/sim/docker.log"
echo 502 > "$SIM/old-code"

# ---------- загрузка ----------
echo active > "$SIM/node1/sim/role.bot"
m run load-data --yes;                  expect 'загрузка при рабочем узле — отказ' 1 'bad().some((i) => i.name.includes("не работает как прод"))'
echo standby > "$SIM/node1/sim/role.bot"
mkdir -p "$SIM/node3/var/lib/april-migrate-node"; echo 1700000000 > "$SIM/node3/var/lib/april-migrate-node/activated"
m run load-data --yes;                  expect 'узел уже включали (отметка на самом узле) — отказ' 1 'bad().some((i) => i.node === "Третий" && i.name.includes("ещё не включали"))'
rm "$SIM/node3/var/lib/april-migrate-node/activated"
stopped=$(cat "$SIM/state/facts/stopped_epoch"); echo $((stopped + 5000)) > "$SIM/state/facts/stopped_epoch"
m run load-data --yes;                  expect 'копия старше остановки прода — отказ' 1 'bad().some((i) => i.detail.includes("потерялись бы"))'
echo "$stopped" > "$SIM/state/facts/stopped_epoch"
info="$SIM/node2/var/lib/april-migrate-node/final-copy/info"; cp "$info" "$SIM/info"
sed -i "s/^db_time=.*/db_time=$((stopped + 1))/" "$info"; echo $((stopped - 50000)) > "$SIM/state/facts/stopped_epoch"
sed -i "s/^db_time=.*/db_time=$((stopped - 49000))/" "$info"
m run load-data --yes;                  expect 'копии больше предела — отказ' 1 'bad().some((i) => i.name === "Копия не устарела")'
cp "$SIM/info" "$info"; echo "$stopped" > "$SIM/state/facts/stopped_epoch"
check_that 'ни один отказ не тронул базу' untouched

echo x >> "$SIM/node2/var/lib/april-migrate-node/final-copy/online.sql.gz"
m run load-data --yes;                  expect 'копию изменили после проверки — отказ до замены базы' 1 'bad()[0].name.includes("не изменилась")'
check_that 'база цела и здесь' untouched
check_that 'после неудачного действия следующие не выполнялись' not grep -q settings-export "$SIM/ssh.log"
m run final-copy --yes --again;         expect 'копию можно снять заново' 0 'j.ok'
m status;                               expect 'после новой копии загрузка снова впереди' 0 'j.current === "load-data" && step("load-data").state === "pending"'

: > "$SIM/load-fails"
m run final-copy --yes --again;         expect 'копия не загружается даже во временную базу — отказ' 1 'bad()[0].name.includes("загружается")'
rm "$SIM/load-fails"
m run final-copy --yes;                 expect 'повтор после сбоя' 0 'j.ok'
: > "$SIM/node3/sim/extra-row"
m run load-data --yes;                  expect 'на одном узле лишняя таблица — шаг не выполнен' 1 'bad().length === 1 && bad()[0].node === "Третий" && bad()[0].detail.includes("extra")'
m run activate --yes;                   expect 'после неудачной загрузки включить нельзя' 2 'j.error.includes("Загрузить базу")'
rm "$SIM/node3/sim/extra-row"
m run load-data --yes;                  expect 'повтор загрузки после сбоя' 0 'j.ok'

# ---------- включение ----------
echo 200 > "$SIM/old-code"
m run activate --yes;                   expect 'включение при живом старом проде — отказ' 1 'bad()[0].name === "Старый прод не отвечает"'
check_that 'узлы остались в ожидании' all_standby
check_that 'отметки о включении нет' not test -e "$SIM/node1/var/lib/april-migrate-node/activated"
echo 502 > "$SIM/old-code"
: > "$SIM/node3/sim/broken.bot"
m run activate --yes;                   expect 'одно приложение не поднялось — видно какое и где' 1 'bad().some((i) => i.node === "Третий" && i.detail.includes("bot"))'
check_that 'остальные приложения узла запущены' grep -q 'app-event-sales.*running' "$SIM/node3/sim/back"
m status;                               expect 'шаг не выполнен, причина видна' 0 'step("activate").state === "failed" && step("activate").summary.includes("bot") && j.current === "activate"'
rm "$SIM/node3/sim/broken.bot"
m run activate --yes;                   expect 'повтор включения после сбоя' 0 'j.ok'

# ---------- один шаг за раз, обрыв ----------
new_sim
mkdir -p "$SIM/state/steps"
printf 'state=running\nstartedAt=2026-12-30T10:00:00Z\nsummary=проверяю\nby=x\n' > "$SIM/state/steps/ready.state"
m status;                               expect 'процесс погиб: шаг показан невыполненным' 0 'step("ready").state === "failed" && step("ready").summary.includes("прервался")'
if command -v flock >/dev/null; then
    (exec 9>>"$SIM/state/lock"; flock 9; "$REAL_SLEEP" 20) & holder=$!
else
    mkdir "$SIM/state/lock.d"; "$REAL_SLEEP" 20 & holder=$!; echo "$holder" > "$SIM/state/lock.d/pid"
fi
"$REAL_SLEEP" 0.5
m status;                               expect 'процесс жив: шаг идёт' 0 'step("ready").state === "running"'
m run ready --yes;                      expect 'второй шаг не запускается' 2 'j.error.includes("сейчас идёт")'
kill "$holder" 2>/dev/null; pkill -P "$holder" 2>/dev/null; wait "$holder" 2>/dev/null
m run ready --yes;                      expect 'после обрыва шаг можно запустить снова' 0 'j.ok'
