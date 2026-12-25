#!/usr/bin/env bash
# Нагрузка на один узел с сервера мониторинга. Только чтение (k6/common.js).
#
#   load-test.sh 2                     узел 2: 5 запросов/с, 30 секунд
#   load-test.sh 2 50 3m               50 запросов/с, 3 минуты
#   load-test.sh 2 steps 200           ступенями 10 → 200 запросов/с, до первых отказов
# Ход — в Grafana, дашборд «Нагрузочный тест». Итог — на экране и в /opt/april/monitoring/runs/.
# Одновременно идёт только один прогон. Остановить — Ctrl+C или load-test-stop.sh.
#
# Для пульта в каталоге runs: current.json — что идёт сейчас, <прогон>.json — итог числами,
# <прогон>.txt — то же, что на экране.
set -euo pipefail

fail() { echo "$*" >&2; exit 1; }

NODE="${1:-}"
HOME_DIR="${MONITORING_HOME:-/opt/april/monitoring}"
RUNS="$HOME_DIR/runs"
SCRIPTS="$(cd "$(dirname "$(readlink -f "$0")")/../k6" && pwd)"
GAP=3

[[ "$NODE" =~ ^[123]$ ]] || { sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'; exit 1; }
if [ "${2:-}" = steps ]; then
    KIND=steps RPS=null MAX_RPS="${3:-200}" HOLD=30
    [[ "$MAX_RPS" =~ ^[1-9][0-9]{1,2}$ ]] && [ "$MAX_RPS" -le 400 ] || fail "верхняя ступень — целое число от 10 до 400"
    STEPS="$(for step in 10 25 50 100 150 200 300 400; do [ "$step" -gt "$MAX_RPS" ] || echo "$step"; done | paste -sd,)"
    LABEL="steps_$MAX_RPS"
else
    KIND=steady RPS="${2:-5}" MAX_RPS=null STEPS="${2:-5}"
    [[ "$RPS" =~ ^[1-9][0-9]{0,2}$ ]] && [ "$RPS" -le 400 ] || fail "поток — целое число запросов в секунду, от 1 до 400"
    [[ "${3:-30s}" =~ ^([1-9][0-9]{0,3})([sm])$ ]] || fail "длительность — 30s или 3m"
    HOLD="${BASH_REMATCH[1]}"
    [ "${BASH_REMATCH[2]}" = s ] || HOLD=$((HOLD * 60))
    [ "$HOLD" -le 1800 ] || fail "длительность — не больше 30 минут"
    LABEL="${RPS}rps_${3:-30s}"
fi
COUNT="$(tr ',' '\n' <<<"$STEPS" | wc -l)"
DURATION=$((COUNT * HOLD + (COUNT - 1) * GAP))

[ -f "$HOME_DIR/nodes.env" ] || fail "нет $HOME_DIR/nodes.env — образец nodes.env.example"
. "$HOME_DIR/nodes.env"
ip_var="NODE${NODE}_IP"
NODE_IP="${!ip_var:-}"
[ -n "$NODE_IP" ] || fail "в nodes.env пуст $ip_var"
[ "$NODE_IP" != "${FORBIDDEN_IP:?в nodes.env не задан адрес действующего прода}" ] || fail "это адрес действующего прода — нагрузку на него не пускаю"

exec 9>/run/lock/april-load-test.lock
flock -n 9 || fail "другой прогон ещё идёт"

RUN="$(date +%Y-%m-%d_%H-%M-%S)_node${NODE}_${LABEL}"
STARTED="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
PARAMS="\"id\":\"$RUN\",\"nodeId\":$NODE,\"kind\":\"$KIND\",\"rps\":$RPS,\"maxRps\":$MAX_RPS,\"durationSec\":$DURATION,\"startedAt\":\"$STARTED\""
mkdir -p "$RUNS"
# Файлы для пульта появляются сразу целиком: запись рядом и переименование
put() { printf '%s\n' "$2" >"$RUNS/.$1.tmp" && mv "$RUNS/.$1.tmp" "$RUNS/$1"; }

OUT="$(mktemp -d)"
CODE=1
finish() {
    local steps='[]'
    [ ! -s "$OUT/steps.json" ] || steps="$(cat "$OUT/steps.json")"
    put "$RUN.json" "{$PARAMS,\"finishedAt\":\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\",\"exitCode\":$CODE,\"steps\":$steps}"
    rm -rf "$RUNS/current.json" "$OUT"
}
trap finish EXIT
# Остановка: сигнал получает k6, он подводит итог, а скрипт дожидается его и записывает результат
trap : INT TERM HUP
chown 12345:12345 "$OUT" # пользователь k6 в образе

put current.json "{$PARAMS}"
echo "узел $NODE, $LABEL; итог — $RUNS/$RUN.txt"
# testid — метка прогона: на дашборде его можно выбрать из списка
set +e
docker run --rm --name april-load-test --network monitoring_default --memory 1g --cpus 3 \
    -v "$SCRIPTS:/scripts:ro" -v "$OUT:/out" \
    -e NODE_IP="$NODE_IP" -e STEPS="$STEPS" -e HOLD="$HOLD" -e GAP="$GAP" \
    -e K6_PROMETHEUS_RW_SERVER_URL=http://prometheus:9090/api/v1/write \
    -e K6_PROMETHEUS_RW_TREND_STATS='p(50),p(95),p(99),max' \
    -e K6_PROMETHEUS_RW_STALE_MARKERS=true \
    mirror.gcr.io/grafana/k6:1.2.3 run --quiet --no-color -o experimental-prometheus-rw \
    --tag testid="$RUN" /scripts/load.js 2>&1 | (trap '' INT TERM HUP PIPE; exec tee "$RUNS/$RUN.txt")
CODE="${PIPESTATUS[0]}"
exit "$CODE"
