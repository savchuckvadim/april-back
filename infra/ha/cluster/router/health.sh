#!/bin/bash
# Проверка здоровья MySQL Router и самолечение. Docker вызывает её каждые 10 с (compose.yml).
#
# Здоров = порт записи 6446 принимает соединения. Router сам закрывает его, когда главного узла
# базы нет, и открывает, когда тот появился. Но после обрыва связи с главным он может оставить
# порт закрытым навсегда: ошибка самого Router (bugs.mysql.com, #118059), лечится только
# перезапуском. Случай 25.12.2026: связь узла с главным пропала на 72 с, после этого узел
# 3 ч 23 мин не видел базу, хотя главный был доступен из этого же контейнера.
#
# Поэтому: порт закрыт дольше ROUTER_STUCK_AFTER секунд подряд — завершаем mysqlrouter.
# Контейнер выходит, Docker поднимает его заново (restart: unless-stopped), новый Router
# открывает порт, как только видит главного. Если главного действительно нет (узел отрезан от
# соседей), перезапуск повторяется раз в ROUTER_STUCK_AFTER секунд и ничему не мешает: порт
# всё равно закрыт, а после возврата связи свежий Router открывает его сразу.
#
# Каждый перезапуск записывается в /router/log/self-heal.log (том router-state).
set -u
PORT=6446
STUCK_AFTER="${ROUTER_STUCK_AFTER:-60}"
# /dev/shm создаётся заново при каждом старте контейнера: отсчёт не переживает перезапуск
MARK=/dev/shm/rw-closed-since
LOG=/router/log/self-heal.log

if (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then
    rm -f "$MARK"
    exit 0
fi

now=$(date +%s)
since=$(cat "$MARK" 2>/dev/null)
case "$since" in
    '' | *[!0-9]*) since=$now; echo "$now" > "$MARK" ;;
esac
closed=$((now - since))
echo "порт $PORT закрыт $closed с"

if [ "$closed" -ge "$STUCK_AFTER" ]; then
    rm -f "$MARK"
    echo "$(date -u +%FT%TZ) порт $PORT закрыт $closed с подряд — перезапуск Router" >> "$LOG"
    for sig in TERM KILL; do
        for p in /proc/[0-9]*; do
            [ "$(cat "$p/comm" 2>/dev/null)" = mysqlrouter ] && kill "-$sig" "${p#/proc/}" 2>/dev/null
        done
        sleep 5   # не завершился по TERM — добиваем KILL
    done
fi
exit 1
