#!/usr/bin/env bash
# Требования безопасности сервера April: выполнить и проверить. Запускается на сервере от root.
#
#   security.sh apply [--extra-ports 8443,9000]   выполнить, чего не хватает, и сразу проверить
#   security.sh check [--tsv]                     только проверить, ничего не меняя
#
# Требования словами, ручные пункты и порядок для нового сервера — infra/ha/SECURITY.md.
# Соседних файлов не требует: на сервере без файлов узла работает и так —
#   ssh <сервер> 'bash -s' -- check < infra/ha/node/security.sh
# Повторный запуск безопасен. Docker и контейнеры не перезапускает; вход по SSH и ufw не настраивает,
# а только проверяет: их ставит bootstrap.sh.
# --extra-ports: порты, которые на этом сервере открыты наружу намеренно, сверх 22, 80 и 443. Запоминаются.
# Код 0 — всё верно (предупреждения не в счёт), 1 — есть «НЕТ», 2 — запустили неправильно.
set -euo pipefail
export LC_ALL=C.UTF-8
unset LANGUAGE # иначе ufw может ответить не по-английски, и проверка его не поймёт

R="${SECURITY_ROOT:-}" # корень сервера; не пуст только в тестах
CONF="$R/etc/april/security.conf"

usage() { echo 'использование: security.sh apply [--extra-ports 8443,9000] | security.sh check [--tsv]' >&2; exit 2; }
die() { printf 'ОШИБКА: %s\n' "$*" >&2; exit 2; }
have() { command -v "$1" >/dev/null 2>&1; }
ext_if() { ip -4 route get 1.1.1.1 2>/dev/null | awk '{ for (i = 1; i < NF; i++) if ($i == "dev") { print $(i + 1); exit } }'; }
extra_ports() { [ ! -r "$CONF" ] || sed -n 's/^extra_ports=//p' "$CONF"; }

# Файлы с секретами, которые есть на этом сервере: на каждом — только часть списка
secret_files() {
    local file
    for file in "$R"/etc/wireguard/private.key "$R"/etc/wireguard/wg0.conf "$R"/etc/april-tunnel/*.env* \
        "$R"/opt/april/cluster/.env \
        "$R"/opt/april/{back,front}/{.env,node.env} "$R"/opt/april/{back,front}/apps/*/.env "$R"/opt/april/back/keys/* \
        "$R"/opt/april/nginx/{yandex.env,yc-private.pem,certs/privkey.pem,acme/account.conf} \
        "$R"/etc/april-{backup,mirror}/*.env* "$R"/etc/april-mirror/{restic-password,offsite-restic-password,prod_backup_ed25519} \
        "$R"/opt/april-mirror/{back,front}/.env "$R"/opt/april-mirror/{back,front}/apps/*/.env "$R"/opt/april-mirror/back/keys/* \
        "$R"/etc/april-migrate/migrate.env* "$R"/etc/april-migrate/id_ed25519 "$R"/etc/april-panel.env \
        "$R"/opt/april/monitoring/{.env,nodes.env} "$R"/opt/april/logs/secrets/* \
        "$R"/etc/april-watcher/env* "$R"/etc/april-watcher/watcher.toml* "$R"/etc/april-watcher/tls/*.key \
        "$R"/root/.ssh/authorized_keys; do
        case "$file" in *.example) continue ;; esac
        [ ! -f "$file" ] || printf '%s\n' "$file"
    done
}

# ---------- проверка ----------
FAILED=0
TSV=no
item() { # <ok|fail|warn> <название> [подробности]
    local detail="${3:-}"
    detail="${detail//[$'\t\n']/ }"
    [ "$1" != fail ] || FAILED=1
    if [ "$TSV" = yes ]; then printf '%s\t%s\t%s\n' "$1" "$2" "$detail"; return 0; fi
    case "$1" in
        ok) printf 'да   %s\n' "$2" ;;
        warn) printf '!    %s — %s\n' "$2" "$detail" ;;
        *) printf 'НЕТ  %s — %s\n' "$2" "$detail" ;;
    esac
}
verdict() { if [ -z "$2" ]; then item ok "$1"; else item fail "$1" "$2"; fi; } # <название> <что не так; пусто — всё верно>

check_ssh() {
    local conf wrong=''
    # Без -C блоки Match не учитываются, а в образе хостера бывает «Match User root» со своими правилами:
    # общий ответ sshd -T был бы «пароль запрещён», а root входил бы по паролю. Адрес — любой внешний
    conf=$(sshd -T -C user=root,host=x,addr=203.0.113.9 2>/dev/null) || conf=''
    if [ -z "$conf" ]; then
        wrong='настройки SSH не читаются'
    else
        grep -qx 'passwordauthentication no' <<<"$conf" || wrong='разрешён вход по паролю'
        grep -qx 'kbdinteractiveauthentication no' <<<"$conf" || wrong="${wrong:+$wrong, }разрешён вход по паролю через вопросы"
        grep -qxE 'permitrootlogin (no|without-password|prohibit-password|forced-commands-only)' <<<"$conf" ||
            wrong="${wrong:+$wrong, }root может войти без ключа"
    fi
    verdict 'Вход по SSH только по ключу' "$wrong"
}

check_firewall() {
    local status wrong=''
    if ! have ufw; then
        wrong='ufw не установлен'
    else
        status=$(ufw status verbose 2>/dev/null) || status=''
        if ! grep -qx 'Status: active' <<<"$status"; then wrong='выключен'
        elif ! grep -q '^Default: deny (incoming)' <<<"$status"; then wrong='включён, но входящее по умолчанию не закрыто'; fi
    fi
    verdict 'Файрвол включён, входящее закрыто' "$wrong"
}

check_ports() {
    local sockets strange
    sockets=$(ss -H -tln 2>/dev/null) || sockets=''
    if [ -z "$sockets" ]; then item fail 'Снаружи открыты только нужные порты' 'список открытых портов не получен'; return 0; fi
    # Свой сервер (127.*, ::1) и закрытая сеть снаружи не видны; остальное — видно или прикрыто только файрволом
    strange=$(awk -v allowed="22,80,443,$(extra_ports)" '
        BEGIN { n = split(allowed, list, ","); for (i = 1; i <= n; i++) good[list[i]] = 1 }
        { port = address = $4; sub(/.*:/, "", port); sub(/:[0-9]+$/, "", address); gsub(/^\[(::ffff:)?|\]$/, "", address)
          if (address !~ /^(127\.|10\.10\.0\.|::1$)/ && !(port in good)) print port }' <<<"$sockets" | sort -nu | paste -sd, -)
    verdict 'Снаружи открыты только нужные порты' "${strange:+лишние: ${strange//,/, }}"
}

check_container_ports() {
    local list open
    if ! list=$(docker ps --format '{{.Names}}|{{.Ports}}' 2>/dev/null); then
        item fail 'Контейнеры не публикуют порты на всех адресах' 'Docker не отвечает'; return 0
    fi
    open=$(awk -F'|' '$2 ~ /(^|[ ,])(0\.0\.0\.0|\[::\]|::):[0-9]/ { print $1 }' <<<"$list" | paste -sd, -)
    verdict 'Контейнеры не публикуют порты на всех адресах' "${open:+публикуют: ${open//,/, }}"
}

check_ingress() {
    local out rules wrong=''
    out=$(ext_if) || out=''
    rules=$(iptables -S DOCKER-USER 2>/dev/null) || rules=''
    if [ -z "$out" ]; then
        wrong='внешний интерфейс не найден'
    elif ! grep -qE -- "^-A DOCKER-USER .*-i $out .*--comment april-ingress .*-j DROP" <<<"$rules"; then
        wrong="нет запрета april-ingress для интерфейса $out"
    elif ! systemctl is-enabled --quiet april-ingress.service 2>/dev/null; then
        wrong='служба april-ingress выключена: после перезагрузки запрет не вернётся'
    fi
    verdict 'К контейнерам нельзя подключиться с внешнего интерфейса' "$wrong"
}

# Чем fail2ban блокирует адрес: у действия из пакета (nftables) на сервере с Docker может не быть своей программы
ban_gap() { # печатает, чего не хватает, если блокировать нечем
    local actions action tool
    actions=$(fail2ban-client get sshd actions 2>/dev/null | sed '1d' | tr ',' ' ') || true # первая строка — заголовок
    if [ -z "${actions// /}" ]; then echo 'у охраны входа нет ни одного действия'; return 0; fi
    for action in $actions; do
        case "$action" in nftables*) tool=nft ;; *ipset*) tool=ipset ;; iptables*) tool=iptables ;; *) continue ;; esac
        if ! have "$tool"; then echo "действие $action, а программы $tool нет"; return 0; fi
    done
}

ban_ready() { [ -z "$(ban_gap)" ]; }

check_fail2ban() {
    local wrong='' gap
    if ! have fail2ban-client; then wrong='fail2ban не установлен'
    elif ! systemctl is-active --quiet fail2ban; then wrong='служба не работает'
    elif ! fail2ban-client status sshd >/dev/null 2>&1; then wrong='работает, но вход по SSH не охраняет'
    else gap=$(ban_gap); [ -z "$gap" ] || wrong="блокировать нечем: $gap"; fi
    verdict 'Перебор паролей блокируется (fail2ban)' "$wrong"
}

check_updates() {
    local state conf wrong=''
    state=$(dpkg-query -W -f='${Status}' unattended-upgrades 2>/dev/null) || state=''
    conf=$(apt-config dump 2>/dev/null) || conf=''
    if [ "$state" != 'install ok installed' ]; then wrong='пакет unattended-upgrades не установлен'
    elif ! grep -qx 'APT::Periodic::Unattended-Upgrade "1";' <<<"$conf"; then wrong='ежедневная установка выключена'; fi
    verdict 'Обновления безопасности ставятся сами' "$wrong"
}

check_reboot() {
    local file="$R/var/run/reboot-required"
    if [ ! -e "$file" ]; then item ok 'Перезагрузка не требуется'
    else item warn 'Перезагрузка не требуется' "обновления ждут перезагрузки с $(date -r "$file" +%d.%m.%Y)"; fi
}

check_clock() {
    local synced
    synced=$(timedatectl show -p NTPSynchronized --value 2>/dev/null) || synced=''
    verdict 'Часы сверяются по сети' "$([ "$synced" = yes ] || echo 'не сверены')"
}

check_journal() {
    local conf wrong=''
    [ -d "$R/var/log/journal" ] || wrong='хранится в памяти и пропадёт при перезагрузке'
    conf=$(systemd-analyze cat-config systemd/journald.conf 2>/dev/null) || conf=''
    grep -qE '^SystemMaxUse=[0-9]' <<<"$conf" || wrong="${wrong:+$wrong, }предел размера не задан"
    verdict 'Системный журнал хранится на диске и ограничен' "$wrong"
}

check_users() {
    local others
    others=$(awk -F: '($3 == 0 || $3 >= 1000) && $1 != "root" && $7 !~ /\/(nologin|false|sync)$/ { print $1 }' "$R/etc/passwd" | paste -sd, -) ||
        others='список пользователей не прочитан'
    verdict 'Вход есть только у root' "${others:+ещё могут войти: ${others//,/, }}"
}

check_secrets() {
    local files answer open=''
    mapfile -t files < <(secret_files)
    if [ "${#files[@]}" -gt 0 ]; then
        # Проверяем делом, от имени постороннего пользователя (nobody, 65534): так учтены и права папок.
        # setpriv, а не runuser: тот открывает сеанс и при каждой проверке пишет в журнал входов.
        # «checked» в конце — проверка дошла до конца
        # shellcheck disable=SC2016
        answer=$(cd / && setpriv --reuid=65534 --regid=65534 --clear-groups sh -c 'for file; do [ ! -r "$file" ] || printf "%s\n" "$file"; done; echo checked' \
            sh "${files[@]}") || answer=''
        if [ "${answer##*$'\n'}" != checked ]; then
            item fail 'Секреты читает только владелец' 'не удалось проверить от имени постороннего пользователя'; return 0
        fi
        open=$(grep -vx checked <<<"$answer" | awk -v root="$R" '
            ++count <= 3 { names = names comma substr($0, length(root) + 1); comma = ", " }
            END { if (count) printf "открыто посторонним файлов: %d — %s%s", count, names, (count > 3 ? " и другие" : "") }') || true
    fi
    verdict 'Секреты читает только владелец' "$open"
}

run_check() {
    check_ssh
    check_firewall
    check_ports
    if have docker; then check_container_ports; check_ingress; fi
    check_fail2ban
    check_updates
    check_reboot
    check_clock
    check_journal
    check_users
    check_secrets
}

# ---------- выполнение ----------
CHANGED=no
put() { # <файл> <права> <содержимое>: записать, если отличается; CHANGED=yes — записан
    CHANGED=no
    if [ -f "$1" ] && [ "$(cat "$1")" = "$3" ]; then return 0; fi
    mkdir -p "$(dirname "$1")"
    printf '%s\n' "$3" > "$1.new"
    chmod "$2" "$1.new"
    mv "$1.new" "$1"
    CHANGED=yes
}
wait_for() { # <команда…>: до 20 секунд
    for _ in {1..20}; do
        if "$@" >/dev/null 2>&1; then return 0; fi
        sleep 1
    done
    echo "не дождался: $*" >&2
    return 1
}
STEPS_FAILED=0
step() { # <название> <функция>: неудача одного шага не отменяет остальные, а в итоге видна
    local rc
    printf '== %s\n' "$1"
    # Не «функция || …»: внутри такого вызова bash перестаёт останавливаться на ошибках
    set +e
    (set -e; "$2")
    rc=$?
    set -e
    [ "$rc" = 0 ] || { STEPS_FAILED=1; printf '!! %s: не вышло, причина строкой выше\n' "$1" >&2; }
}

ingress_script() {
    cat <<'EOF'
#!/usr/bin/env bash
# Замок на вход к контейнерам April с внешнего интерфейса: april-ingress apply|status|remove
# Ставится infra/ha/node/security.sh; apply выполняет служба april-ingress после старта Docker.
# Зачем: Docker обходит ufw, и порт, опубликованный контейнером по ошибке на всех адресах, был бы виден
# из интернета. Не мешает nginx (он на самом сервере), закрытой сети и ответам на запросы контейнеров наружу.
set -euo pipefail
TAG=april-ingress
ext_if() { ip -4 route get 1.1.1.1 | awk '{for (i = 1; i < NF; i++) if ($i == "dev") print $(i + 1)}'; }
remove_rules() { # только свои, по пометке: правила april-egress остаются
    local rule
    while rule=$(iptables -S DOCKER-USER 2>/dev/null | grep -- "--comment $TAG" | head -n 1) && [ -n "$rule" ]; do
        # shellcheck disable=SC2086
        iptables ${rule/#-A /-D }
    done
}
case "${1:-status}" in
    apply)
        ext=$(ext_if) || true
        [ -n "$ext" ] || { echo "не найден внешний интерфейс" >&2; exit 1; }
        iptables -N DOCKER-USER 2>/dev/null || true
        remove_rules
        iptables -I DOCKER-USER 1 -i "$ext" -m conntrack --ctstate NEW -m comment --comment "$TAG" -j DROP ;;
    status) if iptables -S DOCKER-USER 2>/dev/null | grep -q -- "--comment $TAG"; then echo closed; else echo open; fi ;;
    remove) remove_rules ;;
    *) echo "использование: april-ingress apply|status|remove" >&2; exit 2 ;;
esac
EOF
}
# WantedBy docker.service: Docker остановили и запустили снова — служба запустится вместе с ним
ingress_unit() {
    cat <<'EOF'
[Unit]
Description=April: замок на вход к контейнерам с внешнего интерфейса
After=docker.service
PartOf=docker.service
[Service]
Type=oneshot
ExecStart=/usr/local/sbin/april-ingress apply
RemainAfterExit=yes
[Install]
WantedBy=multi-user.target docker.service
EOF
}
apply_ingress() {
    if ! have docker; then echo 'Docker на сервере нет — замок не нужен'; return 0; fi
    put "$R/usr/local/sbin/april-ingress" 755 "$(ingress_script)"
    put "$R/etc/systemd/system/april-ingress.service" 644 "$(ingress_unit)"
    systemctl daemon-reload
    systemctl enable --quiet april-ingress.service
    systemctl restart april-ingress.service
    echo "вход к контейнерам с внешнего интерфейса: $("$R/usr/local/sbin/april-ingress" status)"
}

apply_secrets() {
    local file mode others fixed=0
    while IFS= read -r file; do
        # Настройки сторожа читает его служба — по группе; остальное нужно только root
        case "$file" in "$R"/etc/april-watcher/*) others=07; mode=o-rwx ;; *) others=077; mode=go-rwx ;; esac
        [ $((0$(stat -L -c %a "$file") & others)) != 0 ] || continue
        chmod "$mode" "$file"
        fixed=$((fixed + 1))
    done < <(secret_files)
    echo "файлов с секретами: $(secret_files | grep -c . || true), права поправлены у $fixed"
}

apply_journal() {
    local file="$R/etc/systemd/journald.conf.d/90-april.conf"
    if [ ! -e "$file" ]; then
        put "$file" 644 $'[Journal]\nSystemMaxUse=500M'
        systemctl restart systemd-journald
    fi
    # Без этой папки журнал живёт в памяти. Права на неё раздаёт сам systemd
    if [ ! -d "$R/var/log/journal" ]; then
        mkdir -p "$R/var/log/journal"
        systemd-tmpfiles --create --prefix /var/log/journal
        systemctl restart systemd-journald
        journalctl --flush
    fi
    echo 'хранится на диске, предел задан'
}

apt_install() { apt-get install -y -q -o DPkg::Lock::Timeout=300 "$1" >/dev/null; }
apply_fail2ban() {
    if ! have fail2ban-client; then
        # needrestart после установки любого пакета сам перезапускает службы — Docker и база не должны попасть под него
        export DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1 NEEDRESTART_MODE=l
        # Списки пакетов на давно работающем сервере бывают старыми — обновить и повторить
        apt_install fail2ban || { apt-get update -qq -o DPkg::Lock::Timeout=300; apt_install fail2ban; }
    fi
    # Сроки и число попыток — как в пакете; чужой jail.local (бывает в образе хостера) не трогаем
    local file="$R/etc/fail2ban/jail.d/april.conf" via_iptables=$'\nbanaction = iptables-multiport'
    local body=$'[DEFAULT]\nignoreip = 127.0.0.1/8 ::1 10.10.0.0/24\n\n[sshd]\nenabled = true'
    # Однажды выбранный iptables остаётся, иначе повторный apply менял бы действие туда и обратно
    if grep -qs '^banaction' "$file"; then body+=$via_iptables; fi
    put "$file" 644 "$body"
    systemctl enable --quiet --now fail2ban
    # Служба отвечает не сразу после запуска
    wait_for fail2ban-client ping
    if [ "$CHANGED" = yes ]; then fail2ban-client reload >/dev/null; fi
    wait_for fail2ban-client status sshd
    # Блокировать нечем — переходим на iptables: он есть везде, где есть ufw или Docker, новых пакетов не нужно.
    # Смену действия fail2ban принимает только с перезапуском: после reload у охраны не остаётся ни одного
    if [ -n "$(ban_gap)" ]; then
        if ! grep -qs '^banaction' "$file"; then
            put "$file" 644 "$body$via_iptables"
            echo 'блокировка переведена на iptables'
        fi
        systemctl restart fail2ban
        wait_for fail2ban-client status sshd
        wait_for ban_ready || true # не дождались — об этом скажет проверка в конце
    fi
    echo 'работает, вход по SSH под охраной'
}

save_extra_ports() { # <список>
    mkdir -p "$R/etc/april"
    chmod 700 "$R/etc/april"
    put "$CONF" 600 "extra_ports=$1"
    echo "порты, открытые намеренно, сверх 22, 80 и 443: ${1:-нет}"
}

main() {
    local command="${1:-}" extra=''
    [ $# -eq 0 ] || shift
    while [ $# -gt 0 ]; do
        case "$command $1" in
            'check --tsv') TSV=yes; shift ;;
            'apply --extra-ports')
                [[ "${2:-}" =~ ^[0-9]{1,5}(,[0-9]{1,5})*$ ]] || die '--extra-ports: номера портов через запятую, например 8443,9000'
                extra="$2"; shift 2 ;;
            *) usage ;;
        esac
    done
    case "$command" in apply|check) ;; *) usage ;; esac
    [ "$(id -u)" = 0 ] || [ -n "$R" ] || die 'запускать от root'
    if [ "$command" = apply ]; then
        umask 022
        [ -z "$extra" ] || save_extra_ports "$extra"
        step 'замок на вход к контейнерам' apply_ingress
        step 'права на файлы с секретами' apply_secrets
        step 'системный журнал' apply_journal
        step 'fail2ban' apply_fail2ban
        printf '== проверка\n'
    fi
    run_check
    [ "$STEPS_FAILED" = 0 ] || FAILED=1
    exit "$FAILED"
}
# Всё в функциях, и stdin закрыт: при запуске через «bash -s» скрипт приходит по stdin, и любая программа,
# читающая stdin, съела бы его остаток
main "$@" </dev/null
