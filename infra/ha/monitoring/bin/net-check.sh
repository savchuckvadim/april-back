#!/usr/bin/env bash
# Разовый замер связи: раз в секунду соединение с каждой точкой, предел 3 с; в конце — таблица.
# Нужен, чтобы проверить новый сервер или хостера до установки. Постоянный замер — дашборд «Связь».
#
#   net-check.sh [минут] имя=адрес:порт …
#   net-check.sh 6 новый=203.0.113.7:22 ya=ya.ru:443
# В обратную сторону, с нового сервера, — с рабочей машины (файл не копируется, нужен только bash):
#   ssh <хост> bash -s -- 6 узел1=<адрес>:443 < infra/ha/monitoring/bin/net-check.sh
set -euo pipefail
export LC_ALL=C

MINUTES=1
if [[ "${1:-}" =~ ^[0-9]+$ ]]; then MINUTES="$1"; shift; fi
[ $# -gt 0 ] || { echo "использование: net-check.sh [минут] имя=адрес:порт …" >&2; exit 1; }
for target in "$@"; do
    [[ "$target" =~ ^[^=\ ]+=[A-Za-z0-9.-]+:[0-9]+$ ]] || { echo "непонятная цель «$target»: нужно имя=адрес:порт" >&2; exit 1; }
done

OUT="$(mktemp)"
trap 'rm -f "$OUT"' EXIT
END=$(( $(date +%s) + MINUTES * 60 ))

probe() {
    local name="$1" host="$2" port="$3" from to result
    while [ "$(date +%s)" -lt "$END" ]; do
        from=${EPOCHREALTIME/./}
        if timeout 3 bash -c 'exec 3<>"/dev/tcp/$1/$2"' _ "$host" "$port" 2>/dev/null; then result=ok; else result=fail; fi
        to=${EPOCHREALTIME/./}
        echo "$name $result $(( (to - from) / 1000 )) $(date +%T)" >> "$OUT"
        sleep 1
    done
}

echo "замер $MINUTES мин с $(hostname), точек: $#"
for target in "$@"; do
    address="${target#*=}"
    probe "${target%%=*}" "${address%:*}" "${address##*:}" &
done
wait

for target in "$@"; do
    name="${target%%=*}"
    awk -v t="$name" '$1 == t' "$OUT" | sort -k3n | awk -v t="$name" '
        { n++; if ($2 == "fail") f++; else v[++m] = $3 }
        END { printf "%s: попыток %d, сбоев %d, обычно %d мс, 95%% быстрее %d мс, хуже всего %d мс\n", t, n, f, v[int((m + 1) / 2)], v[int(m * 0.95)], v[m] }'
done
echo "сбои по времени:"
awk '$2 == "fail" { print "  " $4, $1; found = 1 } END { if (!found) print "  не было" }' "$OUT"
