#!/usr/bin/env bash
# Запустить прогон отдельной службой systemd: он дойдёт до конца, даже если запустивший ушёл
# (перезапустился пульт, оборвался ssh). Аргументы — как у load-test.sh. Так нагрузку запускает пульт.
set -uo pipefail

UNIT=april-load-test
! systemctl is-active --quiet "$UNIT" || { echo "другой прогон ещё идёт" >&2; exit 1; }
SINCE="$(date +%s)"
systemd-run --quiet --collect --wait --unit="$UNIT" -- "$(dirname "$(readlink -f "$0")")/load-test.sh" "$@"
CODE=$?
# Почему не вышло — последние строки самого прогона (без служебных строк systemd) тому, кто запустил
[ "$CODE" = 0 ] || journalctl "_SYSTEMD_UNIT=$UNIT.service" --since "@$SINCE" -n 5 -o cat --no-pager >&2
exit "$CODE"
