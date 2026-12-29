#!/usr/bin/env bash
# Основной и запасной туннель закрытой сети — на всех серверах сразу. Запускать с рабочей машины (Git Bash):
# команды идут по обычному SSH, туннели для этого не нужны.
#
#   infra/ha/wireguard/tunnel.sh status    по какому туннелю идёт связь, жив ли запасной
#   infra/ha/wireguard/tunnel.sh check     поднять запасной, проверить и выключить; трафик не трогает
#   infra/ha/wireguard/tunnel.sh spare     перейти на запасной
#   infra/ha/wireguard/tunnel.sh main      вернуться на основной, если он снова жив между всеми
#   infra/ha/wireguard/tunnel.sh install   поставить на серверы (README рядом); связь не прерывает
#
# spare не переключает, если запасной проверен не между всеми. Один сервер лежит, а остальные надо спасать —
# назвать только живые: TUNNEL_HOSTS="april-firstvds april-beget" tunnel.sh spare
set -euo pipefail

read -ra HOSTS <<<"${TUNNEL_HOSTS:-april-firstvds april-beget april-regcloud april-panel}"
HERE="$(cd "$(dirname "$0")" && pwd)"
# Где лежат собранные программы (build.sh) и общая маскировка — отсюда они уходят на остальные серверы
SOURCE="${TUNNEL_SOURCE:-april-panel}"
remote() { ssh -o BatchMode=yes -o ConnectTimeout=10 "$@"; }

# Одна команда на всех серверах одновременно; ответ каждого — с его именем. Не вышло хоть на одном — ошибка
everywhere() {
    local host failed=0 pids=()
    for host in "${HOSTS[@]}"; do
        (remote "$host" "$1" 2>&1 | sed "s/^/[$host] /"; exit "${PIPESTATUS[0]}") &
        pids+=($!)
    done
    for pid in "${pids[@]}"; do wait "$pid" || failed=1; done
    return $failed
}

install_on() {
    local host="$1"
    remote "$SOURCE" 'tar -cf - -C /opt/april/awg amneziawg-go awg' |
        remote "$host" 'install -d -m 700 /etc/april-tunnel && tar -xf - -C /usr/local/sbin --no-same-owner --unlink-first && chmod 755 /usr/local/sbin/amneziawg-go /usr/local/sbin/awg'
    [ "$host" = "$SOURCE" ] || remote "$SOURCE" 'cat /etc/april-tunnel/spare.env' |
        remote "$host" 'umask 077; cat >/etc/april-tunnel/spare.env.new && mv /etc/april-tunnel/spare.env.new /etc/april-tunnel/spare.env'
    sed 's/\r$//' "$HERE/spare/april-tunnel" | remote "$host" 'cat >/usr/local/sbin/.april-tunnel.new && chmod 755 /usr/local/sbin/.april-tunnel.new && mv /usr/local/sbin/.april-tunnel.new /usr/local/sbin/april-tunnel'
    sed 's/\r$//' "$HERE/spare/april-spare-tunnel.service" | remote "$host" 'cat >/etc/systemd/system/april-spare-tunnel.service && systemctl daemon-reload'
    sed 's/\r$//' "$HERE/spare/firewall.sh" | remote "$host" 'bash -s'
}

install_all() {
    # Маскировка одна на всех. Создаётся на SOURCE один раз и дальше идёт с сервера на сервер, минуя экран
    sed 's/\r$//' "$HERE/spare/new-mask.sh" | remote "$SOURCE" 'bash -s'
    local host failed=0 pids=()
    for host in "${HOSTS[@]}"; do
        (install_on "$host" 2>&1 | sed "s/^/[$host] /"; exit "${PIPESTATUS[0]}") &
        pids+=($!)
    done
    for pid in "${pids[@]}"; do wait "$pid" || failed=1; done
    [ $failed = 0 ] || { echo "Встало не везде — смотри строки выше" >&2; exit 1; }
}

check_ready() {
    everywhere 'april-tunnel ready' || return 1
    sleep 3
    everywhere 'april-tunnel status'
}

case "${1:-}" in
    install) install_all ;;
    status) everywhere 'april-tunnel status' || { echo "Кто-то не отвечает — смотри строки выше" >&2; exit 1; } ;;
    check)
        # Проверка выключает запасной в конце — нельзя, если связь держится на нём
        everywhere '! april-tunnel on-spare' || { echo "Трафик уже идёт по запасному — смотри tunnel.sh status" >&2; exit 1; }
        code=0
        check_ready || code=1
        everywhere 'april-tunnel main'
        [ $code = 0 ] && echo "Запасной туннель исправен, выключен обратно" || { echo "Запасной туннель НЕ исправен" >&2; exit 1; }
        ;;
    spare)
        # Основной уже не работает — его «НЕ ОТВЕЧАЕТ» не мешает: важен ответ внутри запасного
        everywhere 'april-tunnel ready' || { echo "Не на всех серверах — не переключаю" >&2; exit 1; }
        sleep 3
        everywhere 'april-tunnel spare-alive' || { echo "Запасной отвечает не между всеми — не переключаю, трафик идёт по основному" >&2; exit 1; }
        everywhere 'april-tunnel spare'
        everywhere 'april-tunnel status' && echo "Трафик идёт по запасному"
        ;;
    main)
        # Основной мог так и не ожить — вернуться на него значило бы оборвать связь самим
        if [ "${2:-}" != --force ] && ! everywhere 'april-tunnel main-alive'; then
            echo "Основной работает не между всеми — остаюсь на запасном. Вернуться всё равно: tunnel.sh main --force" >&2
            exit 1
        fi
        everywhere 'april-tunnel main'
        everywhere 'april-tunnel status' && echo "Трафик идёт по основному, запасной выключен"
        ;;
    *) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
