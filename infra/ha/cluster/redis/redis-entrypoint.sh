#!/bin/sh
# Redis узла. Первый запуск: узел с адресом REDIS_INITIAL_PRIMARY — главный,
# остальные — его реплики. Дальше роли меняет Sentinel и сам переписывает
# replicaof в конфиге, поэтому конфиг создаётся только один раз и живёт в томе.
set -eu
CONF=/data/redis.conf
if [ ! -f "$CONF" ]; then
    {
        # только адрес WireGuard и localhost: в сети хоста 0.0.0.0 открыл бы Redis в интернет
        echo "bind $WG_IP 127.0.0.1"
        echo "port 6379"
        echo "dir /data"
        echo "requirepass $REDIS_PASSWORD"
        echo "masterauth $REDIS_PASSWORD"
        # данные переживают перезапуск: журнал команд раз в секунду
        echo "appendonly yes"
        echo "appendfsync everysec"
        # адрес, который узел сообщает соседям и Sentinel (а не адрес контейнера)
        echo "replica-announce-ip $WG_IP"
        if [ "$WG_IP" != "$REDIS_INITIAL_PRIMARY" ]; then
            echo "replicaof $REDIS_INITIAL_PRIMARY 6379"
        fi
    } > "$CONF"
fi
exec redis-server "$CONF"
