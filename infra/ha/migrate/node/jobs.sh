# shellcheck shell=bash
# Долгие действия — отдельной службой на узле: оборвался ssh или перезапустился пульт — задание доходит
# до конца, migrate.sh потом спрашивает итог. Одновременно на узле идёт одно задание.
#
#   $STATE/jobs/<задание>/  run — номер запуска, args, pid, out — ответ, log — журнал, rc — код (есть = закончилось)

JOBS="$STATE/jobs"
boot_id() { cat /proc/sys/kernel/random/boot_id 2>/dev/null || echo unknown; }

job_alive() { # <задание>
    local pid
    [ -s "$JOBS/$1/pid" ] || return 1
    read -r pid _ < "$JOBS/$1/pid"
    # номер процесса после перезагрузки мог достаться другому — сверяем и загрузку
    [ "$(cut -d' ' -f2 "$JOBS/$1/pid")" = "$(boot_id)" ] && kill -0 "$pid" 2>/dev/null
}
job_state() {
    if [ ! -d "$JOBS/$1" ]; then echo none
    elif [ -e "$JOBS/$1/rc" ]; then echo done
    elif job_alive "$1"; then echo running
    # Могло закончиться между двумя строками выше
    elif [ -e "$JOBS/$1/rc" ]; then echo done
    else echo lost; fi
}

job_start() { # <задание> <номер запуска> [аргументы…]
    local name="$1" run="$2" dir="$JOBS/$1" other i; shift 2
    mkdir -p "$JOBS"
    exec 8>"$STATE/jobs.lock"; flock -w 30 8 || refuse 'Задание на узле' 'узел занят, повторить'
    # Уже идёт (прошлый запуск шага оборвался) — подхватываем, а не начинаем второе
    if [ "$(job_state "$name")" = running ]; then
        [ "$(cat "$dir/args")" = "$*" ] || refuse 'Задание на узле' 'идёт такое же задание, но с другими данными — подождать конца'
        val job_run "$(cat "$dir/run")"; return 0
    fi
    # Повтор той же команды после обрыва связи: задание успело закончиться
    if [ "$(job_state "$name")" = done ] && [ "$(cat "$dir/run")" = "$run" ]; then val job_run "$run"; return 0; fi
    for other in "$JOBS"/*/; do
        [ -d "$other" ] || continue
        other=$(basename "$other")
        [ "$(job_state "$other")" != running ] || refuse 'Задание на узле' 'на узле ещё идёт другое задание — подождать конца'
    done
    rm -rf "$dir"; mkdir -p "$dir"
    printf '%s\n' "$run" > "$dir/run"; printf '%s\n' "$*" > "$dir/args"
    if command -v systemd-run >/dev/null && [ -d /run/systemd/system ] && [ "$(id -u)" = 0 ]; then
        systemd-run --quiet --collect --unit="april-migrate-$name" --setenv=HOME=/root \
            ${MIGRATE_NODE_ROOT:+--setenv=MIGRATE_NODE_ROOT="$MIGRATE_NODE_ROOT"} ${MIGRATE_NODE_ROOT:+--setenv=PATH="$PATH"} \
            -- /bin/bash "$HERE/node-step.sh" __job "$name" "$@" 8>&- || refuse 'Задание на узле' 'не запустилось'
    else
        nohup env -u SSH_ORIGINAL_COMMAND bash "$HERE/node-step.sh" __job "$name" "$@" </dev/null >/dev/null 2>&1 8>&- &
    fi
    for i in $(seq 1 50); do
        [ ! -s "$dir/pid" ] || break
        [ "$i" -lt 50 ] || refuse 'Задание на узле' 'не запустилось'
        sleep 0.2
    done
    val job_run "$run"
}

# Сам прогон (внутри службы)
job_main() { # <задание> [аргументы…]
    local name="$1" dir="$JOBS/$1" rc=0; shift
    printf '%s %s\n' "$$" "$(boot_id)" > "$dir/pid.new" && mv "$dir/pid.new" "$dir/pid"
    set +e
    (set -e; "job_${name//-/_}" "$@"; exit "$FAILED") > "$dir/out" 2> "$dir/log" </dev/null
    rc=$?
    set -e
    printf '%s\n' "$rc" > "$dir/rc.new" && mv "$dir/rc.new" "$dir/rc"
}

act_job() { # <задание>
    local dir="$JOBS/$1" state
    state=$(job_state "$1")
    val job_state "$state"
    [ "$state" = none ] || val job_run "$(cat "$dir/run")"
    case "$state" in
        running) tail -n 1 "$dir/log" 2>/dev/null >&2 || true ;;
        done) val job_rc "$(cat "$dir/rc")"; cat "$dir/out"; tail -n 200 "$dir/log" >&2 ;;
        lost) tail -n 50 "$dir/log" 2>/dev/null >&2 || true ;;
    esac
}
