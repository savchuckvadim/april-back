#!/usr/bin/env bash
# Сменить роль Alfacentr на узле и пересоздать его бэк. Запускается с рабочей машины.
#
#   infra/ha/alfa/role.sh <ssh-хост узла> <active|standby>
#
# standby — приложение отвечает на запросы, кроны и очереди стоят; active — обычная работа.
# ВАЖНО: бэк Alfacentr на старом сервере и узлы не должны быть active одновременно — у них разные Redis,
# замков друг друга они не видят, возможны одинаковые номера договоров. Сначала остановить старый бэк.
# Узлы переводят по одному, начиная с того, где нет ни главной базы, ни главного Redis: первый поднялся
# и отвечает — тогда остальные. Скрипт ждёт healthy и завершается с ошибкой, если бэк не поднялся.
set -euo pipefail

[ $# -eq 2 ] || { sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'; exit 1; }
HOST="$1"; ROLE="$2"
HERE="$(cd "$(dirname "$0")" && pwd)"
case "$ROLE" in active | standby) ;; *) echo 'роль — active или standby' >&2; exit 1 ;; esac
echo "== $HOST → $ROLE ($(date +%T))"
ssh -o BatchMode=yes -o ConnectTimeout=20 -o ServerAliveInterval=30 "$HOST" "bash -s -- $ROLE" <"$HERE/role.node.sh"
