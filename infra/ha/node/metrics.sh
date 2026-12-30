#!/usr/bin/env bash
# Числа о самом сервере, которых не видят готовые сборщики (node-exporter в контейнере видит только свою сеть):
#   связь с соседними узлами по закрытой сети — ping раз в секунду, три потери подряд — обрыв;
#   сколько байт ушло наружу и пришло; итог проверки безопасности (security.sh check) раз в час.
#
#   metrics.sh install   поставить службу april-metrics или обновить её (от root, повтор безопасен)
#   metrics.sh run       сама служба
#
# Портов не открывает: пишет *.prom в /var/lib/april/metrics, их отдаёт node-exporter (textfile).
# Графики — Grafana, «Связь» и «Узлы»; тревоги — monitoring/alerting/server-rules.yml.
set -uo pipefail
export LC_ALL=C

HERE="$(cd "$(dirname "$0")" && pwd)"
R="${METRICS_ROOT:-}" # только для тестов: корень вместо /
DIR="$R/var/lib/april/metrics"
WRITE_EVERY="${METRICS_WRITE_EVERY:-10}"         # раз в сколько секунд обновлять файл
SECURITY_EVERY="${METRICS_SECURITY_EVERY:-3600}" # раз в сколько секунд проверять безопасность
STEPS="${METRICS_STEPS:-0}"                      # только для тестов: остановиться после стольких секунд

die() { printf 'ОШИБКА: %s\n' "$*" >&2; exit 1; }

# Соседи — остальные узлы. Сервер мониторинга за узлами следит сам (blackbox), голосующий — такой же узел
neighbours() {
    local own
    own=$(sed -n 's/^node=//p' "$R/etc/april/node" 2>/dev/null | head -n 1)
    case "$own" in
        [1-3]) printf '%s\n' 1 2 3 | grep -v "^$own\$" ;;
        *) : ;;
    esac
}
ext_if() { ip -4 route get 1.1.1.1 2>/dev/null | awk '{ for (i = 1; i < NF; i++) if ($i == "dev") { print $(i + 1); exit } }'; }

publish() { # <имя файла>, содержимое — со stdin; целиком или никак: сборщик не увидит половину файла
    cat > "$DIR/$1.tmp" && chmod 644 "$DIR/$1.tmp" && mv -f "$DIR/$1.tmp" "$DIR/$1.prom"
}

# ---------- связь ----------
declare -A LOST=() SINCE=() BROKEN=() BREAKS=() BEFORE=()
answered() { # <номер соседа>
    if [ "${BROKEN[$1]}" = 1 ]; then BEFORE[$1]=$((BEFORE[$1] + EPOCHSECONDS - SINCE[$1])); fi
    LOST[$1]=0 BROKEN[$1]=0
}
silent() { # <номер соседа>
    LOST[$1]=$((LOST[$1] + 1))
    if [ "${LOST[$1]}" = 1 ]; then SINCE[$1]=$EPOCHSECONDS; fi
    if [ "${LOST[$1]}" = 3 ]; then BROKEN[$1]=1 BREAKS[$1]=$((BREAKS[$1] + 1)); fi
}
seconds_broken() { # <номер соседа>: всего за время работы службы, вместе с идущим обрывом
    if [ "${BROKEN[$1]}" = 1 ]; then echo $((BEFORE[$1] + EPOCHSECONDS - SINCE[$1])); else echo "${BEFORE[$1]}"; fi
}

write_server() { # <соседи…>
    local dev peer
    {
        dev=$(ext_if)
        if [ -n "$dev" ] && [ -r "$R/sys/class/net/$dev/statistics/tx_bytes" ]; then
            printf '# TYPE april_net_sent_bytes_total counter\napril_net_sent_bytes_total %s\n' "$(cat "$R/sys/class/net/$dev/statistics/tx_bytes")"
            printf '# TYPE april_net_received_bytes_total counter\napril_net_received_bytes_total %s\n' "$(cat "$R/sys/class/net/$dev/statistics/rx_bytes")"
        fi
        [ $# -gt 0 ] || return 0
        echo '# TYPE april_link_up gauge'
        for peer in "$@"; do printf 'april_link_up{peer="node%s"} %s\n' "$peer" $((1 - BROKEN[$peer])); done
        echo '# TYPE april_link_breaks_total counter'
        for peer in "$@"; do printf 'april_link_breaks_total{peer="node%s"} %s\n' "$peer" "${BREAKS[$peer]}"; done
        echo '# TYPE april_link_broken_seconds_total counter'
        for peer in "$@"; do printf 'april_link_broken_seconds_total{peer="node%s"} %s\n' "$peer" "$(seconds_broken "$peer")"; done
    } | publish server
}

# ---------- безопасность ----------
write_security() {
    local rows
    rows=$(bash "$HERE/security.sh" check --tsv </dev/null 2>/dev/null)
    # Проверка не выполнилась — файл не трогаем: устаревшее время проверки видит тревога
    [ -n "$rows" ] || return 0
    {
        echo '# TYPE april_security_failed gauge'
        awk -F'\t' '$1 == "fail" { gsub(/["\\]/, "", $2); printf "april_security_failed{item=\"%s\"} 1\n", $2 }' <<<"$rows"
        echo '# TYPE april_security_failed_count gauge'
        printf 'april_security_failed_count %s\n' "$(grep -c $'^fail\t' <<<"$rows")"
        printf '# TYPE april_security_checked_seconds gauge\napril_security_checked_seconds %s\n' "$EPOCHSECONDS"
    } | publish security
}

run() {
    local peers=() peer pids=() i step=0 tick security_at=0
    mapfile -t peers < <(neighbours)
    mkdir -p "$DIR" || die "нет каталога $DIR"
    chmod 755 "$R/var/lib/april" "$DIR"
    for peer in ${peers[@]+"${peers[@]}"}; do LOST[$peer]=0 SINCE[$peer]=0 BROKEN[$peer]=0 BREAKS[$peer]=0 BEFORE[$peer]=0; done
    while :; do
        # Шаг — секунда вместе с проверкой: и когда сосед молчит, и когда сети нет вовсе и ping выходит сразу
        sleep 1 & tick=$!
        pids=()
        for peer in ${peers[@]+"${peers[@]}"}; do
            ping -n -q -c 1 -W 1 "10.10.0.$peer" >/dev/null 2>&1 & pids+=($!)
        done
        for i in ${pids[@]+"${!pids[@]}"}; do
            if wait "${pids[i]}"; then answered "${peers[i]}"; else silent "${peers[i]}"; fi
        done
        if [ $((step % WRITE_EVERY)) = 0 ]; then write_server ${peers[@]+"${peers[@]}"}; fi
        if [ "$EPOCHSECONDS" -ge "$security_at" ]; then
            security_at=$((EPOCHSECONDS + SECURITY_EVERY))
            write_security &
        fi
        wait "$tick"
        step=$((step + 1))
        if [ "$STEPS" != 0 ] && [ "$step" -ge "$STEPS" ]; then
            write_server ${peers[@]+"${peers[@]}"}
            wait
            return 0
        fi
    done
}

install_service() {
    [ "$(id -u)" = 0 ] || die 'запускать от root'
    cat > /etc/systemd/system/april-metrics.service <<UNIT
[Unit]
Description=April: связь с соседями, трафик и безопасность сервера — числа для мониторинга
After=network-online.target
Wants=network-online.target
[Service]
ExecStart=/usr/bin/env bash $HERE/metrics.sh run
Restart=always
RestartSec=5
Nice=10
[Install]
WantedBy=multi-user.target
UNIT
    systemctl daemon-reload
    systemctl enable --quiet april-metrics
    systemctl restart april-metrics
    local since=$EPOCHSECONDS _
    for _ in $(seq 1 30); do
        sleep 1
        if [ -n "$(find "$DIR" -name server.prom -newermt "@$since" 2>/dev/null)" ]; then
            echo 'да   служба april-metrics работает, числа пишутся'
            return 0
        fi
    done
    die 'служба не пишет числа: journalctl -u april-metrics -n 20'
}

case "${1:-}" in
    run) run ;;
    install) install_service ;;
    *) echo 'использование: metrics.sh install | run' >&2; exit 2 ;;
esac
