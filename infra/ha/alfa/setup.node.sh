# Часть infra/ha/alfa/setup.sh, которая выполняется на узле:
#   bash -s -- <каталог с присланными файлами> <sha бэка|none> <sha фронта|none>
# Секреты на экран не выводит. Ничего не запускает.
set -euo pipefail
umask 077
SRC="$1"; API_TAG="$2"; FRONT_TAG="$3"
D=/var/www/html/alfacentr
trap 'rm -rf "$SRC"' EXIT

install -d -m 755 /var/www/html "$D" "$D/apps" "$D/apps/back" "$D/apps/back/keys" "$D/apps/back/storage" "$D/logs"
if [ -f "$SRC/apps/back/.env" ]; then
    install -m 600 "$SRC/apps/back/.env" "$D/apps/back/.env"
    echo 'apps/back/.env обновлён'
else
    [ -s "$D/apps/back/.env" ] || { echo "на узле нет $D/apps/back/.env — передать файл вместо keep" >&2; exit 1; }
    echo 'apps/back/.env оставлен прежним'
fi
install -m 644 "$SRC/docker-compose.yml" "$D/docker-compose.yml"
install -m 644 "$SRC/docker-compose.ha.yml" "$D/docker-compose.ha.yml"
install -m 644 "$SRC/.compose-ref" "$D/.compose-ref"

if [ -f "$D/.env" ]; then
    echo "корневой .env уже есть — не трогаю (роль: $(sed -n 's/^APP_ROLE=//p' "$D/.env" | tail -n 1))"
else
    [[ "$API_TAG" =~ ^[0-9a-f]{40}$ ]] && [[ "$FRONT_TAG" =~ ^[0-9a-f]{40}$ ]] ||
        { echo 'корневого .env на узле ещё нет — для первого раза нужны sha образов бэка и фронта' >&2; exit 1; }
    node_no="$(sed -n 's/^NODE_ID=//p' /opt/april/back/node.env | tr -cd '0-9')"
    wg_ip="$(sed -n 's/^WG_IP=//p' /opt/april/back/node.env | tr -cd '0-9.')"
    [ -n "$node_no" ] && [ -n "$wg_ip" ] || { echo 'в /opt/april/back/node.env нет NODE_ID или WG_IP' >&2; exit 1; }
    redis_password="$(set -a; . /opt/april/cluster/.env; printf '%s' "${REDIS_PASSWORD:-}")"
    [ -n "$redis_password" ] || { echo 'в /opt/april/cluster/.env нет REDIS_PASSWORD' >&2; exit 1; }
    case "$redis_password" in *"'"*) echo 'в пароле Redis одинарная кавычка — корневой .env так не записать' >&2; exit 1 ;; esac
    {
        echo '# Узел отказоустойчивой схемы April. Создан infra/ha/alfa/setup.sh; роль меняет infra/ha/alfa/role.sh,'
        echo '# версии образов — выкладка (infra/ha/node/deploy-alfa.sh).'
        echo 'COMPOSE_FILE=docker-compose.yml:docker-compose.ha.yml'
        echo "NODE_ID=node$node_no"
        echo "WG_IP=$wg_ip"
        echo 'APP_ROLE=standby'
        printf "HA_REDIS_PASSWORD='%s'\n" "$redis_password"
        echo 'PORT_API_ALFA=8240'
        echo 'PORT_ALFA=5040'
        echo '# своего Redis на узле нет, но compose подставляет порт при чтении файла'
        echo 'ALFA_REDIS_PORT=6379'
        echo "API_TAG=$API_TAG"
        echo "FRONT_TAG=$FRONT_TAG"
    } >"$D/.env"
    chmod 600 "$D/.env"
    echo "корневой .env создан: узел node$node_no, роль standby"
fi

cd "$D"
docker compose config -q
echo "compose читается; сервисы: $(docker compose config --services | sort | tr '\n' ' ')"
echo "образы: $(docker compose config --images | sed -E 's|ghcr.io/[^/]+/||; s|:([0-9a-f]{8})[0-9a-f]{32}|:\1|' | sort | tr '\n' ' ')"
echo "отпечаток compose (его ждёт выкладка): $(cat docker-compose.yml docker-compose.ha.yml | sha256sum | cut -c1-64)"
docker compose config --format json | python3 -c '
import json, sys
config = json.load(sys.stdin)["services"]
ports = sorted("%s:%s" % ("wg" if p.get("host_ip", "").startswith("10.10.") else p.get("host_ip", ""), p.get("published"))
               for s in config.values() for p in s.get("ports", []))
env = config["api-alfacentr"]["environment"]
print("порты:", "; ".join(ports))
print("бэк: роль", env.get("APP_ROLE"), "| узел", env.get("NODE_ID"), "| приставка ключей", env.get("REDIS_KEY_PREFIX"),
      "| кроны один раз на кластер:", env.get("CRON_ONCE_PER_CLUSTER"), "| sentinel задан:", bool(env.get("REDIS_SENTINELS")),
      "| пароль Redis задан:", bool(env.get("REDIS_PASSWORD")))
'
