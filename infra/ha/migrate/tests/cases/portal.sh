# shellcheck shell=bash disable=SC2016,SC2154
# Источник карты порталов: отвечает ли он — с узла и из приложений
new_sim
node1="$SIM/node1"; settings="$node1/opt/april/back/.env"
address() { sed -i '/^API_ONLINE_URL=/d' "$settings"; [ -z "$1" ] || printf 'API_ONLINE_URL=%s\n' "$1" >> "$settings"; } # <значение>
answer_is() { [ "$RC" = "$1" ] && said "$2" "$3" "$4"; } # <код> <ok|fail> <название> <подробности>
FROM_NODE='Источник карты порталов отвечает с узла' FROM_APPS='Источник карты порталов отвечает из приложений' GIVEN='Источник карты порталов задан'

on_node check-portal node
check_that 'сайт отказал без ключа — значит, отвечает; назван сайт' answer_is 0 ok "$FROM_NODE" 'portal-map.example'
check_that 'спрошена ручка карты, как её спрашивает приложение, но без ключа' test "$(cat "$node1/sim/curl.log")" = '-s -o /dev/null -m 15 -w %{http_code} -X POST -H Content-Type: application/json -H X-Requested-With: XMLHttpRequest -d {} http://portal-map.example/api/getportal'
check_that 'с узла приложения не спрашивают' not grep -q 'из приложений' <<<"$OUT"
echo 404 > "$node1/sim/portal-code"; on_node check-portal node
check_that 'ручки карты нет — «нет» и причина' answer_is 1 fail "$FROM_NODE" 'portal-map.example — по этому адресу нет ручки карты порталов: сайт остановлен или адрес в настройках неверный'
echo 503 > "$node1/sim/portal-code"; on_node check-portal node
check_that 'ошибка сервера — «нет» и её номер' answer_is 1 fail "$FROM_NODE" 'portal-map.example — отвечает ошибкой 503'
echo 000 > "$node1/sim/portal-code"; on_node check-portal node
check_that 'сайт молчит — «нет» и причина' answer_is 1 fail "$FROM_NODE" 'portal-map.example — нет ответа: сайт остановлен или недоступен с этого узла'
rm "$node1/sim/portal-code"

on_node check-portal apps
check_that 'из приложений: спрошено каждое запущенное' test "$RC:$(said ok "$FROM_APPS" 2 && echo да):$(sort "$node1/sim/portal-probes" | paste -sd' ' -)" = '0:да:app-bot http://portal-map.example/api/getportal app-event-sales http://portal-map.example/api/getportal'
echo app-bot > "$node1/sim/portal-closed-apps"; on_node check-portal apps
check_that 'одно приложение молчит — названо' test "$(answer_is 1 fail "$FROM_APPS" 'нет ответа из: bot' && said ok "$FROM_NODE" 'portal-map.example' && echo да)" = да
rm "$node1/sim/portal-closed-apps"; sed -i 's/|running$/|exited/' "$node1/sim/back"; on_node check-portal apps
check_that 'приложения стоят — «нет», а не «порядок»' answer_is 1 fail "$FROM_APPS" 'нет ответа из: ни одно приложение не запущено'

rm "$node1/sim/curl.log" "$node1/sim/portal-probes"
address ''; on_node check-portal apps
check_that 'адрес не задан — «нет» и где задать' answer_is 1 fail "$GIVEN" 'не задан: API_ONLINE_URL в настройках приложений'
for wrong in 'portal-map.example' 'http://portal-map.example/;id' 'http://user:word@portal-map.example' 'http://portal-map.example/$(id)' 'file:///etc/passwd'; do
    address "$wrong"; on_node check-portal apps
    check_that "адрес записан неверно — «нет»: $wrong" answer_is 1 fail "$GIVEN" 'адрес записан неверно: API_ONLINE_URL в настройках приложений'
done
check_that 'и никуда не обращаемся' not test -e "$node1/sim/curl.log" -o -e "$node1/sim/portal-probes"
address '"https://portal-map.example:8443/api/v1"'; on_node check-portal node
check_that 'адрес в кавычках, с портом и путём принимается' answer_is 0 ok "$FROM_NODE" 'portal-map.example:8443'

# Программа, которую выполняет приложение, — на настоящем сайте этой же машины: /<код>/getportal отвечает этим
# кодом, а на запрос другого вида (не POST, не то тело или заголовки, прислан ключ) — кодом 500
node -e 'const server = require("http").createServer((q, a) => { let body = ""; q.on("data", (d) => { body += d; }); q.on("end", () => {
    const right = q.method === "POST" && body === "{}" && q.headers["content-type"] === "application/json"
        && q.headers["x-requested-with"] === "XMLHttpRequest" && !("x-api-key" in q.headers) && q.url.endsWith("/getportal");
    a.statusCode = right ? Number(q.url.split("/")[1]) : 500; a.end(); }); });
server.listen(0, "127.0.0.1", () => require("fs").writeFileSync(process.argv[1], String(server.address().port))); setTimeout(() => process.exit(0), 60000);' "$SIM/site-port" &
site=$!
for _ in $(seq 1 100); do [ -s "$SIM/site-port" ] && break; "$REAL_SLEEP" 0.1; done
probe() { (. "$HERE/../node/portal.sh"; node -e "$PORTAL_PROBE_JS" "http://127.0.0.1:$(cat "$SIM/site-port")/$1/getportal"); } # <код>
check_that 'программа приложения: 401 — отвечает, запрос верного вида' probe 401
check_that 'программа приложения: 200 — отвечает' probe 200
check_that 'программа приложения: 404 — нет' not probe 404
check_that 'программа приложения: 503 — нет' not probe 503
kill "$site" 2>/dev/null; wait "$site" 2>/dev/null
check_that 'программа приложения: сайт выключен — нет' not probe 401

# Со стороны переезда
new_sim
KEEP_SITE='не останавливать, пока все порталы не переведены на собственную карту'
m check ready;                          expect 'готовность: источник карты проверен на каждом узле' 0 'j.ok && j.items.filter((i) => i.name === "Источник карты порталов отвечает с узла").length === 3 && j.items.every((i) => !i.name.includes("из приложений"))'
echo 000 > "$SIM/node3/sim/portal-code"
m check ready;                          expect 'с одного узла сайт недоступен — готовности нет, узел назван' 1 'bad().length === 1 && bad()[0].node === "Третий" && bad()[0].name === "Источник карты порталов отвечает с узла"'
m plan;                                 expect 'проверка включена: владельцу сказано, какой сайт не останавливать' 0 "step('old-prod-stop').what.includes('$KEEP_SITE')"
setting 'MIGRATE_PORTAL_CHECK=no'
m check ready;                          expect 'проверка выключена в настройках — это видно в списке' 0 'j.ok && item("Источник карты порталов не проверяется").detail === "выключено в настройках переезда" && !item("Источник карты порталов отвечает")'
m plan;                                 expect 'проверка выключена: предложения о сайте нет' 0 "!step('old-prod-stop').what.includes('$KEEP_SITE')"
setting 'MIGRATE_PORTAL_CHECK=maybe'
m check ready;                          expect 'непонятное значение настройки — отказ' 2 'j.error.includes("проверка источника карты порталов")'
