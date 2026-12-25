#!/usr/bin/env bash
# Слежка за дорогой между двумя узлами: ping раз в секунду. Три потери подряд — обрыв: в журнал пишется
# начало, трассировка в этот момент и длительность. Нужна для обращения к хостеру: видно, где теряется связь.
# Запускать на узле (не на сервере мониторинга: он видит только свои дороги), отдельной службой, на обоих концах:
#
#   systemd-run --collect --unit=link-watch <путь>/link-watch.sh 24 узел3=<публичный адрес> узел3-wg=10.10.0.3
#
# Первый аргумент — сколько часов следить. Журнал — /var/log/april-link-watch.log, время UTC.
set -uo pipefail
export LC_ALL=C TZ=UTC

HOURS="${1:-}"
[[ "$HOURS" =~ ^[0-9]+$ ]] && [ $# -ge 2 ] || { sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 1; }
shift
LOG="${LINK_WATCH_LOG:-/var/log/april-link-watch.log}"
END=$(($(date +%s) + HOURS * 3600))
say() { echo "$(date +%FT%TZ) $*" >>"$LOG"; }

watch() {
    local name="$1" address="$2" lost=0 total=0 since='' down=no
    while [ "$(date +%s)" -lt "$END" ]; do
        if ping -n -c 1 -W 1 "$address" >/dev/null 2>&1; then
            [ "$down" = no ] || say "$name: связь вернулась, обрыв $(($(date +%s) - since)) с"
            down=no lost=0
            sleep 1
            continue
        fi
        total=$((total + 1)) lost=$((lost + 1))
        [ "$lost" != 1 ] || since="$(date +%s)"
        if [ "$lost" = 3 ]; then
            down=yes
            say "$name: ОБРЫВ, потерь подряд 3"
            # В фоне: трассировка идёт около 10 с, проверки за это время не прерываются
            (route="$(mtr -n -r -c 8 -i 0.5 -G 1 "$address" 2>&1)"; say "$name: дорога во время обрыва"$'\n'"$route") &
        fi
    done
    say "$name: слежка закончена, всего потерь $total"
}

for target in "$@"; do
    name="${target%%=*}" address="${target#*=}"
    say "$name: слежка на $HOURS ч, дорога сейчас"$'\n'"$(mtr -n -r -c 8 -i 0.5 -G 1 "$address" 2>&1)"
    watch "$name" "$address" &
done
wait
