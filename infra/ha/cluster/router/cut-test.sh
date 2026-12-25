#!/usr/bin/env bash
# Проверка самолечения Router (health.sh) на узле: отрезать Router этого узла от главного узла
# базы и смотреть, что происходит с портом записи 6446. Остальной узел не трогается: MySQL,
# репликация и соседи продолжают работать; без базы остаются только приложения этого узла.
#
#   ./router/cut-test.sh [секунд обрыва=150] [секунд наблюдения после=90] [адрес главного=10.10.0.2]
#
# Что ждём: обрыв дольше минуты — Router перезапускается раз в минуту, порт открывается в ту же
# секунду, как вернулась связь; обрыв 15 с — перезапуска нет. Сторожа на время проверки увидят
# узел неготовым. Правило iptables снимается и при прерывании скрипта.
set -u
CUT="${1:-150}"; WATCH="${2:-90}"; PRIMARY="${3:-10.10.0.2}"
C=cluster-mysql-router-1

port() { docker exec "$C" timeout 2 bash -c '</dev/tcp/127.0.0.1/6446' 2>/dev/null && echo открыт || echo ЗАКРЫТ; }
restarts() { docker inspect -f '{{.RestartCount}}' "$C"; }
health() { docker inspect -f '{{.State.Health.Status}}' "$C"; }

IP=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$C")
R0=$(restarts)
RULE=(-s "$IP" -d "$PRIMARY" -p tcp --dport 3306 -j DROP)
cleanup() { iptables -D DOCKER-USER "${RULE[@]}" 2>/dev/null; }
trap cleanup EXIT

echo "== $(hostname): Router $IP, порт записи $(port)"
iptables -I DOCKER-USER 1 "${RULE[@]}"
T0=$(date +%s)
echo "$(date -u +%T) связь с $PRIMARY:3306 перекрыта на $CUT с"

prev=""; restored=0
while :; do
    t=$(($(date +%s) - T0))
    if [ "$restored" = 0 ] && [ "$t" -ge "$CUT" ]; then
        cleanup; restored=1
        echo "$(date -u +%T) [+${t} с] связь возвращена"
    fi
    [ "$t" -ge $((CUT + WATCH)) ] && break
    now="$(port), перезапусков $(($(restarts) - R0)), $(health)"
    if [ "$now" != "$prev" ]; then echo "$(date -u +%T) [+${t} с] порт записи $now"; prev="$now"; fi
    sleep 2
done

echo "== итог: порт $(port), $(health), перезапусков за проверку $(($(restarts) - R0))"
docker exec "$C" sh -c 'tail -5 /router/log/self-heal.log 2>/dev/null'
