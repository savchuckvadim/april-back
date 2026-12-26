# shellcheck shell=bash
# Состояние переезда на диске: каталог STATE_DIR.
#   branch                    forward | rollback
#   steps/<шаг>.state         state, startedAt, finishedAt, summary, by — строки «имя=значение»
#   steps/<шаг>.check         итог последней проверки: ok, checkedAt, summary
#   steps/<шаг>.log           журнал шага
#   facts/<имя>               моменты, от которых зависят другие шаги (секунды с 1970)
#   results/<запуск>.json     ответ запуска для того, кто его ждёт
#   journal.log               общий журнал
# Каждый файл пишется рядом и переименовывается: оборванная запись не портит прежнюю.

FORWARD=(ready old-prod-stop final-copy load-data activate smoke dns after)
ROLLBACK=(back-standby back-copy back-load back-start back-dns)

now_iso() { TZ=UTC printf '%(%FT%TZ)T' -1; }
now_msk() { TZ=UTC printf '%(%F %T)T МСК' "$(($(now_epoch) + 10800))"; } # для журналов, их читает человек
who() { local by="${MIGRATE_BY:-${SUDO_USER:-$(id -un)}}"; printf '%s' "${by//[^[:alnum:]._ @-]/}"; }

write_file() { # <файл>; содержимое — из stdin
    local new="$1.new.$BASHPID"
    mkdir -p "$(dirname "$1")"
    cat > "$new" && mv -f "$new" "$1"
}
read_field() { # <файл> <имя>: значение в REPLY
    local key value
    REPLY=""
    [ -r "$1" ] || return 0
    while IFS='=' read -r key value; do [ "$key" != "$2" ] || REPLY="$value"; done < "$1"
}
one_line() { local s="$*"; printf '%s' "${s//[[:cntrl:]]/ }"; }

branch() { local b=""; [ ! -r "$STATE_DIR/branch" ] || read -r b < "$STATE_DIR/branch"; printf '%s' "${b:-forward}"; }
branch_steps() { if [ "$1" = rollback ]; then echo "${ROLLBACK[*]}"; else echo "${FORWARD[*]}"; fi; }
known_step() { [[ " ${FORWARD[*]} ${ROLLBACK[*]} " == *" $1 "* ]]; }

fact() { local v=""; [ ! -r "$STATE_DIR/facts/$1" ] || read -r v < "$STATE_DIR/facts/$1"; printf '%s' "$v"; }
set_fact() { printf '%s\n' "$2" | write_file "$STATE_DIR/facts/$1"; }

# ---------- один шаг за раз ----------
# flock освобождает замок сам, даже если процесс убит. Без flock (Git Bash) — папка с номером процесса.
lock_take() {
    mkdir -p "$STATE_DIR"
    if command -v flock >/dev/null; then
        exec 9>>"$STATE_DIR/lock"
        flock -w 3 9 # не сразу отказ: замок на миг берёт и проверка «свободен ли он»
        return
    fi
    if ! mkdir "$STATE_DIR/lock.d" 2>/dev/null; then
        ! lock_held || return 1
        rm -rf "$STATE_DIR/lock.d"
        mkdir "$STATE_DIR/lock.d" 2>/dev/null || return 1
    fi
    LOCK_DIR="$STATE_DIR/lock.d" # уберёт finish в migrate.sh
    echo "$$" > "$LOCK_DIR/pid"
}
lock_held() {
    local pid=""
    if command -v flock >/dev/null; then
        [ -e "$STATE_DIR/lock" ] || return 1
        ! flock -s -n "$STATE_DIR/lock" true
        return
    fi
    [ -d "$STATE_DIR/lock.d" ] || return 1
    # папка только что создана, номер ещё не записан — занято
    read -r pid 2>/dev/null < "$STATE_DIR/lock.d/pid" || return 0
    kill -0 "$pid" 2>/dev/null
}

# ---------- шаги ----------
# Состояние шага в STEP_STATE. Записано «идёт», а замок свободен — процесс погиб, шаг не закончен.
read_state() { # <шаг>
    read_field "$STATE_DIR/steps/$1.state" state
    STEP_STATE="${REPLY:-pending}"
    [ "$STEP_STATE" = running ] || return 0
    ! lock_held || return 0
    # Замок свободен: шаг погиб — или закончился, пока мы смотрели. Во втором случае итог уже записан
    read_field "$STATE_DIR/steps/$1.state" state
    STEP_STATE="${REPLY:-pending}"
    [ "$STEP_STATE" != running ] || STEP_STATE=interrupted
}
set_state() { # <шаг> <состояние> <итог>
    local file="$STATE_DIR/steps/$1.state" before started finished=""
    read_field "$file" startedAt; started="$REPLY"
    read_field "$file" state; before="$REPLY"
    if [ "$2" != running ]; then finished=$(now_iso); elif [ "$before" != running ] || [ -z "$started" ]; then started=$(now_iso); fi
    printf 'state=%s\nstartedAt=%s\nfinishedAt=%s\nsummary=%s\nby=%s\n' \
        "$2" "${started:-$finished}" "$finished" "$(one_line "$3")" "$(who)" | write_file "$file"
}
set_check() { # <шаг> <true|false> <итог>
    # Проверка работает и там, где писать некуда (запуск без прав администратора)
    { printf 'ok=%s\ncheckedAt=%s\nsummary=%s\n' "$2" "$(now_iso)" "$(one_line "$3")" | write_file "$STATE_DIR/steps/$1.check"; } 2>/dev/null || true
}
finished_state() { case "$1" in done|skipped) return 0 ;; *) return 1 ;; esac; }

current_step() { # первый незаконченный шаг текущей ветки
    local id
    for id in $(branch_steps "$(branch)"); do
        read_state "$id"
        finished_state "$STEP_STATE" || { printf '%s' "$id"; return 0; }
    done
}
previous_unfinished() { # <шаг>: первый незаконченный шаг перед ним в его ветке
    local id list
    list="${FORWARD[*]}"
    [[ " $list " == *" $1 "* ]] || list="${ROLLBACK[*]}"
    for id in $list; do
        [ "$id" != "$1" ] || return 0
        read_state "$id"
        finished_state "$STEP_STATE" || { printf '%s' "$id"; return 0; }
    done
}
# Шаг переделан — всё, что опиралось на прежний его итог, надо пройти снова
forget_after() { # <шаг>
    local id seen=0
    for id in $(branch_steps "$(branch)"); do
        read_state "$id" # пропущенный шаг не нужен и после повтора
        [ "$seen" = 0 ] || [ "$STEP_STATE" = skipped ] || rm -f "$STATE_DIR/steps/$id.state" "$STATE_DIR/steps/$id.check"
        [ "$id" != "$1" ] || seen=1
    done
}

journal() { # <шаг> <действие> <итог>
    mkdir -p "$STATE_DIR"
    printf '%s  %s  %s  %s  (%s)\n' "$(now_msk)" "$1" "$2" "$(one_line "$3")" "$(who)" | redact >> "$STATE_DIR/journal.log"
}
