# Голосующий узел в лаборатории: узел 3 — только MySQL и Sentinel, без Redis и приложений.
# Подключается из lab.sh (нужны его sql, sh_js, primary, others, start_writer, report и т. д.).
#
# Зачем он: кластер пишет, пока в строю 2 узла из 3. Третий узел может быть маленьким и дешёвым —
# держит копию базы и голос, но клиентов не обслуживает и главным быть не должен.
# На настоящих узлах это cluster/compose.voter.yml; порядок — README, раздел «Голосующий узел».

VOTER_NODE=3

weight() { sql "$1" "SELECT @@group_replication_member_weight"; }
set_primary() { sh_js "$(primary)" "dba.getCluster().setPrimaryInstance('$(ip "$1"):3306')" >/dev/null; }
set_weight() { sh_js "$(primary)" "dba.getCluster().setInstanceOption('$(ip "$1"):3306', 'memberWeight', $2)" >/dev/null; }
# Через Router пишем строку с номером $1; ответ — номер узла, который её принял (пусто — запись не прошла)
router_primary() {
    local host
    host=$(docker run --rm --network "$NET" mysql:8.4 mysql -u"$APP" -p"$APP_PW" -h"$ROUTER" -P6446 \
        --connect-timeout=2 -N -s -e "INSERT INTO lab.t VALUES($1, NOW(3), @@report_host); SELECT @@report_host" 2>/dev/null || true)
    [ -z "$host" ] || echo "${host: -1}"
}

# up-voter — только на чистую лабораторию: у обычной на узле 3 есть Redis и вес 50
voter_need_clean() {
    ! docker inspect "${P}-redis${VOTER_NODE}-1" >/dev/null 2>&1 \
        || { log "лаборатория уже поднята обычной (на узле $VOTER_NODE есть Redis) — сначала lab.sh down"; exit 1; }
}
need_voter() {
    local w; w=$(weight "$VOTER_NODE" || true)
    [ "$w" = 0 ] || { log "узел $VOTER_NODE не голосующий (вес «$w», нужен 0) — lab.sh down, затем lab.sh up-voter"; exit 1; }
    log "узел $VOTER_NODE — голосующий: вес в выборах главного 0 (у узлов 1 и 2 — $(weight 1) и $(weight 2)), Redis на нём нет"
}

# Падает главный под записью; главным обязан стать второй полный узел
voter_kill_primary() {
    local step=$1 p n
    p=$(primary); [ -n "$p" ] || { log "нет главного"; exit 1; }
    log "$step. главный — узел $p, падает (SIGKILL). Пишу 300 строк через Router"
    start_writer 300; sleep 5
    cmd_kill "$p"; sleep 10
    n=$(primary)
    if [ -z "$n" ] || [ "$n" = "$VOTER_NODE" ]; then log "ОШИБКА: новый главный — «${n:-никто}», а должен быть полный узел"; VOTER_FAILED=1
    else log "новый главный — узел $n (полный); голосующий остался репликой"; fi
    wait_writer
    cmd_start "$p"; wait_online "$p" || VOTER_FAILED=1
    report
}

cmd_test_voter() {
    local v=$VOTER_NODE p t n w
    need_voter
    VOTER_FAILED=
    [ "$(primary)" != "$v" ] || set_primary 1

    log "1. перезапуск голосующего узла: вес должен сохраниться"
    cmd_stop "$v"; cmd_start "$v"; wait_healthy "$(c "$v")"; wait_online "$v" || VOTER_FAILED=1
    w=$(weight "$v" || true)
    if [ "$w" = 0 ]; then log "вес после перезапуска — 0"; else log "ОШИБКА: вес после перезапуска — «$w»"; VOTER_FAILED=1; fi

    voter_kill_primary 2
    voter_kill_primary 3

    # Сам голосующий главным станет, только если второй полный узел в этот миг не кандидат:
    # вернулся после падения и ещё догоняет данные (RECOVERING). Обратно главный сам не переходит —
    # проверяем, что запись при этом идёт и что возврат — одна команда.
    p=$(primary)
    log "4. голосующий стал главным (ставлю вручную; сам станет, если главный упал, пока второй полный узел догонял данные)"
    set_primary "$v"; sleep 3
    n=$(router_primary 200001)
    if [ "$n" = "$v" ]; then log "запись через Router принимает узел $n — приложения продолжают работать"
    else log "ОШИБКА: запись через Router принял «${n:-никто}», а главный — узел $v"; VOTER_FAILED=1; fi
    log "возвращаю главного на полный узел $p: setPrimaryInstance"
    t=$(date +%s); set_primary "$p"
    until [ "$(router_primary $((200002 + $(date +%s) - t)))" = "$p" ]; do
        sleep 1; [ $(( $(date +%s) - t )) -lt 60 ] || { log "ОШИБКА: за 60 с запись на узел $p не пошла"; VOTER_FAILED=1; break; }
    done
    log "главный — узел $(primary); запись через Router пошла на него через ~$(( $(date +%s) - t )) с после команды"

    log "5. вес меняется на ходу (если узел 3 когда-нибудь станет полным): setInstanceOption memberWeight"
    set_weight "$v" 50; w=$(weight "$v" || true); set_weight "$v" 0
    if [ "$w" = 50 ] && [ "$(weight "$v")" = 0 ]; then log "вес 0 → 50 → 0 без перезапуска узла"
    else log "ОШИБКА: вес не поменялся (было «$w», стало «$(weight "$v")»)"; VOTER_FAILED=1; fi

    echo "-----"
    if [ -z "$VOTER_FAILED" ]; then echo "итог: голосующий узел сам главным не стал ни разу; ручной возврат главного работает"
    else echo "итог: ЕСТЬ ОШИБКИ — см. строки «ОШИБКА» выше"; exit 1; fi
}

# Тревога «MySQL — главным стал голосующий узел» (monitoring/alerting/ha-rules.yml). Нужен obs-up.
prom() { curl -s -m 5 http://127.0.0.1:19090/api/v1/query --data-urlencode "query=$1" \
    | sed 's/},{/}\n{/g' | sed -n 's/.*"node":"\([^"]*\)".*"value":\[[^,]*,"\([^"]*\)"\].*/\1=\2/p' | sort | tr '\n' ' '; }
cmd_test_voter_alert() {
    local v=$VOTER_NODE p t0
    need_voter
    docker inspect "${P}-alert-sink-1" >/dev/null 2>&1 || { log "нужен мониторинг: lab.sh obs-up"; exit 1; }
    p=$(primary); [ -n "$p" ] && [ "$p" != "$v" ] || { log "главным должен быть полный узел, сейчас — «${p:-никто}»"; exit 1; }
    t0=$(date +%s)
    log "вес узлов по метрикам: $(prom mysql_global_variables_group_replication_member_weight)"
    log "голосующий узел — главный на 70 с; тревога ждёт 30 с подтверждения"
    set_primary "$v"; sleep 70
    log "закрыт для записи (super_read_only) по метрикам: $(prom mysql_global_variables_super_read_only)"
    log "возвращаю главного на узел $p; ждём сообщение «прошло»"
    set_primary "$p"; sleep 40
    echo "-----"
    echo "сообщения, которые на проде ушли бы в Telegram:"
    docker logs --since "$t0" "${P}-alert-sink-1" 2>&1 | grep -v 'слушает' | sed 's/^/- /' || echo "- нет"
}

# ---------- задержка сети до голосующего узла ----------
# tc netem в сетевом пространстве контейнера узла: MS мс на его исходящих пакетах — на столько
# растёт время круга до узла. 0 — снять. Пересоздание контейнера задержку сбрасывает.
net_tool() { docker run --rm --network "container:$(c "$1")" --cap-add NET_ADMIN ha-lab-nettool "${@:2}"; }
net_delay() {
    if [ "$2" = 0 ]; then net_tool "$1" tc qdisc del dev eth0 root 2>/dev/null || true
    else net_tool "$1" tc qdisc replace dev eth0 root netem delay "$2ms"; fi
}
# Среднее время круга от узла $1 до узла $2, мс
net_rtt() { net_tool "$1" ping -c 5 -q "$(ip "$2")" 2>/dev/null | awk -F/ '/^round-trip/{print $4}'; }

# Среднее время одной записи через Router: 300 вставок подряд одним подключением
bench() {
    local n=300 us
    sql "$(primary)" "CREATE TABLE IF NOT EXISTS lab.bench (id INT AUTO_INCREMENT PRIMARY KEY, at DATETIME(3)); TRUNCATE lab.bench"
    us=$(docker run --rm --network "$NET" mysql:8.4 sh -c "
        i=0; while [ \$i -lt $n ]; do i=\$((i+1)); echo 'INSERT INTO lab.bench (at) VALUES (NOW(3));'; done > /tmp/q.sql
        s=\$(date +%s%N); mysql -u$APP -p$APP_PW -h$ROUTER -P6446 < /tmp/q.sql 2>/dev/null; e=\$(date +%s%N)
        echo \$(( (e - s) / $n / 1000 ))")
    printf '%s: %s мс на запись (дошло строк: %s из %s)\n' "$1" "$(awk "BEGIN{printf \"%.1f\", ${us:-0}/1000}")" \
        "$(sql "$(primary)" "SELECT COUNT(*) FROM lab.bench")" "$n"
}

# Голосующий узел далеко (другой город): насколько медленнее запись.
# Запись подтверждает большинство. Пока оба полных узла в строю, они и есть большинство;
# дальний узел участвует в каждой записи, только когда один из полных упал.
cmd_test_voter_delay() {
    local ms=${1:-10} v=$VOTER_NODE p o n
    need_voter
    p=$(primary); [ -n "$p" ] && [ "$p" != "$v" ] || { log "главным должен быть полный узел, сейчас — «${p:-никто}»"; exit 1; }
    o=$(for n in $(others "$p"); do [ "$n" = "$v" ] || echo "$n"; done)
    dc --profile net build -q nettool >/dev/null
    net_delay "$v" 0
    log "главный — узел $p, второй полный — узел $o, голосующий — узел $v; задержка до голосующего — $ms мс"
    echo "-----"
    bench "без задержки, все узлы в строю"
    net_delay "$v" "$ms"
    echo "время круга от главного до голосующего: $(net_rtt "$p" "$v") мс"
    bench "задержка $ms мс, все узлы в строю"
    cmd_kill "$o" >/dev/null; sleep 10
    bench "задержка $ms мс, полный узел $o лежит"
    cmd_start "$o" >/dev/null; wait_online "$o" >/dev/null || true
    net_delay "$v" 0
    bench "задержка снята, все узлы в строю"
    sql "$(primary)" "DROP TABLE lab.bench"
}
