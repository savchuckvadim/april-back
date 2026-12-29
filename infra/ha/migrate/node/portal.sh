# shellcheck shell=bash
# Источник карты порталов — старый сайт из настройки приложений API_ONLINE_URL. Без карты приложение не выполнит
# ни одного запроса портала, а её кэш со старого прода не переносится. Проверяется, что сайт отвечает — с самого
# узла и из приложений. Запрос — тот же, что у приложения, но без ключа доступа: сама карта не нужна, в ней данные
# клиентов. Настоящий сайт на него отказывает (401) — это и есть «отвечает».
#
# 404 — «не отвечает»: так ответит любой другой сайт того же сервера.

# shellcheck disable=SC2016 # это программа node
PORTAL_PROBE_JS='const url = process.argv[1];
setTimeout(() => process.exit(1), 10000);
const headers = { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest", "Content-Length": 2 };
require(url.startsWith("https:") ? "https" : "http")
    .request(url, { method: "POST", headers }, ({ statusCode }) => process.exit(statusCode < 500 && statusCode !== 404 ? 0 : 1))
    .on("error", () => process.exit(1)).end("{}");'
portal_from_app() { docker exec "$1" node -e "$PORTAL_PROBE_JS" "$2" </dev/null >/dev/null 2>&1; } # <контейнер> <адрес>

check_portal_source() { # <node|apps>: apps — ещё и из каждого запущенного приложения
    local url site code answers name total silent
    url=$(env_of "$BACK/.env" API_ONLINE_URL)
    if [ -z "$url" ]; then
        bad 'Источник карты порталов задан' 'не задан: API_ONLINE_URL в настройках приложений'
        return 0
    fi
    # Адрес попадёт в команды: только то, что похоже на адрес сайта
    if ! [[ "$url" =~ ^https?://[A-Za-z0-9.-]+(:[0-9]{1,5})?(/[A-Za-z0-9._/-]*)?$ ]]; then
        bad 'Источник карты порталов задан' 'адрес записан неверно: API_ONLINE_URL в настройках приложений'
        return 0
    fi
    site="${url#*://}"; site="${site%%/*}"
    url="$url/getportal"

    code=$(curl -s -o /dev/null -m 15 -w '%{http_code}' -X POST -H 'Content-Type: application/json' \
        -H 'X-Requested-With: XMLHttpRequest' -d '{}' "$url" </dev/null || true)
    case "$code" in
        ''|000) bad 'Источник карты порталов отвечает с узла' "$site — нет ответа: сайт остановлен или недоступен с этого узла" ;;
        404)    bad 'Источник карты порталов отвечает с узла' "$site — по этому адресу нет ручки карты порталов: сайт остановлен или адрес в настройках неверный" ;;
        5*)     bad 'Источник карты порталов отвечает с узла' "$site — отвечает ошибкой $code" ;;
        *)      ok 'Источник карты порталов отвечает с узла' "$site" ;;
    esac
    [ "$1" = apps ] || return 0

    answers=$(while read -r name; do
        { if portal_from_app "$name" "$url"; then echo "$name ok"; else echo "$name fail"; fi; } &
    done < <(running_apps); wait)
    total=$(grep -c . <<<"$answers" || true)
    silent=$(sort <<<"$answers" | awk 'NF && $2 != "ok" { sub(/^app-/, "", $1); printf " %s", $1 }')
    if [ "$total" -gt 0 ] && [ -z "$silent" ]; then
        ok 'Источник карты порталов отвечает из приложений' "$total"
    else
        bad 'Источник карты порталов отвечает из приложений' "нет ответа из:${silent:- ни одно приложение не запущено}"
    fi
}
