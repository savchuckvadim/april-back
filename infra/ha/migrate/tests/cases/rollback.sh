# shellcheck shell=bash disable=SC2016,SC2154
# Возврат на старый прод
# ---------- узлы не включали ----------
new_sim; reach final-copy
m rollback-start --yes;                 expect 'узлы не включали: шаги с данными не нужны, DNS не трогали' 0 'j.ok && j.branch === "rollback" && j.skipped.join() === "back-standby,back-copy,back-load,back-dns"'
m status;                               expect 'следующий шаг — запустить старый прод' 0 'j.branch === "rollback" && j.current === "back-start" && step("back-copy").state === "skipped" && step("back-copy").summary.includes("новых данных")'
m run final-copy --yes;                 expect 'шаги вперёд закрыты' 2 'j.error.includes("идёт возврат")'
m rollback-start --yes;                 expect 'второй раз не начинается' 2 'j.error.includes("уже начат")'
START='Старый прод запущен: страницы открываются, последние данные на месте'
m confirm back-start --yes --checked "$START"; expect 'старый прод ещё молчит — подтвердить нельзя' 1 'bad()[0].name === "Старый прод отвечает"'
echo 200 > "$SIM/old-code"
m confirm back-start --yes --checked "$START"; expect 'старый прод запущен' 0 'j.ok'
m status;                               expect 'возврат закончен' 0 'j.current === null'

# ---------- узлы работали, DNS переключён ----------
new_sim; reach after
printf 'deals\t130\nusers\t8\n' > "$SIM/db/online"
echo 'после переезда' > "$SIM/node2/opt/april/back/storage/after.txt"
sed -i 's/^PROD_SSH=.*/PROD_SSH=local/' "$SIM/node2/etc/april-mirror/mirror.env"; echo 'PROD_SSH=backup@old' > "$SIM/node2/var/lib/april-migrate-node/copy-source-before"
m rollback-start --yes;                 expect 'узлы работали: нужны все шаги' 0 'j.skipped.length === 0'
m run back-copy --yes;                  expect 'копия до остановки узлов — отказ' 2 'j.error.includes("Узлы в ожидание")'
m run back-standby --yes;               expect 'узлы остановлены' 0 'j.ok && j.items.filter((i) => i.name === "Приложения узла остановлены").length === 3'
check_that 'режим ожидания и закрытый выход на всех узлах' test "$(cat "$SIM"/node?/opt/april/back/node.env "$SIM"/node?/sim/egress | grep -cE '^(APP_ROLE=standby|closed)$')" = 6
check_that 'источник ночной копии возвращён' grep -q '^PROD_SSH=backup@old$' "$SIM/node2/etc/april-mirror/mirror.env"
m run back-copy --yes;                  expect 'данные узлов сохранены, сказано где' 0 'j.ok && j.summary.includes("Второй") && j.summary.includes("/var/lib/april-migrate-node/rollback/")'
dir=$(find "$SIM/node2/var/lib/april-migrate-node/rollback" -mindepth 1 -maxdepth 1 | sort | tail -n 1)
check_that 'в копии база узлов и новый файл' test "$(gunzip -c "$dir/online.sql.gz" | grep -c 'sim deals 130')$(grep -c after.txt "$dir/new-files.txt")" = 11
m run back-copy --yes --again;          expect 'копию с узлов можно снять ещё раз' 0 'j.ok'
LOAD=(--checked 'Старая база сохранена, затем заменена копией с узлов' --checked 'Число таблиц и строк совпало с копией' --checked 'Новые файлы скопированы на старый сервер')
m confirm back-load --yes "${LOAD[@]}"; expect 'данные загружены в старую базу' 0 'j.ok'
echo 200 > "$SIM/old-code"
m confirm back-start --yes --checked "$START"; expect 'старый прод запущен' 0 'j.ok'
BACK_DNS='Имена сайтов направлены на старый сервер'
m confirm back-dns --yes --checked "$BACK_DNS"; expect 'DNS ещё на узлах — подтвердить нельзя' 1 'bad()[0].detail.includes("198.51.100.1")'
echo 203.0.113.9 > "$SIM/dns"
m confirm back-dns --yes --checked "$BACK_DNS"; expect 'DNS вернулся' 0 'j.ok'

# ---------- узел погиб ----------
new_sim; reach smoke
printf '198.51.100.1\n' > "$SIM/dns"
m rollback-start --yes;                 expect 'шаг DNS не отмечен, но имена уже на узлах — вернуть всё равно нужно' 0 'j.skipped.length === 0'
: > "$SIM/down.node2"
m run back-standby --yes;               expect 'узел не отвечает — нельзя: он может работать' 1 'bad()[0].node === "Второй"'
setting MIGRATE_NODES_OFF=2
m run back-standby --yes;               expect 'узел отмечен выключенным — идём без него' 0 'j.ok && item("Узел выключен").node === "Второй"'
m run back-copy --yes;                  expect 'копия снимается с другого узла' 0 'j.ok && j.summary.includes("Первый")'
