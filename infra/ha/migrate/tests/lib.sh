# shellcheck shell=bash
# Песочница для проверок: три «узла» — папки, вместо ssh, docker, curl и прочего — заглушки из stubs/.

export DB_SECRET='db-Secret-9f2' APP_SECRET='app-Secret-7c1' OLD_DB_SECRET='old-Secret-3e8'
PASSED=0; FAILED_NAMES=()

pass() { PASSED=$((PASSED + 1)); printf '  ok   %s\n' "$1"; }
fail() { FAILED_NAMES+=("$CASE: $1"); printf '  НЕТ  %s\n' "$1"; [ -z "${2:-}" ] || printf '       %s\n' "$2"; }

# ---------- запуск ----------
# m <аргументы migrate.sh>: ответ в $OUT, код в $RC
m() { RC=0; OUT=$(bash "$HERE/../migrate.sh" "$@" 2>"$SIM/stderr") || RC=$?; printf '%s\n' "$OUT" >> "$SIM/all-output"; }
# expect <название> <код> <выражение JavaScript над ответом j>
expect() {
    local said
    if [ "$RC" != "$2" ]; then fail "$1" "код $RC вместо $2: ${OUT:0:300} $(head -c 300 "$SIM/stderr")"; return 0; fi
    if said=$(node "$HERE/json.cjs" "$3" <<<"$OUT" 2>&1); then pass "$1"; else fail "$1" "$said: ${OUT:0:600}"; fi
}
check_that() { # <название> <команда…>
    local name="$1"; shift
    if "$@"; then pass "$name"; else fail "$name"; fi
}
not() { ! "$@"; }
# on_node <действие…>: одно действие прямо на узле $ON_NODE; ответ в $OUT, код в $RC
ON_NODE=1
on_node() { RC=0; OUT=$(MIGRATE_NODE_ROOT="$SIM/node$ON_NODE" PATH="$STUBS/node:$NODE_EXTRA$PATH" bash "$NODE_STEP" "$@" 2>"$SIM/stderr" </dev/null) || RC=$?; printf '%s\n' "$OUT" >> "$SIM/all-output"; }
said() { grep -qF "$(printf 'item\t%s\t%s\t%s' "$1" "$2" "$3")" <<<"$OUT"; } # <ok|fail> <название> <подробности>
state_is() { [ "$(sed -n 's/^state=//p' "$SIM/state/steps/$1.state" 2>/dev/null)" = "$2" ]; }
MARKS_STOP=(--checked 'Приложения на старом сервере остановлены и сами не запустятся' --checked 'Выкладка на старый сервер выключена')
MARKS_SMOKE=(--checked 'Страницы и отчёты открываются, вход работает' --checked 'Последние записи старого прода на месте, новая запись сохраняется'
    --checked 'Письмо с каждого узла дошло до ящика')

# ---------- песочница ----------
make_node() { # <номер>
    local r="$SIM/node$1" back
    back="$r/opt/april/back"
    mkdir -p "$r"/{sim,proc,etc/april,opt/april/cluster,opt/april/nginx/sites.d,opt/april/nginx/certs,var/tmp,var/log/journal,var/run,var/lib/april-files,run/lock} \
        "$back"/{keys,apps/bot,storage/public/site-media/platform} "$r/opt/april/front/apps/sales"
    echo "node=$1" > "$r/etc/april/node"
    # Для проверки безопасности; остальное о сервере по умолчанию отвечают заглушки
    printf 'root:x:0:0:root:/root:/bin/bash\nsync:x:4:65534:sync:/bin:/bin/sync\nnobody:x:65534:65534:nobody:/nonexistent:/usr/sbin/nologin\n' > "$r/etc/passwd"
    echo '-A DOCKER-USER -i eth0 -m conntrack --ctstate NEW -m comment --comment april-ingress -j DROP' > "$r/sim/docker-user"
    printf 'cluster-mysql-1|\napp-bot|127.0.0.1:8335->3000/tcp, 10.10.0.%s:8335->3000/tcp\n' "$1" > "$r/sim/docker-ports"
    printf 'MYSQL_ROOT_PASSWORD=%s\nREDIS_PASSWORD=%s\n' "$DB_SECRET" "$DB_SECRET" > "$r/opt/april/cluster/.env"
    printf 'DATABASE_URL=mysql://root:%s@10.9.9.9/online\nAPP_KEY=%s\n' "$OLD_DB_SECRET" "$APP_SECRET" > "$back/.env"
    printf 'MAIL_HOST=mail.example\nMAIL_PORT=465\nMAIL_LOGIN=box@mail.example\nMAIL_PASSWORD="%s"\n' "$APP_SECRET" >> "$back/.env"
    echo 'API_ONLINE_URL=http://portal-map.example/api' >> "$back/.env"
    printf 'APP_ROLE=standby\nHA_DATABASE_URL=mysql://april_app:%s@mysql-router:6446/online\n' "$DB_SECRET" > "$back/node.env"
    printf 'EVENT_SALES_HOST_PORT=8334\nBOT_HOST_PORT=8335\nREDIS_HOST_PORT=6228\n' > "$back/ports.env"
    echo "TOKEN=$APP_SECRET" > "$back/apps/bot/.env"
    echo 'A=1' > "$r/opt/april/front/.env"; echo 'B=1' > "$r/opt/april/front/apps/sales/.env"
    echo '{"key":"old"}' > "$back/keys/key.json"
    echo 'картинка' > "$back/storage/public/site-media/platform/pic.txt"
    touch -d '2026-12-24 10:00' "$back/storage/public/site-media/platform/pic.txt"
    printf 'api.example api 8334\nbot.example api 8335\npages.example front 5031\n' > "$r/opt/april/nginx/sites.d/all.sites"
    : > "$r/opt/april/nginx/certs/fullchain.pem"
    echo '<apikey>k</apikey>' > "$r/var/lib/april-files/config.xml"
    printf 'app-bot|bot|ghcr.io/x/april-bot:1f3d07da9|running\napp-event-sales|event-sales|ghcr.io/x/april-event-sales:1f3d07da9|running\n' > "$r/sim/back"
    printf 'front-sales|sales|ghcr.io/x/front-sales:aaa|running\n' > "$r/sim/front"
    echo standby > "$r/sim/role.bot"; echo standby > "$r/sim/role.event-sales"
    echo closed > "$r/sim/egress"; echo 80 > "$r/sim/free"
    printf 'MemTotal:       12000000 kB\nMemAvailable:    8000000 kB\n' > "$r/proc/meminfo"
}

make_copy_kit() { # узел с ночной копией
    local r="$SIM/node2" repo="$HERE/../../../.."
    mkdir -p "$r"/etc/{april-mirror,april-backup} "$r"/opt/april-mirror/kit/{host,backup} "$r/opt/april-backup" "$r/var/lib/april-mirror" \
        "$r"/opt/april/back/infra/{backup/server,backup/pull,mirror-host/host}
    printf 'MIRROR_MODE=backup-only\nPROD_SSH=backup@old\nPROD_SSH_KEY=/k\nRESTIC_REPOSITORY=/r\nRESTIC_PASSWORD_FILE=/p\n' > "$r/etc/april-mirror/mirror.env"
    printf 'DB_SOURCE=cluster\n' > "$r/etc/april-backup/backup.env"
    # Часть копии выгрузка берёт так же, как настоящая: сперва из SSH_ORIGINAL_COMMAND (она сама — принудительная
    # команда ключа копий), потом из аргумента. Чужая команда в этой переменной — «неизвестная часть»
    printf '%s\n' '#!/usr/bin/env bash' 'case "${SSH_ORIGINAL_COMMAND:-${1:-}}" in ping) echo ok ;; *) echo "неизвестная команда" >&2; exit 1 ;; esac' \
        > "$r/opt/april-backup/backup-export.sh"
    chmod +x "$r/opt/april-backup/backup-export.sh"
    cp "$r/opt/april-backup/backup-export.sh" "$r/opt/april/back/infra/backup/server/"
    cp "$repo"/infra/backup/pull/backup-{pull,verify}.sh "$r/opt/april-mirror/kit/backup/"
    cp "$repo"/infra/backup/pull/backup-{pull,verify}.sh "$r/opt/april/back/infra/backup/pull/"
    cat > "$r/opt/april-mirror/kit/host/mirror.sh" <<'KIT'
#!/usr/bin/env bash
case "$1" in
    fetch|nightly) for part in db files config; do date +%s > "$SIM/archive/$part.time"; done
        [ "$1" = fetch ] || echo 'в бакете 3 снимка' > "$MIGRATE_NODE_ROOT/var/lib/april-mirror/offsite-last"
        # часы заглушки идут медленнее настоящих: «позже остановки» — это хотя бы следующая секунда
        for part in db files config; do echo $(($(cat "$SIM/archive/$part.time") + 2)) > "$SIM/archive/$part.time"; done ;;
    verify) echo 'восстановлена: 3 таблицы' > "$MIGRATE_NODE_ROOT/var/lib/april-mirror/verify-last" ;;
esac
KIT
    chmod +x "$r/opt/april-mirror/kit/host/mirror.sh"
    cp "$r/opt/april-mirror/kit/host/mirror.sh" "$r/opt/april/back/infra/mirror-host/host/mirror.sh"
}

make_archive() { # копия старого прода: в ней свежее, чем на узлах
    local a="$SIM/archive" stage="$SIM/stage"
    mkdir -p "$a" "$stage"/{storage/public/site-media/platform,keys} "$stage/config"/{back/apps/bot,front/apps/sales}
    printf 'deals\t120\nusers\t7\ntelescope\t0\n' > "$SIM/old-tables"
    "$STUBS/make-dump" "$SIM/old-tables" > "$a/mysql.sql"
    echo 'картинка новее' > "$stage/storage/public/site-media/platform/pic.txt"
    echo 'новый файл' > "$stage/storage/new.txt"
    echo '{"key":"new"}' > "$stage/keys/key.json"
    tar -C "$stage" -cf "$a/files.tar" storage keys
    cp "$SIM/node1/opt/april/back/.env" "$stage/config/back/.env"; echo 'NEW_SETTING=1' >> "$stage/config/back/.env"
    echo "TOKEN=$APP_SECRET" > "$stage/config/back/apps/bot/.env"
    echo 'A=2' > "$stage/config/front/.env"; echo 'B=1' > "$stage/config/front/apps/sales/.env"
    tar -C "$stage/config" -czf "$a/config.tar.gz" back front
    for part in db files config; do echo $(($(date +%s) - 36000)) > "$a/$part.time"; done
}

# Redis старого прода. Как в снимке: начинается с REDIS, без последней строки считается недописанным. Строка
# ключа — база, срок жизни (0 — нет), задач (у очередей), имя. Больше 200 ключей — чтобы вышло три сотни
make_old_redis() {
    {   echo REDIS0012
        printf '0\t0\t0\tcache:kpi:%s\n' {1..204}
        printf '0\t3600\t0\tlock:nightly\n0\t60\t0\tсессия "владельца" и '"'1'"'\n1\t0\t0\tпортал с пробелом\n0\t0\t0\tportal-notes:1\n'
        printf '0\t0\t3\tbull:calls:wait\n0\t0\t2\tbull:calls:delayed\n0\t0\t0\tbull:calls:1\n'
        printf '0\t36000\t0\tportal_example.bitrix24.ru\n1\t60\t0\tportal_refresh_example.bitrix24.ru\n'
        echo EOF; } > "$SIM/old-redis"
}

new_sim() { # чистая песочница, старый прод работает, узлы ждут
    local n
    SIM=$(mktemp -d "$BASE/sim.XXXXXX"); export SIM
    mkdir -p "$SIM/db"
    for n in 1 2 3; do make_node "$n"; done
    make_copy_kit
    make_archive
    make_old_redis
    printf '0\t0\t0\tслед проверки\n' > "$SIM/redis-main"
    printf 'deals\t100\nusers\t5\n' > "$SIM/db/online"
    echo 200 > "$SIM/old-code"; echo 0 > "$SIM/leftover-jobs"; echo 203.0.113.9 > "$SIM/dns"
    cat > "$SIM/migrate.env" <<SETTINGS
MIGRATE_ARMED=yes
MIGRATE_STATE_DIR=$SIM/state
MIGRATE_NODES="
1|node1|Первый|198.51.100.1
2|node2|Второй|198.51.100.2
3|node3|Третий|198.51.100.3
"
MIGRATE_COPY_NODE=2
MIGRATE_OLD_ADDRESSES="203.0.113.9"
MIGRATE_OLD_NAMES="api.example pages.example"
MIGRATE_CONTROL_NAME=control.example
MIGRATE_DNS_NAMES="api.example pages.example"
MIGRATE_DNS_SERVERS="192.0.2.53"
MIGRATE_POLL_SEC=2
MIGRATE_NODE_SCRIPT=/opt/april/back/infra/ha/migrate/node-step.sh
SETTINGS
    export MIGRATE_ENV="$SIM/migrate.env"
}
setting() { printf '%s\n' "$1" >> "$SIM/migrate.env"; }

# Дойти до шага <шаг>, не проверяя по дороге: каждый шаг должен пройти
reach() {
    local id
    for id in ready old-prod-stop final-copy load-data activate smoke dns after; do
        [ "$id" != "$1" ] || return 0
        ! state_is "$id" done || continue
        case "$id" in
            old-prod-stop) echo 502 > "$SIM/old-code"; m confirm "$id" --yes "${MARKS_STOP[@]}" ;;
            smoke) m confirm "$id" --yes "${MARKS_SMOKE[@]}" ;;
            dns) printf '198.51.100.1\n198.51.100.3\n' > "$SIM/dns"; m confirm "$id" --yes --checked 'Имена сайтов направлены на узлы' ;;
            *) m run "$id" --yes ;;
        esac
        [ "$RC" = 0 ] || { fail "дойти до шага $1" "$id: код $RC ${OUT:0:500} $(tail -n 5 "$SIM/state/steps/$id.log" 2>/dev/null)"; return 1; }
    done
}
