#!/usr/bin/env bash
# Разложить настройки бэка на узлы: /opt/april/back/{.env, apps/*/.env, ports.env, node.env}.
# Запускается с рабочей машины. Значения на экран не выводятся и на рабочую машину не пишутся:
# идут по трубе с узла, где лежит ночная копия прода, на остальные узлы.
#
#   infra/ha/back/make-env.sh <хост с ночной копией> <ssh-хост>:<номер узла> […]
#   infra/ha/back/make-env.sh april-two april-two:2 april-one:1 april-three:3
#
# Откуда что берётся:
#   .env, apps/*/.env            — из последней ночной копии настроек прода (restic, метка config);
#                                  повторный запуск обновляет их — так и надо в день переезда;
#   ports.env                    — из репозитория (ports.env.example, его кладёт provision.sh): на проде порты
#                                  другие, а таблицы nginx узла (infra/ha/nginx/sites) написаны под эти;
#   node.env                     — создаётся один раз и больше не меняется (APP_ROLE остаётся какой была).
# Пользователь базы april_app создаётся через Router первого узла; пароль общий на все узлы.
# Новый узел получает APP_ROLE=standby: кроны и очереди стоят, пока роль не сменят руками.
set -euo pipefail

[ $# -ge 2 ] || { sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'; exit 1; }
SOURCE="$1"; shift
for pair in "$@"; do
    [[ "$pair" =~ ^[A-Za-z0-9._-]+:[1-9]$ ]] || { echo "ожидается <ssh-хост>:<номер узла 1–9>, получено «$pair»" >&2; exit 1; }
done
on() { local host="$1"; shift; ssh -o BatchMode=yes "$host" "$@"; }

# ---------- на хосте с копией: только настройки бэка, без фронта и nginx ----------
EXPORT='set -euo pipefail; umask 077
export RESTIC_REPOSITORY=/var/lib/april-mirror/restic RESTIC_PASSWORD_FILE=/etc/april-mirror/restic-password
T=$(mktemp -d); trap "rm -rf $T" EXIT
restic dump latest --tag config /config.tar.gz | tar -xz -C "$T"
cd "$T/back"; [ -s .env ]
tar -c .env $(find apps -maxdepth 2 -name .env | sort)'

# ---------- на узле: настройки прода ----------
IMPORT='set -euo pipefail; umask 077
cd /opt/april/back; PORTS=infra/compose/ports.env.example
[ -s "$PORTS" ] || { echo "$(hostname): нет $PORTS — сначала infra/ha/provision.sh" >&2; exit 1; }
rm -rf .env-new; mkdir .env-new; trap "rm -rf /opt/april/back/.env-new" EXIT
tar -x --no-same-owner -C .env-new
[ -s .env-new/.env ] || { echo "$(hostname): настройки пришли неполными — ничего не тронуто" >&2; exit 1; }
cp -a .env-new/. .; tr -d "\r" < "$PORTS" > ports.env; find .env ports.env apps -type f -exec chmod 600 {} +
echo "$(hostname): .env ($(grep -c = .env) строк), ports.env, приложений со своим .env: $(ls apps/*/.env | wc -l)"'

# ---------- на узле: node.env; в stdin пароль базы (у первого узла пусто — создаёт сам) ----------
NODE_ENV_SCRIPT='set -euo pipefail; umask 077
NODE="$1"; FILE=/opt/april/back/node.env; incoming="$(cat)"
current() { sed -nE "s#^HA_DATABASE_URL=mysql://april_app:([^@]+)@.*#\1#p" "$FILE"; }
if [ -f "$FILE" ]; then
    [ -z "$incoming" ] || [ "$incoming" = "$(current)" ] || { echo "$(hostname): в node.env ДРУГОЙ пароль базы — ничего не тронуто" >&2; exit 1; }
    echo "$(hostname): node.env уже был, не тронут; $(grep "^APP_ROLE=" "$FILE")" >&2
else
    set -a; . /opt/april/cluster/.env; set +a
    [ "$NODE_ID" = "$NODE" ] || { echo "$(hostname): это узел $NODE_ID, а не $NODE — ничего не тронуто" >&2; exit 1; }
    owner="$(sed -n "s/^GHCR_OWNER=//p" /opt/april/back/.env | tr -d "\"\r" | head -1)"
    pass="${incoming:-$(openssl rand -hex 24)}"
    {
        echo "# Своё у узла. Создан make-env.sh $(date +%F)."
        echo "NODE_ID=$NODE_ID"; echo "WG_IP=$WG_IP"; echo "GHCR_OWNER=$owner"
        echo "# standby — кроны и очереди стоят (до переезда); active — рабочий узел"
        echo "APP_ROLE=standby"
        echo "# соединений: 12 приложений × 3 узла × 9 = 324 при пределе базы 500"
        echo "HA_DATABASE_URL=mysql://april_app:$pass@mysql-router:6446/online?connection_limit=9&pool_timeout=20"
        echo "HA_REDIS_PASSWORD=$REDIS_PASSWORD"
        echo "GOTENBERG_REPLICAS=2"
        echo "# Общий журнал приложений на сервере мониторинга; без него журнал остаётся на узле (infra/ha/README.md)"
        echo "#HA_CLICKHOUSE_URL=http://april_logs:<пароль>@10.10.0.10:8123/logs"
        echo "# Откуда админка читает метрики (страница «Нагрузка на Битрикс»): Prometheus сервера мониторинга"
        echo "#HA_PROMETHEUS_URL=http://10.10.0.10:9090"
    } > "$FILE.new"
    chmod 600 "$FILE.new"; mv "$FILE.new" "$FILE"
    echo "$(hostname): создан node.env, узел $NODE_ID, APP_ROLE=standby" >&2
fi'

# ---------- на первом узле: пользователь приложений в базе, через Router — на главную базу ----------
DB_USER='set -euo pipefail; set -a; . /opt/april/cluster/.env; set +a
pass="$(sed -nE "s#^HA_DATABASE_URL=mysql://april_app:([^@]+)@.*#\1#p" /opt/april/back/node.env)"; [ -n "$pass" ]
docker run --rm -i --network april -e MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql:8.4 mysql -h mysql-router -P 6446 -uroot <<SQL
CREATE USER IF NOT EXISTS april_app@"%" IDENTIFIED BY "$pass";
ALTER USER april_app@"%" IDENTIFIED BY "$pass";
GRANT ALL PRIVILEGES ON online.* TO april_app@"%";
GRANT SELECT ON performance_schema.replication_group_members TO april_app@"%";
SQL
echo "пользователь базы april_app готов"'
PASSWORD_OF="sed -nE 's#^HA_DATABASE_URL=mysql://april_app:([^@]+)@.*#\1#p' /opt/april/back/node.env"

node_env() { on "$1" "bash -c $(printf '%q' "$NODE_ENV_SCRIPT") node-env $2"; }

echo "== настройки прода из ночной копии на $SOURCE"
for pair in "$@"; do
    on "$SOURCE" "bash -c $(printf '%q' "$EXPORT")" | on "${pair%%:*}" "bash -c $(printf '%q' "$IMPORT")"
done
echo "== node.env и пользователь базы"
FIRST="${1%%:*}"
node_env "$FIRST" "${1##*:}" </dev/null
on "$FIRST" "bash -c $(printf '%q' "$DB_USER")"
shift
for pair in "$@"; do
    on "$FIRST" "$PASSWORD_OF" | node_env "${pair%%:*}" "${pair##*:}"
done
echo "== готово"
