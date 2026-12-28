# shellcheck shell=bash disable=SC2016,SC2154
# Почта: какой сервер действует и отвечает ли он — с узла и из приложений
new_sim
node1="$SIM/node1"
# on_node <действие…>: ответ первого узла в $OUT, код в $RC
on_node() { RC=0; OUT=$(MIGRATE_NODE_ROOT="$node1" PATH="$STUBS/node:$NODE_EXTRA$PATH" bash "$NODE_STEP" "$@" 2>"$SIM/stderr" </dev/null) || RC=$?; printf '%s\n' "$OUT" >> "$SIM/all-output"; }
said() { grep -qF "$(printf 'item\t%s\t%s\t%s' "$1" "$2" "$3")" <<<"$OUT"; } # <ok|fail> <название> <подробности>
admin_mail() { printf '%s\t%s\n' "$@" > "$SIM/mail-settings"; }                # <ключ> <значение>…

on_node check-mail node
check_that 'настройки сервера: сказано, откуда почта' said ok 'Почта настроена' 'mail.example, порт 465, из настроек сервера, в админке не задана'
check_that 'сервер здоровается — порядок' test "$RC:$(said ok 'Почтовый сервер отвечает с узла' '' && echo да)" = 0:да
check_that 'с узла приложения не спрашивают' not grep -q 'из приложений' <<<"$OUT"
check_that 'спрошен сервер из настроек' grep -q -- '-connect mail.example:465 -servername mail.example' "$node1/sim/openssl.log"

admin_mail MAIL_HOST smtp.admin.example MAIL_PORT 465 MAIL_LOGIN есть MAIL_PASSWORD есть
on_node check-mail node
check_that 'настройка из админки главнее' said ok 'Почта настроена' 'smtp.admin.example, порт 465, задана в админке'
check_that 'спрошен сервер из админки' grep -q -- '-connect smtp.admin.example:465' "$node1/sim/openssl.log"

echo '554 no service here' > "$SIM/mail-greeting"
on_node check-mail node
check_that 'ответ не приветствием — «нет» и что ответил' test "$RC:$(said fail 'Почтовый сервер отвечает с узла' 'ответил не приветствием: 554 no service here' && echo да)" = 1:да
rm "$SIM/mail-greeting"; touch "$node1/sim/mail-closed"
on_node check-mail node
check_that 'порт закрыт — «нет» и причина' test "$RC:$(said fail 'Почтовый сервер отвечает с узла' 'нет ответа: порт закрыт у хостера или сервер недоступен' && echo да)" = 1:да
rm "$node1/sim/mail-closed"

: > "$node1/sim/openssl.log"
admin_mail MAIL_HOST 'mail.example;id' MAIL_PORT 465 MAIL_LOGIN есть MAIL_PASSWORD есть
on_node check-mail node
check_that 'сервер с посторонними знаками — отказ' test "$RC:$(said fail 'Почта настроена' 'сервер или порт записаны неверно — исправить в «Настройки → Почта» в админке' && echo да)" = 1:да
check_that 'и никуда не обращаемся' not test -s "$node1/sim/openssl.log"

sed -i '/^MAIL_/d' "$node1/opt/april/back/.env"
admin_mail MAIL_HOST smtp.admin.example MAIL_PORT 465
on_node check-mail node
check_that 'нет ящика и пароля — названо, чего не хватает' test "$RC:$(said fail 'Почта настроена' 'не задано: ящик пароль — заполнить «Настройки → Почта» в админке' && echo да)" = 1:да
rm "$SIM/mail-settings"
on_node check-mail node
check_that 'почта не задана нигде' said fail 'Почта настроена' 'не задано: сервер порт ящик пароль — заполнить «Настройки → Почта» в админке'

# Порт без шифрования с первого байта: настоящий сервер на этой же машине
node -e 'const fs = require("fs"); const server = require("net").createServer((c) => { c.on("error", () => {}); c.write("220 here ESMTP\r\n"); });
server.listen(0, "127.0.0.1", () => fs.writeFileSync(process.argv[1], String(server.address().port))); setTimeout(() => process.exit(0), 30000);' "$SIM/mail-port" &
mail_server=$!
for _ in $(seq 1 100); do [ -s "$SIM/mail-port" ] && break; "$REAL_SLEEP" 0.1; done
admin_mail MAIL_HOST 127.0.0.1 MAIL_PORT "$(cat "$SIM/mail-port")" MAIL_LOGIN есть MAIL_PASSWORD есть
on_node check-mail node
check_that 'порт с открытым приветствием: сервер отвечает' test "$RC:$(said ok 'Почтовый сервер отвечает с узла' '' && echo да)" = 0:да
kill "$mail_server" 2>/dev/null; wait "$mail_server" 2>/dev/null
on_node check-mail node
check_that 'сервер выключен — «нет»' test "$RC:$(said fail 'Почтовый сервер отвечает с узла' 'нет ответа: порт закрыт у хостера или сервер недоступен' && echo да)" = 1:да

admin_mail MAIL_HOST smtp.admin.example MAIL_PORT 465 MAIL_LOGIN есть MAIL_PASSWORD есть
on_node check-mail apps
check_that 'из приложений: спрошено каждое запущенное' test "$RC:$(said ok 'Почтовый сервер отвечает из приложений' 2 && echo да):$(sort "$node1/sim/mail-probes" | paste -sd' ' -)" = '0:да:app-bot app-event-sales'
touch "$node1/sim/mail-closed-apps"
on_node check-mail apps
check_that 'выход приложений закрыт — названо, из каких нет ответа' test "$RC:$(said ok 'Почтовый сервер отвечает с узла' '' && said fail 'Почтовый сервер отвечает из приложений' 'нет ответа из: bot event-sales' && echo да)" = 1:да
rm "$node1/sim/mail-closed-apps"; sed -i 's/|running$/|exited/' "$node1/sim/back"
on_node check-mail apps
check_that 'приложения стоят — «нет», а не «порядок»' said fail 'Почтовый сервер отвечает из приложений' 'нет ответа из: ни одно приложение не запущено'
on_node check-mail всё
check_that 'посторонний аргумент — отказ' test "$RC:$OUT" = 2:
check_that 'пароль и адрес ящика в ответы не попали' not grep -qE "$APP_SECRET|box@mail.example" "$SIM/all-output"

# Со стороны переезда: строки по всем узлам, закрытый порт виден по имени узла, проверку можно выключить
new_sim
m check ready;                          expect 'готовность: почта проверена на каждом узле' 0 'j.ok && j.items.filter((i) => i.name === "Почта настроена").length === 3 && j.items.every((i) => !i.name.includes("из приложений"))'
touch "$SIM/node2/sim/mail-closed"
m check ready;                          expect 'порт закрыт на одном узле — готовности нет, узел назван' 1 'bad().length === 1 && bad()[0].node === "Второй" && bad()[0].name === "Почтовый сервер отвечает с узла"'
m plan;                                 expect 'проверка включена: у проверки до клиентов есть отметка о письме' 0 'step("smoke").confirmations.includes("Тестовое письмо из админки пришло с каждого узла")'
setting 'MIGRATE_MAIL_CHECK=no'
m check ready;                          expect 'проверка выключена в настройках — это видно в списке' 0 'j.ok && item("Почта не проверяется").detail === "выключено в настройках переезда" && !item("Почтовый сервер")'
m plan;                                 expect 'проверка выключена: отметки о письме нет' 0 'step("smoke").confirmations.length === 2'
setting 'MIGRATE_MAIL_CHECK=maybe'
m check ready;                          expect 'непонятное значение настройки — отказ' 2 'j.error.includes("проверка почты")'
