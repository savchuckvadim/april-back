#!/usr/bin/env bash
# Нагрузка на один узел с сервера мониторинга. Только чтение (k6/common.js).
#
#   load-test.sh 2                     узел 2: 5 запросов/с, 30 секунд
#   load-test.sh 2 50 3m               50 запросов/с, 3 минуты
#   load-test.sh 2 steps 200           ступенями 10 → 200 запросов/с, до первых отказов
#   load-test.sh 2 custom unit=users steps=10,100,1000 hold=30 pause=1      всё своё; что можно задать:
#       unit=rps|users       запросов в секунду или посетителей одновременно
#       steps=10,50,100      до 10 ступеней по возрастанию; до 1000 запросов/с, до 2000 посетителей
#       hold=30              секунд на ступень, 10–600; весь прогон — не дольше 30 минут
#       pause=1              users: пауза посетителя между запросами, 0–60 секунд; 0 — без пауз
#       pages=settings,ready что запрашивать: settings, badges, questionnaires, ready, report; без параметра — всё
#       p95=2000|off         остановиться, если 95 % ответов медленнее, мс (100–10000)
#       refused=2|off        остановиться, если отказов больше, % (1–100)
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
GAP=5
MAX_TOTAL=1800
UNIT=rps STEPS=5 HOLD=30 PAUSE=0 STOP_P95=2000 STOP_REFUSED=2
ALL_PAGES=settings,badges,questionnaires,ready,report PAGES="$ALL_PAGES"

# Целое число в пределах: whole <значение> <от> <до>
whole() { [[ "$1" =~ ^(0|[1-9][0-9]{0,4})$ ]] && [ "$1" -ge "$2" ] && [ "$1" -le "$3" ]; }

read_custom() {
    local pair value step last=0 max page
    for pair in "$@"; do
        value="${pair#*=}"
        case "$pair" in
            unit=rps | unit=users) UNIT="$value" ;;
            steps=*) STEPS="$value" ;;
            hold=*) HOLD="$value" ;;
            pause=*) PAUSE="$value" ;;
            pages=*) PAGES="$value" ;;
            p95=*) STOP_P95="$value" ;;
            refused=*) STOP_REFUSED="$value" ;;
            *) fail "не понимаю «$pair»" ;;
        esac
    done
    [ "$UNIT" = users ] && max=2000 || max=1000
    [[ "$STEPS" =~ ^[0-9]+(,[0-9]+){0,9}$ ]] || fail "ступени — от одной до десяти, числа через запятую"
    for step in ${STEPS//,/ }; do
        whole "$step" 1 "$max" || fail "ступень «$step»: нужно целое число от 1 до $max"
        [ "$step" -gt "$last" ] || fail "ступени должны идти по возрастанию"
        last="$step"
    done
    whole "$HOLD" 10 600 || fail "время на ступень — от 10 до 600 секунд"
    whole "$PAUSE" 0 60 || fail "пауза посетителя — от 0 до 60 секунд"
    [ "$STOP_P95" = off ] || whole "$STOP_P95" 100 10000 || fail "предел по времени — от 100 до 10000 мс или off"
    [ "$STOP_REFUSED" = off ] || whole "$STOP_REFUSED" 1 100 || fail "предел по отказам — от 1 до 100 % или off"
    [[ "$PAGES" =~ ^[a-z]+(,[a-z]+){0,4}$ ]] || fail "страницы — имена через запятую: $ALL_PAGES"
    for page in ${PAGES//,/ }; do [[ ",$ALL_PAGES," == *",$page,"* ]] || fail "нет страницы «$page». Есть: $ALL_PAGES"; done
}

[[ "$NODE" =~ ^[123]$ ]] || { sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//'; exit 1; }
case "${2:-}" in
    custom) read_custom "${@:3}" ;;
    steps)
        whole "${3:-200}" 10 400 || fail "верхняя ступень — целое число от 10 до 400"
        STEPS="$(for step in 10 25 50 100 150 200 300 400; do [ "$step" -gt "${3:-200}" ] || echo "$step"; done | paste -sd,)"
        ;;
    *)
        STEPS="${2:-5}"
        whole "$STEPS" 1 400 || fail "поток — целое число запросов в секунду, от 1 до 400"
        [[ "${3:-30s}" =~ ^([1-9][0-9]{0,3})([sm])$ ]] || fail "длительность — 30s или 3m"
        HOLD="${BASH_REMATCH[1]}"
        [ "${BASH_REMATCH[2]}" = s ] || HOLD=$((HOLD * 60))
        ;;
esac
COUNT="$(tr ',' '\n' <<<"$STEPS" | wc -l)"
DURATION=$((COUNT * HOLD + (COUNT - 1) * GAP))
[ "$DURATION" -le "$MAX_TOTAL" ] || fail "весь прогон — $((DURATION / 60)) мин, а можно не больше $((MAX_TOTAL / 60))"
LABEL="$UNIT-${STEPS//,/-}"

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
# Имя узла записываем в сам прогон: хостера под этим номером могут сменить, а история должна остаться верной
title_var="NODE${NODE}_TITLE"
TITLE="${!title_var:-узел $NODE}"
[[ "$TITLE" =~ ^[^\"\\]{1,40}$ ]] || fail "в nodes.env неверное имя $title_var"
number_or_null() { [ "$1" = off ] && echo null || echo "$1"; }
PARAMS="\"id\":\"$RUN\",\"nodeId\":$NODE,\"nodeTitle\":\"$TITLE\",\"unit\":\"$UNIT\",\"levels\":[$STEPS],\"holdSec\":$HOLD,\"pauseSec\":$PAUSE"
PARAMS+=",\"pages\":[\"${PAGES//,/\",\"}\"],\"stopP95Ms\":$(number_or_null "$STOP_P95"),\"stopRefusedPercent\":$(number_or_null "$STOP_REFUSED")"
PARAMS+=",\"durationSec\":$DURATION,\"startedAt\":\"$STARTED\""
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
docker run --rm --name april-load-test --network monitoring_default --memory 1500m --cpus 3 \
    -v "$SCRIPTS:/scripts:ro" -v "$OUT:/out" \
    -e NODE_IP="$NODE_IP" -e UNIT="$UNIT" -e STEPS="$STEPS" -e HOLD="$HOLD" -e GAP="$GAP" -e PAUSE="$PAUSE" \
    -e PAGES="$PAGES" -e STOP_P95="$STOP_P95" -e STOP_REFUSED="$STOP_REFUSED" \
    -e K6_PROMETHEUS_RW_SERVER_URL=http://prometheus:9090/api/v1/write \
    -e K6_PROMETHEUS_RW_TREND_STATS='p(50),p(95),p(99),max' \
    -e K6_PROMETHEUS_RW_STALE_MARKERS=true \
    mirror.gcr.io/grafana/k6:1.2.3 run --quiet --no-color -o experimental-prometheus-rw \
    --tag testid="$RUN" /scripts/load.js 2>&1 | (trap '' INT TERM HUP PIPE; exec tee "$RUNS/$RUN.txt")
CODE="${PIPESTATUS[0]}"
exit "$CODE"
