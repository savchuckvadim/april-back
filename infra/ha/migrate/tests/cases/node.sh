# shellcheck shell=bash disable=SC2016
# node-step.sh как принудительная команда ключа ssh: принимает только своё
new_sim
. "$HERE/../lib/common.sh"
version=$(scripts_version "$HERE/..")
# n <команда, пришедшая по ssh>: ответ в $OUT, код в $RC
n() { RC=0; OUT=$(SSH_ORIGINAL_COMMAND="$1" MIGRATE_NODE_ROOT="$SIM/node1" PATH="$STUBS/node:$NODE_EXTRA$PATH" bash "$NODE_STEP" 2>"$SIM/stderr" </dev/null) || RC=$?; }
refused() { # <название> <команда>
    n "$2"
    if [ "$RC" = 2 ] && [ -z "$OUT" ]; then pass "отказ: $1"; else fail "отказ: $1" "код $RC, ответ: $OUT"; fi
}
refused 'посторонняя команда' 'rm -rf /opt'
refused 'оболочка' '/bin/sh -c id'
refused 'вторая команда через точку с запятой' 'apps-stop; id'
refused 'подстановка' 'role $(id)'
refused 'перевод строки' $'check-link\nid'
refused 'перенаправление' 'check-link > /etc/x'
refused 'лишний аргумент' 'apps-stop всё'
refused 'лишний аргумент из разрешённых знаков' 'apps-stop now'
refused 'незнакомый режим' 'role rehearsal'
refused 'задание не из списка' 'job-start reboot 1'
refused 'загрузка базы без адреса главного' 'job-start db-load 1 1798000000'
refused 'загрузка базы на посторонний адрес' 'job-start db-load 1 1798000000 10.9.9.9'
refused 'загрузка Redis без времени остановки' 'job-start redis-load 1'
refused 'загрузка Redis на посторонний адрес' 'job-start redis-load 1 1798000000 10.9.9.9'
refused 'сверка Redis: не число' 'check-redis-keys 208 all'
refused 'источник карты порталов: чужой адрес вместо «откуда»' 'check-portal http://10.9.9.9/'
refused 'источник карты порталов: лишний аргумент' 'check-portal node apps'
refused 'внутренняя команда задания' '__job db-load 1798000000 10.10.0.2'
refused 'внутренняя команда после --for' '--for 1 __job db-load 1798000000 10.10.0.2'
refused 'номер запуска с путём' 'job-start apps-start ../../x'
refused 'пустое действие' '--for 1'
check_that 'после всех отказов узел не тронут' not grep -qsE '^(stop|compose)' "$SIM/node1/sim/docker.log"

n '--for 2 apps-stop'
check_that 'чужой номер узла — отказ до действия' test "$RC:$(grep -c 'номер узла не совпал' <<<"$OUT")" = 1:1
n '--for 1 --version 000000000000 apps-stop'
check_that 'другая версия скриптов — отказ до действия' test "$RC:$(grep -c 'другая версия' <<<"$OUT")" = 1:1
check_that 'приложения и после этого работают' test "$(grep -c '|running$' "$SIM/node1/sim/back")" = 2
n "/opt/april/back/infra/ha/migrate/node-step.sh --for 1 --version $version check-link"
check_that 'своя команда с полным путём принимается' test "$RC" = 0
n 'job db-load'
check_that 'о задании, которого не было, — «нет»' grep -q $'^val\tjob_state\tnone$' <<<"$OUT"
n 'check-back-copy'
check_that 'копии для возврата нет — так и сказано, а не обрыв проверки' test "$RC:$(grep -c 'сначала предыдущий шаг' <<<"$OUT")" = 1:1

# База узла не заменяется, что бы ни прислали: проверки стоят в самом задании
job_out="$SIM/node1/var/lib/april-migrate-node/jobs/db-load"
load() { n 'job-start db-load r1 1798000000 10.10.0.2'; for _ in $(seq 1 60); do [ -e "$job_out/rc" ] && break; "$REAL_SLEEP" 0.5; done; }
load
check_that 'загрузка при работающих приложениях — отказ на самом узле' grep -q 'ещё работают' "$job_out/out"
sed -i 's/|running$/|exited/' "$SIM/node1/sim/back"; date +%s > "$SIM/node1/var/lib/april-migrate-node/activated"; rm -r "$job_out"
load
check_that 'загрузка на узел, который уже работал, — отказ на самом узле' grep -q 'новые данные клиентов' "$job_out/out"
check_that 'база цела' not test -e "$SIM/db.log"
