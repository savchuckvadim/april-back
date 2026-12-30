# shellcheck shell=bash disable=SC2016,SC2154
# Безопасность сервера: node/security.sh на заглушках и её строки в готовности узлов
SCRIPT="$HERE/../../node/security.sh"
s() { RC=0; OUT=$(SECURITY_ROOT="$SIM/node1" MIGRATE_NODE_ROOT="$SIM/node1" PATH="${S_PATH:-$STUBS/node:$PATH}" bash "$SCRIPT" "$@" 2>"$SIM/stderr") || RC=$?; }
all_yes() { # <название>: все пункты «да»
    s check
    if [ "$RC" = 0 ] && ! grep -qv '^да   ' <<<"$OUT"; then pass "$1"; else fail "$1" "код $RC: $OUT"; fi
}
one_no() { # <название> <пункт> <подробности>: «нет» ровно в одном пункте
    s check
    if [ "$RC" = 1 ] && [ "$(grep -v '^да   ' <<<"$OUT")" = "НЕТ  $2 — $3" ]; then pass "$1"; else fail "$1" "код $RC: $OUT"; fi
}

# ---------- проверка ----------
new_sim
R1="$SIM/node1"; S1="$R1/sim"
all_yes 'на настроенном сервере все пункты «да»'
check_that 'пунктов двенадцать' test "$(grep -c . <<<"$OUT")" = 12

item='Вход по SSH только по ключу'
printf 'permitrootlogin yes\npasswordauthentication yes\nkbdinteractiveauthentication no\n' > "$S1/sshd"
one_no 'вход: пароль для root разрешён' "$item" 'разрешён вход по паролю, root может войти без ключа'
: > "$S1/sshd";                         one_no 'вход: настройки не прочитаны — это «нет»' "$item" 'настройки SSH не читаются'
rm "$S1/sshd"

item='Снаружи открыты только нужные порты'
printf '%s\n' 0.0.0.0:9100 '[::]:9100' '*:8443' 10.10.0.1:9104 > "$S1/ss"
one_no 'порты: лишние названы по одному разу' "$item" 'лишние: 8443, 9100'
echo 'extra_ports=8443,9100' > "$R1/etc/april/security.conf"
all_yes 'порты: открытые намеренно — не лишние'
rm "$S1/ss" "$R1/etc/april/security.conf"

printf 'app-bot|127.0.0.1:8335->3000/tcp\ndb|0.0.0.0:3306->3306/tcp, [::]:3306->3306/tcp\n' > "$S1/docker-ports"
one_no 'контейнеры: порт на всех адресах' 'Контейнеры не публикуют порты на всех адресах' 'публикуют: db'
echo 'app-bot|10.10.0.1:8335->3000/tcp' > "$S1/docker-ports"

item='К контейнерам нельзя подключиться с внешнего интерфейса'
echo ens3 > "$S1/ext-if";               one_no 'замок: правило стоит на другом интерфейсе' "$item" 'нет запрета april-ingress для интерфейса ens3'
rm "$S1/ext-if"; : > "$S1/ingress-off"; one_no 'замок: служба выключена' "$item" 'служба april-ingress выключена: после перезагрузки запрет не вернётся'
rm "$S1/ingress-off"
echo '-A DOCKER-USER -o eth0 -m conntrack --ctstate NEW -m comment --comment april-egress -j REJECT --reject-with icmp-port-unreachable' > "$S1/docker-user"
one_no 'замок: правило про выход — не то' "$item" 'нет запрета april-ingress для интерфейса eth0'

: > "$S1/no-jail"
s check
check_that 'fail2ban работает, но вход не охраняет — «нет»' grep -qxF 'НЕТ  Перебор паролей блокируется (fail2ban) — работает, но вход по SSH не охраняет' <<<"$OUT"
rm "$S1/no-jail"
if ! command -v nft >/dev/null 2>&1; then # на машине с настоящей nft «нечем блокировать» не воспроизвести
    echo nftables > "$S1/f2b-action"; s check
    check_that 'fail2ban: блокировать нечем — «нет»' grep -qxF 'НЕТ  Перебор паролей блокируется (fail2ban) — блокировать нечем: действие nftables, а программы nft нет' <<<"$OUT"
    : > "$S1/f2b-action"; s check
    check_that 'fail2ban: у охраны нет действия — «нет»' grep -qxF 'НЕТ  Перебор паролей блокируется (fail2ban) — блокировать нечем: у охраны входа нет ни одного действия' <<<"$OUT"
    rm "$S1/f2b-action"
fi

new_sim; R1="$SIM/node1"; S1="$R1/sim"
printf 'deploy:x:1001:1001::/home/deploy:/bin/bash\ntoor:x:0:0::/root:/bin/sh\nagent:x:1002:1002::/:/usr/sbin/nologin\nwww:x:33:33::/:/bin/sh\n' >> "$R1/etc/passwd"
one_no 'пользователи: названы те, кто может войти' 'Вход есть только у root' 'ещё могут войти: deploy, toor'
sed -i '/deploy\|toor/d' "$R1/etc/passwd"

item='Секреты читает только владелец'
echo /opt/april/back/.env > "$S1/open-files"
one_no 'секреты: открытый файл назван' "$item" 'открыто посторонним файлов: 1 — /opt/april/back/.env'
printf '%s\n' /opt/april/front/.env /opt/april/back/keys/key.json /opt/april/back/apps/bot/.env >> "$S1/open-files"
one_no 'секреты: число и первые три' "$item" 'открыто посторонним файлов: 4 — /opt/april/back/.env, /opt/april/front/.env, /opt/april/back/apps/bot/.env и другие'
echo /opt/april/back/apps/bot/.env.example > "$S1/open-files"; : > "$R1/opt/april/back/apps/bot/.env.example"
all_yes 'секреты: образец настроек — не секрет'

touch -d '2026-12-24 10:00' "$R1/var/run/reboot-required"
s check
check_that 'ждёт перезагрузка — предупреждение с датой, код 0' test "$RC:$(grep -v '^да   ' <<<"$OUT")" = '0:!    Перезагрузка не требуется — обновления ждут перезагрузки с 24.12.2026'
s check --tsv
check_that 'вид для скриптов: состояние, название, подробности' test "$(grep -c $'^ok\t[^\t]*\t$' <<<"$OUT"):$(grep '^warn' <<<"$OUT")" = $'11:warn\tПерезагрузка не требуется\tобновления ждут перезагрузки с 24.12.2026'
rm "$R1/var/run/reboot-required"

# Программ узла нет вовсе: проверка доходит до конца и говорит «нет», а не падает
S_PATH=/usr/bin:/bin s check
check_that 'нет программ — «нет», а не обрыв' test "$RC:$(grep -c 'Секреты читает только владелец' <<<"$OUT")" = 1:1
if ! PATH=/usr/bin:/bin command -v docker >/dev/null; then
    check_that 'нет Docker — пунктов про контейнеры нет' not grep -qi 'контейнер' <<<"$OUT"
fi
s check now;                            check_that 'непонятный аргумент — отказ' test "$RC:$OUT" = 2:
s apply --extra-ports '8443;id';        check_that 'порты с посторонними знаками — отказ, ничего не сделано' test "$RC:$OUT" = 2:

# ---------- выполнение ----------
egress='-A DOCKER-USER -o eth0 -m conntrack --ctstate NEW -m comment --comment april-egress -j REJECT --reject-with icmp-port-unreachable'
echo "$egress" > "$S1/docker-user"
mkdir -p "$R1/etc/fail2ban/jail.d"; echo '# хостер' > "$R1/etc/fail2ban/jail.local"
rm -f "$S1/systemctl.log"
s apply --extra-ports 8443
check_that 'apply: всё выполнено, проверка в конце — «да»' test "$RC:$(grep -c '^да   ' <<<"$OUT"):$(grep -c '^НЕТ' <<<"$OUT")" = 0:12:0
rule='-A DOCKER-USER -i eth0 -m conntrack --ctstate NEW -m comment --comment april-ingress -j DROP'
check_that 'apply: замок встал первым, правило выхода цело' test "$(cat "$S1/docker-user")" = "$rule"$'\n'"$egress"
check_that 'apply: fail2ban — закрытая сеть не блокируется, вход под охраной' test "$(paste -sd'|' "$R1/etc/fail2ban/jail.d/april.conf")" = '[DEFAULT]|ignoreip = 127.0.0.1/8 ::1 10.10.0.0/24||[sshd]|enabled = true'
check_that 'apply: порты запомнены' test "$(cat "$R1/etc/april/security.conf")" = extra_ports=8443
check_that 'apply: журнал ограничен' grep -qx 'SystemMaxUse=500M' "$R1/etc/systemd/journald.conf.d/90-april.conf"
s apply
check_that 'повтор: замок один, правило выхода цело' test "$(cat "$S1/docker-user")" = "$rule"$'\n'"$egress"
check_that 'повтор: fail2ban перечитал настройки один раз, журнал перезапущен один раз' \
    test "$(grep -c '^reload$' "$S1/fail2ban.log"):$(grep -c 'restart systemd-journald' "$S1/systemctl.log")" = 1:1
check_that 'повтор: порты без ключа не меняются' test "$(cat "$R1/etc/april/security.conf")" = extra_ports=8443
check_that 'настройки хостера не тронуты' test "$(cat "$R1/etc/fail2ban/jail.local")" = '# хостер'
check_that 'Docker не перезапускался' not grep -qE 'docker' "$S1/systemctl.log"
echo ens3 > "$S1/ext-if"; s apply
check_that 'сменился внешний интерфейс — замок переехал' test "$RC:$(grep -c april-ingress "$S1/docker-user"):$(grep -c -- '-i ens3 ' "$S1/docker-user")" = 0:1:1
MIGRATE_NODE_ROOT="$R1" PATH="$STUBS/node:$PATH" bash "$R1/usr/local/sbin/april-ingress" remove
check_that 'снять замок — уходят только свои правила' test "$(cat "$S1/docker-user")" = "$egress"

# Действие из пакета — nftables, программы nft на сервере нет: apply переводит блокировку на iptables и не мечется
if ! command -v nft >/dev/null 2>&1; then
    new_sim; R1="$SIM/node1"; S1="$R1/sim"; echo nftables > "$S1/f2b-action"
    s apply
    check_that 'apply: блокировать нечем — действие переведено на iptables, проверка «да»' \
        test "$RC:$(grep -c '^banaction = iptables-multiport$' "$R1/etc/fail2ban/jail.d/april.conf"):$(grep -c '^НЕТ' <<<"$OUT")" = 0:1:0
    s apply
    check_that 'повтор: выбор iptables остаётся, служба перезапущена один раз' \
        test "$(grep -c '^banaction' "$R1/etc/fail2ban/jail.d/april.conf"):$(grep -c '^restart fail2ban$' "$S1/systemctl.log")" = 1:1
fi

# ---------- готовность узла ----------
new_sim; S1="$SIM/node1/sim"
on_node check-ready 20
check_that 'готовность: требования безопасности в списке и не мешают' test "$RC:$(grep -c 'К контейнерам нельзя подключиться' <<<"$OUT")" = 0:1
check_that 'рабочий узел проверяется так же' test "$(on_node check-active; grep -c 'К контейнерам нельзя подключиться' <<<"$OUT")" = 1
on_node check-security
check_that 'отдельное действие: двенадцать «да»' test "$RC:$(grep -c $'^item\tok\t' <<<"$OUT")" = 0:12
mkdir -p "$SIM/node1/var/run"; : > "$SIM/node1/var/run/reboot-required"
on_node check-security
check_that 'ждёт перезагрузка — «да» со словом «внимание»' test "$RC:$(said ok 'Перезагрузка не требуется' 'внимание: обновления ждут' && echo yes)" = 0:yes
printf 'permitrootlogin without-password\npasswordauthentication yes\nkbdinteractiveauthentication no\n' > "$S1/sshd"
on_node check-ready 20
check_that 'отказ виден под тем же названием' test "$RC:$(said fail 'Вход по SSH только по ключу' 'разрешён вход по паролю' && echo yes)" = 1:yes
# На рабочем узле тот же отказ виден, но шаг не останавливает: в день переезда не должен мешать включить узел
on_node check-active
check_that 'рабочий узел: отказ виден словом «внимание» и не считается отказом' \
    test "$(said ok 'Вход по SSH только по ключу' 'внимание, не выполнено: разрешён вход по паролю' && echo yes):$(grep -c $'^item\tfail\tВход по SSH' <<<"$OUT")" = yes:0
m check ready;                          expect 'готовность в пульте: узел с открытым паролем не готов' 1 'bad().length === 1 && bad()[0].node === "Первый" && bad()[0].name === "Вход по SSH только по ключу"'

# Файлы на узле старые или испорченные: молчание — не «да»
mkdir -p "$SIM/lone/migrate"; cp -r "$HERE"/../{node-step.sh,lib,node} "$SIM/lone/migrate/"; cp -r "$HERE/../../files" "$SIM/lone/"
NODE_STEP="$SIM/lone/migrate/node-step.sh" on_node check-security
check_that 'скрипта на узле нет — отказ' test "$RC:$(said fail 'Проверка безопасности сервера' 'нет скрипта' && echo yes)" = 1:yes
mkdir "$SIM/lone/node"; printf 'printf "ok\\tпервый\\t\\n"; exit 3\n' > "$SIM/lone/node/security.sh"
NODE_STEP="$SIM/lone/migrate/node-step.sh" on_node check-security
check_that 'проверка оборвалась — отказ' test "$RC:$(said fail 'Проверка безопасности сервера' 'оборвалась' && echo yes)" = 1:yes
