#!/bin/sh
# Sentinel узла. Конфиг создаётся один раз: дальше Sentinel сам записывает в него,
# кто сейчас главный и какие есть соседи.
set -eu
CONF=/data/sentinel.conf
if [ ! -f "$CONF" ]; then
    {
        echo "bind $WG_IP 127.0.0.1"
        echo "port 26379"
        echo "dir /data"
        echo "sentinel announce-ip $WG_IP"
        # объявлять главного мёртвым и менять его должны 2 из 3 сторожей
        echo "sentinel monitor april $REDIS_INITIAL_PRIMARY 6379 2"
        echo "sentinel auth-pass april $REDIS_PASSWORD"
        echo "sentinel down-after-milliseconds april 5000"
        echo "sentinel failover-timeout april 60000"
        echo "sentinel parallel-syncs april 1"
    } > "$CONF"
fi
exec redis-sentinel "$CONF"
