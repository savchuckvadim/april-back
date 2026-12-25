#!/usr/bin/env bash
# Нагрузка на один узел с сервера мониторинга. Только чтение (k6/common.js).
#
#   load-test.sh 2                     узел 2: 5 запросов/с, 30 секунд
#   load-test.sh 2 50 3m               50 запросов/с, 3 минуты
#   load-test.sh 2 steps 200           ступенями 10 → 200 запросов/с, до первых отказов
# Ход — в Grafana, дашборд «Нагрузочный тест». Итог — на экране и в /opt/april/monitoring/runs/.
# Одновременно идёт только один прогон. Остановить — Ctrl+C.
set -euo pipefail

NODE="${1:-}"
RATE="${2:-5}"
DURATION="${3:-30s}"
HOME_DIR="${MONITORING_HOME:-/opt/april/monitoring}"
SCRIPTS="$(cd "$(dirname "$0")/../k6" && pwd)"

[[ "$NODE" =~ ^[123]$ ]] || { sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'; exit 1; }
SCRIPT=nodes.js
LABEL="${RATE}rps_${DURATION}"
K6_ENV=(-e "RATE=$RATE" -e "DURATION=$DURATION")
if [ "$RATE" = steps ]; then
    MAX_RATE="${3:-200}"
    [[ "$MAX_RATE" =~ ^[0-9]+$ ]] || { echo "верхняя ступень — целое число" >&2; exit 1; }
    SCRIPT=steps.js
    LABEL="steps_${MAX_RATE}"
    K6_ENV=(-e "MAX_RATE=$MAX_RATE")
elif ! [[ "$RATE" =~ ^[0-9]+$ && "$DURATION" =~ ^[0-9]+[sm]$ ]]; then
    echo "поток — целое число, длительность — 30s или 3m" >&2; exit 1
fi
[ -f "$HOME_DIR/nodes.env" ] || { echo "нет $HOME_DIR/nodes.env — образец nodes.env.example" >&2; exit 1; }
. "$HOME_DIR/nodes.env"
ip_var="NODE${NODE}_IP"
NODE_IP="${!ip_var:-}"
[ -n "$NODE_IP" ] || { echo "в nodes.env пуст $ip_var" >&2; exit 1; }
[ "$NODE_IP" != "${FORBIDDEN_IP:?в nodes.env не задан адрес действующего прода}" ] || { echo "это адрес действующего прода — нагрузку на него не пускаю" >&2; exit 1; }

exec 9>/run/lock/april-load-test.lock
flock -n 9 || { echo "другой прогон ещё идёт" >&2; exit 1; }

RUN="$(date +%Y-%m-%d_%H-%M-%S)_node${NODE}_${LABEL}"
mkdir -p "$HOME_DIR/runs"
echo "узел $NODE, $LABEL; итог — $HOME_DIR/runs/$RUN.txt"
# testid — метка прогона: на дашборде его можно выбрать из списка
docker run --rm --name april-load-test --network monitoring_default --memory 1g --cpus 3 \
    -v "$SCRIPTS:/scripts:ro" \
    -e NODE_IP="$NODE_IP" "${K6_ENV[@]}" \
    -e K6_PROMETHEUS_RW_SERVER_URL=http://prometheus:9090/api/v1/write \
    -e K6_PROMETHEUS_RW_TREND_STATS='p(50),p(95),p(99),max' \
    -e K6_PROMETHEUS_RW_STALE_MARKERS=true \
    mirror.gcr.io/grafana/k6:1.2.3 run --quiet --no-color -o experimental-prometheus-rw \
    --tag testid="$RUN" "/scripts/$SCRIPT" 2>&1 | tee "$HOME_DIR/runs/$RUN.txt"
