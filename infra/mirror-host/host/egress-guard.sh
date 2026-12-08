#!/usr/bin/env bash
# Замок на выход контейнеров зеркала в интернет.
#
# Пока зеркало в режиме ожидания, его контейнеры не должны ходить ни в Битрикс,
# ни в Telegram, ни куда-либо ещё: даже если по ошибке запустится крон, он не
# достучится до клиентов. Сам хост (apt, restic, docker pull) не ограничен.
#
#   egress-guard.sh close    # закрыть и запомнить (по умолчанию после установки)
#   egress-guard.sh open     # открыть и запомнить (failover)
#   egress-guard.sh apply    # применить запомненное (systemd после старта docker)
#   egress-guard.sh status
set -euo pipefail

STATE_FILE=/etc/april-mirror/egress
TAG=april-mirror-egress

ext_if() { ip -4 route get 1.1.1.1 | awk '{for (i = 1; i < NF; i++) if ($i == "dev") print $(i + 1)}'; }

remove_rules() {
    while iptables -S DOCKER-USER 2>/dev/null | grep -q -- "--comment $TAG"; do
        local rule
        rule=$(iptables -S DOCKER-USER | grep -- "--comment $TAG" | head -n1 | sed 's/^-A /-D /')
        # shellcheck disable=SC2086
        iptables $rule
    done
}

add_rules() {
    local out
    out=$(ext_if)
    [ -n "$out" ] || { echo "не найден внешний интерфейс" >&2; exit 1; }
    iptables -N DOCKER-USER 2>/dev/null || true
    # Ответы на уже открытые соединения (например, входящие через nginx) пропускаем.
    iptables -I DOCKER-USER 1 -o "$out" -m conntrack --ctstate NEW -m comment --comment "$TAG" -j REJECT
}

# Входящие из интернета прямо в контейнеры — запрещены ВСЕГДА (и в ожидании, и в аварии).
# Docker публикует порты user-defined сетей compose на 0.0.0.0 (настройка «ip» в
# daemon.json действует только на сеть по умолчанию) и обходит ufw. Снаружи к
# приложениям ходят только через nginx на хосте, а он подключается к 127.0.0.1 — это
# не FORWARD, правило его не трогает.
INBOUND_TAG=april-mirror-inbound
ensure_inbound_block() {
    local in
    in=$(ext_if)
    iptables -N DOCKER-USER 2>/dev/null || true
    iptables -S DOCKER-USER | grep -q -- "--comment $INBOUND_TAG" ||
        iptables -I DOCKER-USER 1 -i "$in" -m conntrack --ctstate NEW -m comment --comment "$INBOUND_TAG" -j DROP
}

ensure_inbound_block
case "${1:-status}" in
    close) remove_rules; add_rules; echo closed > "$STATE_FILE"; echo "выход контейнеров в интернет закрыт" ;;
    open) remove_rules; echo open > "$STATE_FILE"; echo "выход контейнеров в интернет открыт" ;;
    apply)
        if [ "$(cat "$STATE_FILE" 2>/dev/null || echo closed)" = open ]; then remove_rules; else remove_rules; add_rules; fi ;;
    status)
        if iptables -S DOCKER-USER 2>/dev/null | grep -q -- "--comment $TAG"; then echo closed; else echo open; fi ;;
    *) echo "использование: $0 close|open|apply|status" >&2; exit 2 ;;
esac
