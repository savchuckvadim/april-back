# shellcheck shell=bash disable=SC2016,SC2154
# Числа о сервере для мониторинга: node/metrics.sh на заглушках ping, ip и проверки безопасности
new_sim
M="$SIM/metrics"; mkdir -p "$M/bin" "$M/node" "$M/root/etc/april" "$M/root/sys/class/net/eth7/statistics"
cp "$HERE/../../node/metrics.sh" "$M/node/"
echo 'node=2 role=full' | tr ' ' '\n' > "$M/root/etc/april/node"
echo 5000 > "$M/root/sys/class/net/eth7/statistics/tx_bytes"; echo 700 > "$M/root/sys/class/net/eth7/statistics/rx_bytes"
echo 'echo "1.1.1.1 via 192.0.2.1 dev eth7 src 192.0.2.5"' > "$M/bin/ip"
# Сосед отвечает, если нет файла silent-<адрес>; без ответа ping выходит сразу — как при пропавшей сети
printf '%s\n' 'for last; do :; done' 'echo "$last" >> "$PINGS"' '[ ! -e "$(dirname "$PINGS")/silent-$last" ]' > "$M/bin/ping"
printf '%s\n' "printf 'ok\\tПервый\\t\\nfail\\tПорты \"лишние\"\\tподробности с адресом\\n'; exit 1" > "$M/node/security.sh"
echo 'exec "$REAL_SLEEP" "$@"' > "$M/bin/sleep" # секунды здесь настоящие: считается длительность обрыва
for f in ip ping sleep; do sed -i '1i #!/usr/bin/env bash' "$M/bin/$f"; chmod +x "$M/bin/$f"; done
metrics() { # <секунд> — отработать столько шагов
    RC=0; : > "$M/pings"
    PINGS="$M/pings" METRICS_ROOT="$M/root" METRICS_STEPS="$1" PATH="$M/bin:$PATH" bash "$M/node/metrics.sh" run 2>"$SIM/stderr" || RC=$?
    OUT=$(cat "$M/root/var/lib/april/metrics/"*.prom)
}
has() { grep -qxF -- "$1" <<<"$OUT"; }

metrics 1
check_that 'проверяются только соседи, не сам узел' test "$RC:$(sort -u "$M/pings" | tr '\n' ' ')" = '0:10.10.0.1 10.10.0.3 '
check_that 'сосед отвечает — связь есть' has 'april_link_up{peer="node1"} 1'
check_that 'обрывов не было — счётчик с нуля, а не пусто' has 'april_link_breaks_total{peer="node3"} 0'
check_that 'трафик берётся с внешнего интерфейса' has 'april_net_sent_bytes_total 5000'
check_that 'невыполненный пункт безопасности назван, кавычки не ломают формат' has 'april_security_failed{item="Порты лишние"} 1'
check_that 'число невыполненных пунктов' has 'april_security_failed_count 1'
check_that 'подробности проверки в числа не попадают' test "$(grep -c 'адресом' <<<"$OUT")" = 0
check_that 'недописанных файлов не остаётся' test "$(ls "$M/root/var/lib/april/metrics" | tr '\n' ' ')" = 'security.prom server.prom '

: > "$M/silent-10.10.0.3"
metrics 2
check_that 'две потери подряд — ещё не обрыв' has 'april_link_up{peer="node3"} 1'
metrics 5
check_that 'три потери подряд — обрыв' has 'april_link_up{peer="node3"} 0'
check_that 'один обрыв считается один раз' has 'april_link_breaks_total{peer="node3"} 1'
check_that 'второй сосед при этом на связи' has 'april_link_up{peer="node1"} 1'
broken=$(sed -n 's/^april_link_broken_seconds_total{peer="node3"} //p' <<<"$OUT")
check_that 'секунды идущего обрыва уже считаются' test "${broken:-0}" -ge 3

("$REAL_SLEEP" 4.5; rm "$M/silent-10.10.0.3") &
metrics 7; wait
broken=$(sed -n 's/^april_link_broken_seconds_total{peer="node3"} //p' <<<"$OUT")
check_that 'связь вернулась: обрыв закрыт, секунды сохранились' \
    test "$(has 'april_link_up{peer="node3"} 1' && echo up):$([ "${broken:-0}" -ge 3 ] && [ "$broken" -le 7 ] && echo kept)" = up:kept

echo 'exit 1' > "$M/node/security.sh"; before=$(cat "$M/root/var/lib/april/metrics/security.prom")
metrics 1
check_that 'проверка безопасности не выполнилась — прежний итог и прежнее время' \
    test "$(cat "$M/root/var/lib/april/metrics/security.prom")" = "$before"
printf 'node=10\nrole=monitor\n' > "$M/root/etc/april/node"
metrics 1
check_that 'сервер мониторинга: соседей не проверяет, трафик пишет' \
    test "$(grep -c april_link <<<"$OUT"):$(wc -c < "$M/pings" | tr -d ' '):$(has 'april_net_sent_bytes_total 5000' && echo net)" = 0:0:net
