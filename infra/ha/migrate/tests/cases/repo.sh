# shellcheck shell=bash disable=SC2016
# То, что скрипты знают о приложениях, совпадает с кодом этого же репозитория
repo="$HERE/../../../.."

with_ws=$(grep -rl 'WsModule' "$repo"/apps/*/src --include='*.ts' | sed 's#.*/apps/\([^/]*\)/.*#\1#' | sort -u | paste -sd'|' -)
check_that "живые обновления — у тех же приложений, что в коде ($with_ws)" grep -q "^WS_APPS='$with_ws'\$" "$HERE/../node/web.sh"

queues="$repo/libs/queue/src/strict-owner/strict-queues.const.ts"
if [ -e "$queues" ]; then
    count=$(grep -cE '^ +\[QueueNames\.[A-Z_]+\]:' "$queues")
    check_that "строгих очередей в коде столько же, сколько ждёт переезд ($count)" grep -q "MIGRATE_STRICT_QUEUES:-$count}" "$HERE/../lib/settings.sh"
else
    printf '  —    правила строгих очередей в этой ветке ещё нет, сверять не с чем\n'
fi

for name in back_compose front_compose; do
    files=$(sed -n "/^$name()/,/^}/p" "$HERE/../node/apps.sh" | grep -oE 'infra/[a-z/.-]+\.yml')
    for file in $files; do check_that "$file есть в репозитории" test -e "$repo/$file"; done
done
client="$repo/libs/online/src/client/api-online.client.ts"
check_that 'адрес источника карты порталов — из той же настройки, что у приложений' grep -q "get('API_ONLINE_URL')" "$client"
check_that 'и ручка та же' grep -q "'getportal'" "$repo/libs/portal-lib/portal/src/portal.service.ts"
check_that 'скрытый ключ в копию для старой базы не попадает' grep -q -- '--skip-generated-invisible-primary-key' "$HERE/../node/copy.sh"
check_that 'адрес старой базы скрипты не читают' not grep -rnE 'env_of [^#]*DATABASE_URL' "$HERE/../node" "$HERE/../node-step.sh"
# Репозиторий публичный. Можно: этот же узел, закрытая сеть, общие серверы DNS и адреса для примеров
addresses() {
    grep -rhoE '([0-9]{1,3}\.){3}[0-9]{1,3}' "$HERE/.." |
        grep -vE '^(0\.0\.0\.0|127\.0\.0\.[0-9]+|10\.10\.0\.[0-9]|10\.9\.9\.9|77\.88\.8\.8|8\.8\.8\.8|1\.1\.1\.1|192\.0\.2\.[0-9]+|198\.51\.100\.[0-9]+|203\.0\.113\.[0-9]+)$'
}
check_that 'адресов серверов в папке нет' not addresses
