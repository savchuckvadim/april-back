# shellcheck shell=bash disable=SC2016,SC2154
# Вид ответов, отказы запуска, пробный запуск
new_sim

m plan
expect 'план: 13 шагов, у каждого все поля' 0 'j.steps.length === 13 && j.steps.every((s) => s.title && s.what && s.undo && ["auto","manual"].includes(s.kind) && ["forward","rollback"].includes(s.branch) && typeof s.pointOfNoReturn === "boolean" && Array.isArray(s.confirmations))'
expect 'план: порядок и виды как в договоре' 0 'j.steps.map((s) => s.id + ":" + s.kind[0]).join(" ") === "ready:a old-prod-stop:m final-copy:a load-data:a activate:a smoke:m dns:m after:a back-standby:a back-copy:a back-load:m back-start:m back-dns:m"'
expect 'точка невозврата одна — рабочий режим' 0 'j.steps.filter((s) => s.pointOfNoReturn).map((s) => s.id).join() === "activate"'
expect 'у остановки прода две отметки; у ручных шагов отметки есть' 0 'step("old-prod-stop").confirmations.length === 2 && step("smoke").confirmations.length === 3 && j.steps.every((s) => (s.kind === "manual") === (s.confirmations.length > 0))'
m plan --text
check_that 'план таблицей' grep -q 'ТОЧКА НЕВОЗВРАТА' <<<"$OUT"

m status
expect 'состояние: все впереди, текущий — готовность' 0 'j.armed === true && j.dryRun === false && j.branch === "forward" && j.current === "ready" && j.steps.length === 13 && j.steps.every((s) => s.state === "pending" && s.checkedAt === null && s.by === null && Object.keys(s).length === 7)'
m status --text
check_that 'состояние таблицей' grep -q 'Готовность узлов' <<<"$OUT"

m run final-copy --yes;                 expect 'шаг не по порядку — отказ' 2 'j.error.includes("Готовность узлов")'
m run nope --yes;                       expect 'неизвестный шаг — отказ' 2 'j.error.includes("такого шага нет")'
m run '../ready' --yes;                 expect 'путь вместо шага — отказ' 2 'j.error.includes("такого шага нет")'
m run ready;                            expect 'без --yes — отказ' 2 'j.error.includes("подтверждение")'
m run old-prod-stop --yes;              expect 'ручной шаг не запускается' 2 'j.error.includes("делает человек")'
m confirm ready --yes;                  expect 'автоматический шаг не подтверждается' 2 'j.error.includes("выполняется сам")'
m run back-standby --yes;               expect 'шаг «назад» до возврата — отказ' 2 'j.error.includes("не начат")'
m rollback-start --yes;                 expect 'возврат до остановки прода — отказ' 2 'j.error.includes("ещё не останавливали")'
m bogus;                                expect 'неизвестная команда — отказ' 2 'j.error.length > 5'
m log ready;                            check_that 'пустой журнал — не ошибка' test "$RC" = 0

for id in ready final-copy load-data activate after back-standby back-copy; do
    m run "$id" --dry-run
    expect "пробный запуск: $id" 0 'goodItems() && j.summary.includes("ничего не изменено")'
done
m run load-data --dry-run --text
check_that 'пробный запуск таблицей показывает команды' test "$(grep -cE 'job-start (db|redis)-load' <<<"$OUT")" = 2
m run old-prod-stop --dry-run;          expect 'ручной шаг в пробном запуске — отказ' 2 'j.error.includes("делает человек")'
check_that 'пробный запуск не ходит на узлы' not test -e "$SIM/ssh.log"
check_that 'пробный запуск не оставляет следов' not test -e "$SIM/state/steps"

sed -i 's/^MIGRATE_ARMED=yes/MIGRATE_ARMED=no/' "$SIM/migrate.env"
MIGRATE_ARMED=yes m run ready --yes;    expect 'не разрешён: разрешение из окружения не считается' 2 'j.error.includes("не разрешён")'
m run ready --dry-run;                  expect 'не разрешён: пробный запуск работает' 0 'goodItems()'
m check ready;                          expect 'не разрешён: проверка работает' 0 'goodItems() && j.ok'
m confirm old-prod-stop --yes "${MARKS_STOP[@]}"; expect 'не разрешён: подтверждение не принимается' 2 'j.error.includes("не разрешён")'
m rollback-start --yes;                 expect 'не разрешён: возврат не начинается' 2 'j.error.includes("не разрешён")'
m status;                               expect 'не разрешён: видно в состоянии; проверенный шаг — «можно»' 0 'j.armed === false && step("ready").state === "ready" && step("ready").checkedAt !== null'

new_sim; setting MIGRATE_DRY_RUN=yes
m status;                               expect 'общий пробный режим виден' 0 'j.dryRun === true'
m run ready --yes;                      expect 'общий пробный режим: шаг только показан' 0 'j.summary.includes("ничего не изменено")'
check_that 'общий пробный режим: узлы не тронуты' not test -e "$SIM/ssh.log"

new_sim; setting 'MIGRATE_STAY_NAMES="other.example pages.example"'
m check ready;                          expect 'имя и переезжает, и остаётся — отказ, имя названо' 2 'j.error.includes("pages.example") && j.error.includes("остаются на старом сервере")'
new_sim; setting MIGRATE_COPY_NODE=7
m check ready;                          expect 'ошибка в настройках — отказ с причиной' 2 'j.error.includes("узел с копией")'
m plan;                                 expect 'план работает и с ошибкой в настройках' 0 'j.steps.length === 13'
rm "$SIM/migrate.env"
m status;                               expect 'состояние без настроек: не разрешён' 0 'j.armed === false'
