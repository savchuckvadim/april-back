#!/usr/bin/env bash
# Файрвол запасного туннеля: порт — только соседям, внутри туннеля — те же правила, что у wg0.
# Повторный запуск безопасен: имеющиеся правила ufw не дублирует.
set -euo pipefail
. /etc/april-tunnel/spare.env
sed -nE 's/^Endpoint *= *([^:]+):.*/\1/p' /etc/wireguard/wg0.conf | while read -r peer; do
    ufw allow proto udp from "$peer" to any port "$PORT" comment 'запасной туннель' >/dev/null
done
# «ufw show added» печатает правила командами и по порядку; порядок важен: у сервера мониторинга сначала разрешения, потом запрет
ufw show added | grep ' on wg0' | sed 's/ on wg0/ on awg0/' | while read -r rule; do
    eval "$rule" >/dev/null
done
echo "файрвол: правил для запасного туннеля — $(ufw show added | grep -c 'awg0\|запасной')"
