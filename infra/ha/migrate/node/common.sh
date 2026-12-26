# shellcheck shell=bash
# Пути узла и ответ для migrate.sh. Подключается из node-step.sh.
#
# Ответ — строки через табуляцию в stdout:
#   item <ok|fail> <название> <подробности>   строка проверки, её увидит человек
#   val  <имя> <значение>                     значение для migrate.sh
#   row  …                                    строка таблицы (счёт строк, отпечатки, ответы DNS)
# Всё остальное и весь stderr — в журнал шага.

# Корень узла. Не пуст только в тестах: через ssh эту переменную не передать.
ROOT="${MIGRATE_NODE_ROOT:-}"
BACK="$ROOT/opt/april/back"
FRONT="$ROOT/opt/april/front"
NODE_ENV_FILE="$BACK/node.env"
PORTS_FILE="$BACK/ports.env"
CLUSTER_ENV="$ROOT/opt/april/cluster/.env"
STATE="$ROOT/var/lib/april-migrate-node"
COPY_DIR="$STATE/final-copy"          # последняя копия старого прода: дамп, настройки, счёт строк
ACTIVATED="$STATE/activated"          # когда узел впервые включили в работу (секунды с 1970)
MIRROR_ENV="$ROOT/etc/april-mirror/mirror.env"
KIT="$ROOT/opt/april-mirror/kit"
SCHEMA=online                         # база приложений в кластере
APP_DB_USER=april_app
MYSQL_CONTAINER=cluster-mysql-1

FAILED=0
clean() { local s="$*"; s="${s//$'\t'/ }"; printf '%s' "${s//$'\n'/ }"; }
ok() { printf 'item\tok\t%s\t%s\n' "$(clean "$1")" "$(clean "${2:-}")"; }
bad() { FAILED=1; printf 'item\tfail\t%s\t%s\n' "$(clean "$1")" "$(clean "${2:-}")"; }
val() { printf 'val\t%s\t%s\n' "$1" "$(clean "$2")"; }
row() { local IFS=$'\t'; printf 'row\t%s\n' "$*"; }
note() { printf '%s %s\n' "$(date +%T)" "$*" >&2; }
# Дальше нельзя: строка для человека и выход
refuse() { bad "$@"; exit 1; }

# Значение из .env: без кавычек и \r. DATABASE_URL отсюда брать нельзя: в .env узла это СТАРАЯ база.
env_of() { # <файл> <имя>
    [ "$2" != DATABASE_URL ] || refuse 'Ошибка в скрипте' 'адрес старой базы читать запрещено'
    [ -r "$1" ] || return 0
    tr -d '\r' < "$1" | sed -n "s/^$2=//p" | tail -n 1 | sed -e "s/^[\"']//" -e "s/[\"']\$//"
}

free_gb() { df --output=avail -BG "${1:-$ROOT/}" | tail -n 1 | tr -dc '0-9'; }

# Адрес узла в закрытой сети — для человека
node_words() { printf '%s' "${1/#10.10.0./узел }"; }

role_words() {
    case "$1" in
        standby) echo 'ожидание' ;;
        active) echo 'рабочий режим' ;;
        rehearsal) echo 'репетиция' ;;
        '') echo 'не задан' ;;
        *) echo "непонятный: $1" ;;
    esac
}

# Замок выкладки — общий с deploy-back.sh и deploy-front.sh: пока идёт выкладка, приложения не трогаем
DEPLOY_LOCK="$ROOT/run/lock/april-deploy.lock"
take_deploy_lock() {
    exec 7>"$DEPLOY_LOCK"
    flock -w "${1:-900}" 7 || refuse 'Выкладка на узле не идёт' 'не дождались конца выкладки, приложения не тронуты'
}
deploy_running() { [ -e "$DEPLOY_LOCK" ] && ! flock -s -n "$DEPLOY_LOCK" true; }
