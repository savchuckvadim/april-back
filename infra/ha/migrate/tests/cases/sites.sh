# shellcheck shell=bash disable=SC2016
# Сайты соседних приложений (пометка guest в таблицах nginx): пока приложение на узле не запущено,
# «Проверка до клиентов» его не ждёт; запущено — спрос как со своих
new_sim
node1="$SIM/node1"
sites="$node1/opt/april/nginx/sites.d/all.sites"

on_node check-sites
check_that 'без соседей: свои программные адреса и страницы проверены' test "$RC" = 0
check_that 'и о соседях ни слова' not grep -q 'соседних' <<<"$OUT"

# Как на узле: nginx знает оба имени, а приложения ещё нет — на его имена он отвечает 502
printf 'guest-api.example  api  8240  body=150m guest  # сосед\nguest-pages.example front 5040 guest\n' >> "$sites"
echo 502 > "$node1/sim/site-code.guest-api.example"; echo 502 > "$node1/sim/site-code.guest-pages.example"
on_node check-sites
check_that 'сосед не запущен — проверка проходит' test "$RC" = 0
check_that 'и сказано, кого не проверяли' said ok 'Сайты соседних приложений' 'ещё не запущены на узле, не проверялись: guest-api.example guest-pages.example'
check_that 'свои программные адреса сочтены без соседа' said ok 'Программные адреса готовы' 2
check_that 'свои страницы тоже' said ok 'Страницы открываются' 1

# Сосед запущен наполовину: бэк слушает порт, фронта ещё нет
echo '127.0.0.1:8240' > "$node1/sim/ss"
on_node check-sites
check_that 'сосед запущен и не готов — проверка не проходит' test "$RC" != 0
check_that 'назван его адрес' said fail 'Программные адреса готовы' 'не готовы: guest-api.example'
check_that 'незапущенный фронт соседа по-прежнему не мешает' said ok 'Сайты соседних приложений' 'ещё не запущены на узле, не проверялись: guest-pages.example'

rm "$node1/sim/site-code.guest-api.example"
on_node check-sites
check_that 'сосед готов — сочтён вместе со своими' said ok 'Программные адреса готовы' 3
# Порт 18240 кончается теми же цифрами, но это другой порт
echo '127.0.0.1:18240' > "$node1/sim/ss"
on_node check-sites
check_that 'чужой порт с похожим номером за запуск соседа не считается' said ok 'Программные адреса готовы' 2

# Без пометки поблажки нет: своё приложение обязано отвечать
echo 502 > "$node1/sim/site-code.pages.example"
on_node check-sites
check_that 'своя страница не открывается — проверка не проходит' said fail 'Страницы открываются' 'не открываются: pages.example/'
rm "$node1/sim/site-code.pages.example" "$node1/sim/ss"

# ---------- таблицы nginx ----------
nginx="$HERE/../../nginx"
# tables <папка с таблицами>: читает их так же, как render.sh и cert.sh на узле; печатает имена для сертификата
tables() { (. "$nginx/lib.sh"; SITES_DIR="$1"; SPECIAL_DIR="$nginx/special"; load_sites; printf '%s\n' "${CERT_NAMES[@]}") 2>"$SIM/stderr"; }
names=$(tables "$nginx/sites")
check_that 'таблицы сайтов из репозитория читаются без ошибок' test -n "$names"
check_that 'имена соседа попадают в сертификат вместе со своими' test "$(grep -cE '^(alfacentr\.back|alfa\.front)\.april-app\.ru$' <<<"$names")" = 2
check_that 'обе строки соседа помечены guest' test "$(cat "$nginx"/sites/*.sites | sed 's/#.*//' | grep -cE '^alfa[a-z.]*\.april-app\.ru .* guest( |$)')" = 2
mkdir -p "$SIM/tables"
echo 'x.example api 8240 gest' > "$SIM/tables/a.sites"
check_that 'опечатка в пометке — таблица не принимается' not tables "$SIM/tables"
echo 'x.example special next.conf.tmpl guest' > "$SIM/tables/a.sites"
check_that 'guest у шаблона special не принимается: по нему не видно, запущено ли приложение' not tables "$SIM/tables"
