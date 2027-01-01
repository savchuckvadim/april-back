# Часть infra/ha/alfa/role.sh, которая выполняется на узле: bash -s -- <active|standby>
# Меняет одну строку APP_ROLE в корневом .env Alfacentr и пересоздаёт только его бэк. Секреты не печатает.
set -euo pipefail
umask 077
ROLE="$1"
case "$ROLE" in active | standby) ;; *) echo 'роль — active или standby' >&2; exit 2 ;; esac
cd /var/www/html/alfacentr
[ "$(grep -c '^APP_ROLE=' .env)" = 1 ] || { echo 'в корневом .env должна быть ровно одна строка APP_ROLE' >&2; exit 1; }
current="$(sed -n 's/^APP_ROLE=//p' .env)"
echo "роль была: $current"
[ "$current" = "$ROLE" ] || sed -i -E "s/^APP_ROLE=.*/APP_ROLE=$ROLE/" .env
docker compose config -q

started="$(date +%s)"
docker compose up -d --no-deps api-alfacentr 2>&1 | tail -n 3
state=''
for _ in $(seq 1 48); do
    state="$(docker inspect -f '{{.State.Status}}/{{if .State.Health}}{{.State.Health.Status}}{{end}}' nest-api-alfacentr 2>/dev/null || true)"
    [ "$state" != running/healthy ] || break
    sleep 5
done
echo "через $(($(date +%s) - started)) с: бэк $state"
sleep 2
echo "health: $(curl -s -m 10 http://127.0.0.1:8240/api/health | cut -c1-120); ready: $(curl -s -o /dev/null -m 10 -w '%{http_code}' http://127.0.0.1:8240/api/health/ready)"
echo 'журнал (роль, ошибки, предупреждения):'
docker logs nest-api-alfacentr 2>&1 | sed -E 's/\x1b\[[0-9;]*m//g' | grep -E 'AppRole|ERROR|WARN' | cut -c1-200 | tail -n 8 || true
echo "контейнеров $(docker ps -q | wc -l), unhealthy $(docker ps --filter health=unhealthy -q | wc -l)"
[ "$state" = running/healthy ]
