#!/usr/bin/env bash
# Создать /opt/april/cluster/.env на узлах: пароли кластера генерируются на первом узле из списка
# и раздаются остальным. Запускается с рабочей машины. Значения паролей на экран не выводятся
# и на рабочую машину не записываются: идут по трубе от узла к узлу.
#
#   infra/ha/cluster/make-env.sh <ssh-хост>:<номер узла> [<ssh-хост>:<номер узла>]…
#   infra/ha/cluster/make-env.sh april-two:2 april-one:1 april-three:3
#
# Первый в списке — узел, где при самом первом запуске будет главный Redis (REDIS_INITIAL_PRIMARY)
# и где создаются пароли. Повторный запуск безопасен: готовый .env не перезаписывается, пароли в нём
# не меняются; новому узлу достаются те же пароли. Если на узле уже лежит .env с другими паролями —
# скрипт останавливается и ничего не трогает.
# В конце печатается отпечаток паролей каждого узла: одинаковый отпечаток — одинаковые пароли.
# Главная копия паролей — у владельца в менеджере паролей; забрать с узла: cat /opt/april/cluster/.env
set -euo pipefail

[ $# -gt 0 ] || { sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//'; exit 1; }
SECRETS='MYSQL_ROOT_PASSWORD CLUSTER_ADMIN_PASSWORD ROUTER_ACCOUNT_PASSWORD REDIS_PASSWORD MYSQL_EXPORTER_PASSWORD'
ENV_FILE=/opt/april/cluster/.env

for pair in "$@"; do
    [[ "$pair" =~ ^[A-Za-z0-9._-]+:[1-9]$ ]] || { echo "ожидается <ssh-хост>:<номер узла 1–9>, получено «$pair»" >&2; exit 1; }
done
FIRST_HOST="${1%%:*}"
PRIMARY_IP="10.10.0.${1##*:}"

# Часть, которая выполняется на узле. Пароли приходят в stdin строками ИМЯ=значение;
# у первого узла stdin пуст — он создаёт пароли сам.
REMOTE="$(cat <<'EOS'
set -euo pipefail
NODE="$1"; PRIMARY_IP="$2"; SECRETS="$3"; ENV_FILE="$4"
umask 077
incoming="$(cat)"
value_of() { sed -n "s/^$1=//p" "$2" | head -1; }
fingerprint() { for name in $SECRETS; do value_of "$name" "$1"; done | sha256sum | cut -c1-12; }
if [ -f "$ENV_FILE" ]; then
    for name in $SECRETS; do
        [ -n "$(value_of "$name" "$ENV_FILE")" ] || { echo "$(hostname): в $ENV_FILE пустой $name — заполнить или удалить файл и запустить снова" >&2; exit 1; }
    done
    if [ -n "$incoming" ]; then
        tmp="$(mktemp)"
        printf '%s\n' "$incoming" > "$tmp"
        same=0
        [ "$(fingerprint "$tmp")" != "$(fingerprint "$ENV_FILE")" ] || same=1
        rm -f "$tmp"
        [ "$same" = 1 ] || { echo "$(hostname): уже есть $ENV_FILE с ДРУГИМИ паролями — ничего не тронуто" >&2; exit 1; }
    fi
    echo "$(hostname): .env уже был, не тронут; отпечаток паролей $(fingerprint "$ENV_FILE")"
    exit 0
fi
install -d -m 755 /opt/april /opt/april/cluster
{
    echo "# Узел кластера. Создан make-env.sh $(date +%F). Пароли одинаковы на всех узлах."
    echo "# Главная копия паролей — у владельца в менеджере паролей."
    echo "NODE_ID=$NODE"
    echo "WG_IP=10.10.0.$NODE"
    echo "# адрес Redis, который главный при самом первом запуске"
    echo "REDIS_INITIAL_PRIMARY=$PRIMARY_IP"
    echo
    if [ -n "$incoming" ]; then
        printf '%s\n' "$incoming"
    else
        for name in $SECRETS; do echo "$name=$(openssl rand -hex 24)"; done
    fi
    echo
    echo "# память под кэш данных MySQL — подбирается под узел, см. .env.example"
    echo "MYSQL_BUFFER_POOL=4G"
} > "$ENV_FILE.new"
for name in $SECRETS; do
    [ "$(value_of "$name" "$ENV_FILE.new" | wc -c)" -ge 40 ] || { rm -f "$ENV_FILE.new"; echo "$(hostname): пароль $name не получен — файл не создан" >&2; exit 1; }
done
chmod 600 "$ENV_FILE.new"
mv "$ENV_FILE.new" "$ENV_FILE"
echo "$(hostname): создан $ENV_FILE (права $(stat -c %a "$ENV_FILE")), узел $NODE; отпечаток паролей $(fingerprint "$ENV_FILE")"
EOS
)"

# Аргументы экранируются для удалённой оболочки: скрипт многострочный, в списке имён есть пробелы
on_node() {
    ssh -o BatchMode=yes "$1" "bash -c $(printf '%q' "$REMOTE") make-env $(printf '%q ' "$2" "$PRIMARY_IP" "$SECRETS" "$ENV_FILE")"
}

echo "== пароли создаёт $FIRST_HOST; главный Redis при первом запуске — $PRIMARY_IP"
on_node "$FIRST_HOST" "${1##*:}" </dev/null
shift
for pair in "$@"; do
    # С первого узла забираем только строки паролей — и сразу в stdin следующего узла
    ssh -o BatchMode=yes "$FIRST_HOST" "for name in $SECRETS; do grep -m1 \"^\$name=\" $ENV_FILE; done" |
        on_node "${pair%%:*}" "${pair##*:}"
done
echo "== готово. Отпечатки выше должны совпадать. Пароли забрать в менеджер паролей с любого узла: cat $ENV_FILE"
