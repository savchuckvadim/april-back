# shellcheck shell=bash
# Почта узла: какой почтовый сервер действует и отвечает ли он — с самого узла и из приложений.
# Пароль и адрес ящика не читаются (только «задано или нет»), письмо не отправляется: проверяется дорога
# до сервера. Настоящее письмо отправляет владелец из админки: «Настройки → Почта → Тестовое письмо».
#
# Настройки — те же, что видит приложение: значение из админки (таблица vendor_settings), иначе из
# настроек сервера (корневой .env). Письмо уходит с того узла, который принял запрос, поэтому
# проверяется каждый узел.

MAIL_KEYS='MAIL_HOST MAIL_PORT MAIL_LOGIN MAIL_PASSWORD'
# Значения — только у сервера и порта; у ящика и пароля вместо значения отметка «есть»
MAIL_SQL="SELECT \`key\`, IF(\`key\` IN ('MAIL_HOST', 'MAIL_PORT'), TRIM(value), 'есть') FROM \`$SCHEMA\`.vendor_settings
 WHERE \`key\` IN ('MAIL_HOST', 'MAIL_PORT', 'MAIL_LOGIN', 'MAIL_PASSWORD') AND TRIM(IFNULL(value, '')) <> '';"

mail_word() {
    case "$1" in MAIL_HOST) echo 'сервер' ;; MAIL_PORT) echo 'порт' ;; MAIL_LOGIN) echo 'ящик' ;; *) echo 'пароль' ;; esac
}
# Задано ли в настройках сервера — не читая значение
env_has() { [ -r "$1" ] && tr -d '\r' < "$1" | grep -qE "^$2=[\"']?[^\"']"; }

# Что действует: MAIL_HOST_NOW, MAIL_PORT_NOW, MAIL_SOURCE (откуда сервер), MAIL_MISSING (чего не хватает)
mail_settings() {
    local rows key value
    MAIL_HOST_NOW=""; MAIL_PORT_NOW=""; MAIL_SOURCE='из настроек сервера, в админке не задана'; MAIL_MISSING=""
    open_db
    # База не ответила — действуют настройки сервера; почему не ответила, останется в журнале шага
    rows=$(db_query "$MAIL_SQL" | tr -d '\r') || rows=""
    for key in $MAIL_KEYS; do
        value=$(awk -F'\t' -v key="$key" '$1 == key { print $2; exit }' <<<"$rows")
        case "$key" in
            MAIL_HOST) if [ -n "$value" ]; then MAIL_SOURCE='задана в админке'; else value=$(env_of "$BACK/.env" "$key"); fi
                       MAIL_HOST_NOW="$value" ;;
            MAIL_PORT) [ -n "$value" ] || value=$(env_of "$BACK/.env" "$key")
                       MAIL_PORT_NOW="$value" ;;
            *)         [ -n "$value" ] || ! env_has "$BACK/.env" "$key" || value='есть' ;;
        esac
        [ -n "$value" ] || MAIL_MISSING="$MAIL_MISSING $(mail_word "$key")"
    done
}

# Первая строка ответа почтового сервера. 465 — шифрование с первого байта, остальные порты начинают
# открытым текстом. Ничего не посылаем: сервер здоровается сам.
mail_greeting() { # <сервер> <порт>
    local line=""
    if [ "$2" = 465 ]; then
        IFS= read -r -t 12 line < <(timeout 12 openssl s_client -connect "$1:$2" -servername "$1" -quiet </dev/null 2>/dev/null) || true
    else
        # shellcheck disable=SC2016 # $0 и $1 — аргументы вложенной оболочки
        IFS= read -r -t 12 line < <(timeout 12 bash -c 'exec 3<>"/dev/tcp/$0/$1" && cat <&3' "$1" "$2" 2>/dev/null) || true
    fi
    printf '%s' "${line%$'\r'}"
}

# То же из контейнера приложения: выход контейнеров в интернет закрывается отдельно от выхода узла
MAIL_PROBE_JS='const [host, port] = process.argv.slice(1);
const socket = port === "465" ? require("tls").connect({ host, port: Number(port), servername: host }) : require("net").connect(Number(port), host);
const end = (code) => { socket.destroy(); process.exit(code); };
socket.setTimeout(10000, () => end(1));
socket.on("error", () => end(1));
socket.once("data", (data) => end(String(data).startsWith("220") ? 0 : 1));'
mail_from_app() { docker exec "$1" node -e "$MAIL_PROBE_JS" "$2" "$3" </dev/null >/dev/null 2>&1; } # <контейнер> <сервер> <порт>

check_mail() { # <node|apps>: apps — ещё и из каждого запущенного приложения
    local greeting answers name total silent
    mail_settings
    if [ -n "$MAIL_MISSING" ]; then
        bad 'Почта настроена' "не задано:$MAIL_MISSING — заполнить «Настройки → Почта» в админке"
        return 0
    fi
    # Значения пришли из базы и попадут в команды: только то, что похоже на имя сервера и номер порта
    if ! [[ "$MAIL_HOST_NOW" =~ ^[A-Za-z0-9.-]+$ && "$MAIL_PORT_NOW" =~ ^[0-9]{1,5}$ ]]; then
        bad 'Почта настроена' 'сервер или порт записаны неверно — исправить в «Настройки → Почта» в админке'
        return 0
    fi
    ok 'Почта настроена' "$MAIL_HOST_NOW, порт $MAIL_PORT_NOW, $MAIL_SOURCE"

    greeting=$(mail_greeting "$MAIL_HOST_NOW" "$MAIL_PORT_NOW")
    case "$greeting" in
        220*) ok 'Почтовый сервер отвечает с узла' ;;
        '')   bad 'Почтовый сервер отвечает с узла' 'нет ответа: порт закрыт у хостера или сервер недоступен' ;;
        *)    bad 'Почтовый сервер отвечает с узла' "ответил не приветствием: ${greeting:0:80}" ;;
    esac
    [ "$1" = apps ] || return 0

    answers=$(while read -r name; do
        { if mail_from_app "$name" "$MAIL_HOST_NOW" "$MAIL_PORT_NOW"; then echo "$name ok"; else echo "$name fail"; fi; } &
    done < <(running_apps); wait)
    total=$(grep -c . <<<"$answers" || true)
    silent=$(sort <<<"$answers" | awk 'NF && $2 != "ok" { sub(/^app-/, "", $1); printf " %s", $1 }')
    if [ "$total" -gt 0 ] && [ -z "$silent" ]; then
        ok 'Почтовый сервер отвечает из приложений' "$total"
    else
        bad 'Почтовый сервер отвечает из приложений' "нет ответа из:${silent:- ни одно приложение не запущено}"
    fi
}
