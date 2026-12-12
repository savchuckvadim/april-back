#!/bin/sh
# Непрерывный архив binlog: mysqlbinlog в режиме «реплики» тянет журнал изменений с узла кластера
# и складывает файлы как есть (--raw). Журнал любого узла содержит все транзакции группы,
# поэтому достаточно одного источника; умер источник — перезапустить на другом узле (BINLOG_SOURCE).
set -eu
mkdir -p /backup/binlog
cd /backup/binlog
first=$(mysql -ubackup -h"$SOURCE" -N -s -e "SHOW BINARY LOGS" | head -1 | cut -f1)
echo "архив binlog с $SOURCE, начиная с $first"
exec mysqlbinlog --read-from-remote-server --host="$SOURCE" --user=backup --raw --stop-never \
    --connection-server-id=900 --result-file=/backup/binlog/ "$first"
