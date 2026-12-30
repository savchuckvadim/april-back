# shellcheck shell=bash disable=SC2034 # переменные читают остальные файлы
# Настройки переезда: /etc/april-migrate/migrate.env (образец — migrate.env.example).

SETTINGS_FILE="${MIGRATE_ENV:-/etc/april-migrate/migrate.env}"
NODES=()                       # номера узлов по порядку из настроек
declare -A NODE_SSH NODE_NAME NODE_PUBLIC

# Ошибка настроек — текст в SETTINGS_ERROR; plan и status работают и без настроек
SETTINGS_ERROR=""
settings_bad() { [ -n "$SETTINGS_ERROR" ] || SETTINGS_ERROR="$1"; }

load_settings() {
    local number ssh name public word
    # Разрешение — только из файла: переменная, случайно оставшаяся в окружении, переезд не разрешает
    unset MIGRATE_ARMED MIGRATE_DRY_RUN
    if [ -r "$SETTINGS_FILE" ]; then
        # Файл, правленный в Windows, приносит \r в конец каждого значения
        # shellcheck disable=SC1090
        . <(tr -d '\r' < "$SETTINGS_FILE") || settings_bad "файл настроек не читается: ${SETTINGS_FILE}"
    else
        settings_bad "нет файла настроек ${SETTINGS_FILE}"
    fi
    ARMED=$([ "${MIGRATE_ARMED:-}" = yes ] && echo true || echo false)
    ALWAYS_DRY=$([ "${MIGRATE_DRY_RUN:-}" = yes ] && echo true || echo false)
    STATE_DIR="${MIGRATE_STATE_DIR:-/var/lib/april-migrate}"
    COPY_NODE="${MIGRATE_COPY_NODE:-}"
    OLD_ADDRESSES="${MIGRATE_OLD_ADDRESSES:-}"
    OLD_NAMES="${MIGRATE_OLD_NAMES:-}"
    CONTROL_NAME="${MIGRATE_CONTROL_NAME:-ya.ru}"
    DNS_NAMES="${MIGRATE_DNS_NAMES:-}"
    STAY_NAMES="${MIGRATE_STAY_NAMES:-}"
    DNS_SERVERS="${MIGRATE_DNS_SERVERS:-77.88.8.8 8.8.8.8 1.1.1.1}"
    OLD_DNS_ADDRESSES="${MIGRATE_OLD_DNS_ADDRESSES:-$OLD_ADDRESSES}"
    MIN_FREE_GB="${MIGRATE_MIN_FREE_GB:-25}"
    COPY_MAX_AGE_HOURS="${MIGRATE_COPY_MAX_AGE_HOURS:-12}"
    STRICT_QUEUES="${MIGRATE_STRICT_QUEUES:-9}"
    NODES_OFF="${MIGRATE_NODES_OFF:-}"
    MAIL_CHECK="${MIGRATE_MAIL_CHECK:-yes}"
    PORTAL_CHECK="${MIGRATE_PORTAL_CHECK:-yes}"
    REDIS_COPY="${MIGRATE_REDIS_COPY:-yes}"
    POLL_SEC="${MIGRATE_POLL_SEC:-10}"
    NODE_SCRIPT="${MIGRATE_NODE_SCRIPT:-/opt/april/back/infra/ha/migrate/node-step.sh}"
    SSH_OPTIONS=(-o BatchMode=yes -o ConnectTimeout=15 -o ServerAliveInterval=15 -o ServerAliveCountMax=4)
    [ -z "${MIGRATE_SSH_KEY:-}" ] || SSH_OPTIONS+=(-i "$MIGRATE_SSH_KEY" -o IdentitiesOnly=yes)

    while IFS='|' read -r number ssh name public; do
        [ -n "$number" ] || continue
        if ! [[ "$number" =~ ^[1-9]$ && "$ssh" =~ ^[A-Za-z0-9._@-]+$ && -n "$name" && "$public" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
            settings_bad 'список узлов: каждая строка — номер|вход по ssh|имя|внешний адрес'
            continue
        fi
        [ -z "${NODE_SSH[$number]:-}" ] || settings_bad "список узлов: узел $number записан дважды"
        NODES+=("$number"); NODE_SSH[$number]="$ssh"; NODE_NAME[$number]="$name"; NODE_PUBLIC[$number]="$public"
    done < <(tr -d ' \t\r' <<<"${MIGRATE_NODES:-}")
    [ "${#NODES[@]}" = 3 ] || settings_bad 'в списке узлов должно быть ровно три узла'
    [ -n "$COPY_NODE" ] && [ -n "${NODE_SSH[$COPY_NODE]:-}" ] || settings_bad 'узел с копией не указан или его нет в списке узлов'
    for word in $OLD_ADDRESSES $OLD_DNS_ADDRESSES $DNS_SERVERS; do
        [[ "$word" =~ ^[0-9a-f.:]+$ ]] || settings_bad 'адреса старого сервера и серверов DNS: только адреса через пробел'
    done
    for word in $OLD_NAMES $DNS_NAMES $STAY_NAMES $CONTROL_NAME; do
        [[ "$word" =~ ^[a-z0-9.-]+$ ]] || settings_bad 'имена сайтов: только имена через пробел, без https'
    done
    for word in $STAY_NAMES; do
        [[ ",$(commas "$DNS_NAMES")," != *",$word,"* ]] || settings_bad "имя $word записано и среди тех, что переключают на узлы, и среди тех, что остаются на старом сервере"
    done
    { [ -n "$OLD_ADDRESSES" ] && [ -n "$OLD_NAMES" ]; } || settings_bad 'не указан адрес старого сервера или имена для проверки, что он молчит'
    [ -n "$DNS_NAMES" ] || settings_bad 'не указаны имена сайтов для проверки DNS'
    for word in "$MIN_FREE_GB" "$COPY_MAX_AGE_HOURS" "$STRICT_QUEUES" "$POLL_SEC"; do
        [[ "$word" =~ ^[0-9]{1,5}$ ]] || settings_bad 'место, возраст копии, число очередей и пауза опроса — целые числа'
    done
    [[ "$MAIL_CHECK" =~ ^(yes|no)$ ]] || settings_bad 'проверка почты: yes или no'
    [[ "$PORTAL_CHECK" =~ ^(yes|no)$ ]] || settings_bad 'проверка источника карты порталов: yes или no'
    [[ "$REDIS_COPY" =~ ^(yes|no)$ ]] || settings_bad 'перенос Redis: yes или no'
    for word in $NODES_OFF; do [ -n "${NODE_SSH[$word]:-}" ] || settings_bad 'выключенный узел не найден в списке узлов'; done
}

commas() { local IFS=' '; set -- $1; IFS=,; printf '%s' "$*"; } # список через пробел → через запятую
