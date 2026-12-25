#!/usr/bin/env bash
# Разложить фронт на узлы: /opt/april/front/{docker-compose.prod.yml, .env, apps/*/.env, node.env}.
# Запускается с рабочей машины, ничего не запускает на узле. Значения секретов на экран не выводятся
# и на рабочую машину не пишутся. Повторный запуск обновляет настройки — так и надо в день переезда.
#
#   infra/ha/front/setup.sh <репозиторий фронта> <хост с ночной копией> <ssh-хост>:<номер узла> […]
#   infra/ha/front/setup.sh ../front-next april-two april-two:2 april-one:1 april-three:3
#
# docker-compose.prod.yml берётся из origin/main фронта, настройки — из последней ночной копии прода.
# Дальше на узле: infra/ha/node/deploy-front.sh latest all
set -euo pipefail

[ $# -ge 3 ] || { sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'; exit 1; }
FRONT_REPO="$1"; SOURCE="$2"; shift 2
for pair in "$@"; do
    [[ "$pair" =~ ^[A-Za-z0-9._-]+:[1-9]$ ]] || { echo "ожидается <ssh-хост>:<номер узла 1–9>, получено «$pair»" >&2; exit 1; }
done
on() { local host="$1"; shift; ssh -o BatchMode=yes "$host" "$@"; }

EXPORT='set -euo pipefail; umask 077
export RESTIC_REPOSITORY=/var/lib/april-mirror/restic RESTIC_PASSWORD_FILE=/etc/april-mirror/restic-password
T=$(mktemp -d); trap "rm -rf $T" EXIT
restic dump latest --tag config /config.tar.gz | tar -xz -C "$T"
cd "$T/front"; [ -s .env ]; tar -c .env $(find apps -maxdepth 2 -name .env | sort)'

# Порты — те, что в infra/ha/nginx/sites/front.sites. node.env подключается последним и важнее .env прода
IMPORT='set -euo pipefail; umask 077
NODE="$1"; install -d -m 755 /opt/april/front /opt/april/front/logs; cd /opt/april/front
rm -rf .new; mkdir .new; trap "rm -rf /opt/april/front/.new" EXIT
tar -x --no-same-owner -C .new; [ -s .new/.env ] || { echo "$(hostname): настройки фронта не пришли — ничего не тронуто" >&2; exit 1; }
cp -a .new/. .; find .env apps -type f -exec chmod 600 {} +
cat > node.env <<ENV
# Своё у узла. Создан infra/ha/front/setup.sh $(date +%F); порты — как в infra/ha/nginx/sites/front.sites
WG_IP=10.10.0.$NODE
PORT_BITRIX=5030
PORT_EVENT_SALES=5031
PORT_KPI_SALES=5034
PORT_KONSTRUCTOR=5035
PORT_KPI_SERVICE=5037
PORT_EVENT_SERVICE=5038
PORT_ADMIN=5039
ENV
chown 1000:1000 logs
echo "$(hostname): фронт — настройки приложений: $(find apps -name .env -size +0 | wc -l), пустые: $(find apps -name .env -size 0 | tr "\n" " ")"'

git -C "$FRONT_REPO" fetch -q origin main
for pair in "$@"; do
    host="${pair%%:*}"
    on "$host" 'install -d -m 755 /opt/april/front'
    git -C "$FRONT_REPO" -c core.autocrlf=false archive origin/main docker-compose.prod.yml | on "$host" 'tar -x -C /opt/april/front'
    on "$SOURCE" "bash -c $(printf '%q' "$EXPORT")" | on "$host" "bash -c $(printf '%q' "$IMPORT") setup ${pair##*:}"
done
