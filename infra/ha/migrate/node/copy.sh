# shellcheck shell=bash
# Копия старого прода на узле, где живёт архив (/opt/april-mirror), и загрузка её в кластер.
# Снимает копию прежний mirror.sh fetch; здесь — проверка, что копия свежая, целая и загружается.

archive() {
    RESTIC_REPOSITORY=$(env_of "$MIRROR_ENV" RESTIC_REPOSITORY) \
    RESTIC_PASSWORD_FILE=$(env_of "$MIRROR_ENV" RESTIC_PASSWORD_FILE) \
    RESTIC_CACHE_DIR="${RESTIC_CACHE_DIR:-/var/cache/restic}" restic "$@"
}
# «<секунды> <номер снимка>» последней копии части: db, files, config
last_snapshot() {
    local line
    line=$(archive snapshots latest --no-lock --tag "$1" --json | { grep -oE '"(time|short_id)":"[^"]*"' || true; } |
        cut -d'"' -f4 | paste -d' ' - - | sort | tail -n 1)
    [ -n "$line" ] || return 0
    printf '%s %s' "$(date -d "${line%% *}" +%s)" "${line#* }"
}
copy_busy() { systemctl is-active --quiet april-mirror-nightly.service; }

check_copy_ready() {
    local last age
    if [ ! -x "$KIT/host/mirror.sh" ] || [ ! -r "$MIRROR_ENV" ]; then bad 'Ночная копия настроена' 'на этом узле её нет — проверить, какой узел хранит копию'; return 0; fi
    if [ "$(env_of "$MIRROR_ENV" MIRROR_MODE)" != backup-only ]; then
        bad 'Ночная копия настроена' 'узел всё ещё работает как прежнее зеркало'
    elif [ "$(env_of "$MIRROR_ENV" PROD_SSH)" = local ]; then
        bad 'Ночная копия настроена' 'она уже снимается с узла, а не со старого прода'
    else
        ok 'Ночная копия настроена'
    fi
    last=$(last_snapshot db || true)
    if [ -z "$last" ]; then bad 'Последняя копия базы' 'в архиве нет ни одной'; return 0; fi
    age=$((($(now_epoch) - ${last%% *}) / 3600))
    if [ "$age" -le 26 ]; then ok 'Последняя копия базы' "снята $(msk_time "${last%% *}") МСК"; else bad 'Последняя копия базы' "ей $age ч — ночная копия не идёт"; fi
}

# Чем снимать копию с узла после переезда. Проверяется и до него: в день переезда чинить поздно.
check_own_copy_ready() {
    local export="$ROOT/opt/april-backup/backup-export.sh" settings="$ROOT/etc/april-backup/backup.env"
    if [ -x "$export" ] && cmp -s "$export" "$BACK/infra/backup/server/backup-export.sh" &&
        [ "$(env_of "$settings" DB_SOURCE)" = cluster ] &&
        cmp -s "$KIT/backup/backup-pull.sh" "$BACK/infra/backup/pull/backup-pull.sh" &&
        cmp -s "$KIT/backup/backup-verify.sh" "$BACK/infra/backup/pull/backup-verify.sh" &&
        cmp -s "$KIT/host/mirror.sh" "$BACK/infra/mirror-host/host/mirror.sh"; then
        if [ "$("$export" ping 2>/dev/null </dev/null || true)" = ok ]; then ok 'Копия с самого узла подготовлена'; else bad 'Копия с самого узла подготовлена' 'скрипты на месте, но база узла копию не отдаёт'; fi
    else
        bad 'Копия с самого узла подготовлена' 'скрипты или настройки не разложены (инструкция по копии из кластера, «Подготовить узел»)'
    fi
}

# Часть копии прямо со старого сервера: ping, redis-ping, redis
ask_old_server() { # <часть>
    ssh -i "$(env_of "$MIRROR_ENV" PROD_SSH_KEY)" -o BatchMode=yes -o ConnectTimeout=20 \
        -o ServerAliveInterval=15 -o ServerAliveCountMax=4 "$(env_of "$MIRROR_ENV" PROD_SSH)" "$1" </dev/null
}

# Можно ли прямо сейчас забрать копию со старого сервера
check_fetch() {
    check_copy_ready
    if copy_busy; then bad 'Ночное задание не мешает' 'копия снимается прямо сейчас — подождать конца'; else ok 'Ночное задание не мешает'; fi
    if [ "$(free_gb)" -ge 25 ]; then ok 'Место под копию' "свободно $(free_gb) ГБ"; else bad 'Место под копию' "свободно $(free_gb) ГБ, нужно 25"; fi
    if [ "$(env_of "$MIRROR_ENV" PROD_SSH)" != local ] && [ "$(ask_old_server ping 2>/dev/null || true)" = ok ]; then
        ok 'Старый сервер отдаёт копию'
    else
        bad 'Старый сервер отдаёт копию' 'не отвечает: сервер должен быть включён, остановлены только приложения'
    fi
}

job_copy_fetch() {
    ! copy_busy || refuse 'Ночное задание не мешает' 'копия снимается прямо сейчас — подождать конца'
    [ "$(env_of "$MIRROR_ENV" PROD_SSH)" != local ] || refuse 'Источник копии' 'это уже сам узел, а не старый прод'
    note 'забираю базу, файлы и настройки'
    "$KIT/host/mirror.sh" fetch >> "$ROOT/var/log/april-mirror.log" 2>&1 || refuse 'Копия снята' 'не получилась, причина — в журнале копий на узле'
    ok 'Копия снята'
}

# Проверенная копия не старше остановки прода?
copy_is_fresh() { # <секунды остановки>
    local taken
    taken=$(env_of "$COPY_DIR/info" db_time)
    [ -n "$taken" ] && [ "$taken" -gt "$1" ]
}
check_copy_proven() { # <секунды остановки>
    if [ ! -s "$COPY_DIR/info" ]; then bad 'Свежая копия проверена' 'проверенной копии нет'; return 0; fi
    val copy_time "$(env_of "$COPY_DIR/info" db_time)"
    val copy_tables "$(env_of "$COPY_DIR/info" tables)"
    val copy_rows "$(env_of "$COPY_DIR/info" rows)"
    if copy_is_fresh "$1"; then
        ok 'Копия снята после остановки старого прода' "$(msk_time "$(env_of "$COPY_DIR/info" db_time)") МСК"
    else
        bad 'Копия снята после остановки старого прода' "она от $(msk_time "$(env_of "$COPY_DIR/info" db_time)") МСК, прод остановлен $(msk_time "$1") МСК — изменения между ними потерялись бы"
    fi
    if [ -s "$COPY_DIR/$SCHEMA.sql.gz" ] && [ -s "$COPY_DIR/counts.tsv" ] && [ -s "$COPY_DIR/config.tar.gz" ]; then
        ok 'Копия загружается без ошибок' "таблиц $(env_of "$COPY_DIR/info" tables), строк $(env_of "$COPY_DIR/info" rows)"
    else
        bad 'Копия загружается без ошибок' 'проверенной копии не хватает частей'
    fi
}
act_copy_counts() {
    [ -s "$COPY_DIR/counts.tsv" ] || refuse 'Счёт строк в копии' 'проверенной копии нет'
    while IFS=$'\t' read -r table rows; do row "$table" "$rows"; done < "$COPY_DIR/counts.tsv"
}

# ---------- проба копии во временной MySQL ----------
TRIAL=april-migrate-trial
trial_shell() { docker exec -i "$TRIAL" mysql -uroot -N -B --max-allowed-packet=1G; }
trial_clean() { docker rm -f "$TRIAL" >/dev/null 2>&1 || true; rm -rf "$ROOT/var/tmp/april-migrate-trial"; }
# Настройки — как у узла кластера: копия, которую он не примет, должна не пройти уже здесь
trial_start() {
    local data="$ROOT/var/tmp/april-migrate-trial" packet deadline
    open_db
    packet=$(db_query 'SELECT @@global.max_allowed_packet')
    trial_clean; mkdir -p "$data"
    docker run -d --name "$TRIAL" --network none --cpus 2 --memory 2g --memory-swap 2g \
        -e MYSQL_ALLOW_EMPTY_PASSWORD=yes -v "$data:/var/lib/mysql" \
        "$(docker inspect -f '{{.Config.Image}}' "$MYSQL_CONTAINER")" \
        --skip-log-bin --event-scheduler=OFF "--max-allowed-packet=$packet" --innodb-buffer-pool-size=512M \
        --innodb-flush-log-at-trx-commit=2 --innodb-doublewrite=OFF \
        --disabled-storage-engines=MyISAM,BLACKHOLE,FEDERATED,ARCHIVE >/dev/null
    # Первый запуск поднимает MySQL дважды; по TCP отвечает только второй, настоящий
    deadline=$(($(now_epoch) + 300))
    until docker exec "$TRIAL" mysql -h 127.0.0.1 -uroot -e 'SELECT 1' >/dev/null 2>&1 </dev/null; do
        [ "$(now_epoch)" -lt "$deadline" ] || refuse 'Проба копии' 'временная база не запустилась за 5 минут'
        sleep 2
    done
}

job_copy_prove() { # <секунды остановки>
    local new="$COPY_DIR.new" part found db_time files_id other tables rows
    [ "$(free_gb)" -ge 20 ] || refuse 'Место под пробу копии' "свободно $(free_gb) ГБ, нужно 20"
    trap trial_clean EXIT
    rm -rf "$new"; mkdir -p "$new"
    for part in db files config; do
        found=$(last_snapshot "$part")
        [ -n "$found" ] || refuse 'Копия полная' 'в архиве нет одной из частей: базы, файлов или настроек'
        [ "${found%% *}" -gt "$1" ] || refuse 'Копия снята после остановки старого прода' "часть копии от $(msk_time "${found%% *}") МСК — раньше остановки"
        printf '%s_time=%s\n%s_id=%s\n' "$part" "${found%% *}" "$part" "${found#* }" >> "$new/info"
    done
    db_time=$(env_of "$new/info" db_time); files_id=$(env_of "$new/info" files_id)

    note 'достаю базу и настройки из архива'
    { archive dump "$(env_of "$new/info" db_id)" /mysql.sql | gzip -1 > "$new/$SCHEMA.sql.gz" &&
        archive dump "$(env_of "$new/info" config_id)" /config.tar.gz > "$new/config.tar.gz"; } ||
        refuse 'Копия достаётся из архива' 'не достаётся, причина — в журнале'
    case "$(gunzip -c "$new/$SCHEMA.sql.gz" | tail -n 1)" in
        '-- Dump completed'*) ok 'Копия базы дописана до конца' "$(msk_time "$db_time") МСК" ;;
        *) refuse 'Копия базы дописана до конца' 'она оборвана на середине — снять заново' ;;
    esac
    # В копии только база приложений: чужая или служебная база затёрла бы лишнее при загрузке
    other=$(gunzip -c "$new/$SCHEMA.sql.gz" | { grep -aE '^(CREATE DATABASE|USE) ' || true; } | { grep -oE '`[^`]+`' || true; } | sort -u | paste -sd' ' -)
    [ "$other" = "\`$SCHEMA\`" ] || refuse 'В копии только база приложений' "в ней: ${other:-ничего}"
    tar -tzf "$new/config.tar.gz" > "$new/config.list" || refuse 'Настройки в копии' 'архив настроек оборван'
    { grep -qx 'back/.env' "$new/config.list" && grep -qx 'front/.env' "$new/config.list"; } || refuse 'Настройки в копии' 'нет настроек приложений или страниц'
    note 'читаю архив файлов до конца'
    files=$(archive dump "$files_id" /files.tar | tar -t | grep -cv '/$') || refuse 'Файлы в копии целы' 'архив файлов оборван или пуст — снять заново'
    ok 'Файлы и настройки в копии целы' "файлов $files"

    note 'загружаю копию во временную базу'
    trial_start
    gunzip -c "$new/$SCHEMA.sql.gz" | trial_shell >&2 || refuse 'Копия загружается без ошибок' 'временная база её не приняла, причина — в журнале'
    count_tables trial_shell > "$new/counts.tsv"
    tables=$(grep -c . "$new/counts.tsv" || true)
    rows=$(awk -F'\t' '{ s += $2 } END { printf "%.0f", s }' "$new/counts.tsv")
    { [ "$tables" -gt 0 ] && [ "$rows" -gt 0 ]; } || refuse 'Копия загружается без ошибок' "таблиц $tables, строк $rows"
    printf 'tables=%s\nrows=%s\nfiles=%s\nsum=%s\n' "$tables" "$rows" "$files" "$(sha256sum "$new/$SCHEMA.sql.gz" | cut -d' ' -f1)" >> "$new/info"

    # Прежняя проверенная копия остаётся рядом; эта хранится и после чистки архива — путь назад
    rm -rf "$COPY_DIR.previous"
    [ ! -d "$COPY_DIR" ] || mv "$COPY_DIR" "$COPY_DIR.previous"
    mv "$new" "$COPY_DIR"
    ok 'Копия загружается без ошибок' "таблиц $tables, строк $rows"
}

# ---------- загрузка в кластер: база заменяется целиком, только через главный узел ----------
job_db_load() { # <секунды остановки> <адрес главного узла>
    local answer role readonly_flag online writers
    check_idle fresh
    check_apps_stopped
    [ "$FAILED" = 0 ] || exit 1
    copy_is_fresh "$1" || refuse 'Копия снята после остановки старого прода' 'нет — база не тронута'
    note 'сверяю копию с отпечатком'
    [ "$(sha256sum "$COPY_DIR/$SCHEMA.sql.gz" | cut -d' ' -f1)" = "$(env_of "$COPY_DIR/info" sum)" ] || refuse 'Копия не изменилась после проверки' 'изменилась — база не тронута'
    open_db
    answer=$(db_query "SELECT member_role, @@global.super_read_only,
        (SELECT COUNT(*) FROM performance_schema.replication_group_members WHERE member_state = 'ONLINE'),
        (SELECT COUNT(*) FROM performance_schema.processlist WHERE user = '$APP_DB_USER')
        FROM performance_schema.replication_group_members WHERE member_id = @@server_uuid" "$2") || refuse 'Главная база отвечает' 'не отвечает — база не тронута'
    IFS=$'\t' read -r role readonly_flag online writers <<<"$answer"
    { [ "$role" = PRIMARY ] && [ "$readonly_flag" = 0 ] && [ "$online" = 3 ]; } || refuse 'Загрузка идёт через главный узел' 'главный сменился или не все узлы в строю — база не тронута'
    [ "$writers" = 0 ] || refuse 'В базу никто не пишет' "у приложений открыто соединений: $writers — база не тронута"

    note 'заменяю базу'
    db_query "DROP DATABASE IF EXISTS \`$SCHEMA\`" "$2"
    # Кластеру нужен ключ у каждой таблицы; у одной на старом проде его нет — MySQL добавит скрытый
    gunzip -c "$COPY_DIR/$SCHEMA.sql.gz" |
        db_shell -h "$2" --init-command='SET SESSION sql_generate_invisible_primary_key = ON' --max-allowed-packet=1G >&2 ||
        refuse 'База загружена в кластер' 'загрузка оборвалась: в кластере неполная база. Запустить шаг ещё раз — загрузка начнётся заново'
    ok 'База загружена в кластер'
}

# ---------- после переезда: копия снимается с самого узла ----------
SOURCE_BEFORE="$STATE/copy-source-before"
act_copy_source() { # <own|old>
    local now new="$MIRROR_ENV.new" want
    now=$(env_of "$MIRROR_ENV" PROD_SSH)
    if [ "$1" = own ]; then
        [ "$now" = local ] || printf 'PROD_SSH=%s\n' "$now" > "$SOURCE_BEFORE"
        want=local
    else
        [ -s "$SOURCE_BEFORE" ] || { ok 'Источник копии' 'не меняли'; return 0; }
        want=$(env_of "$SOURCE_BEFORE" PROD_SSH)
    fi
    awk -v want="$want" '/^PROD_SSH=/ { print "PROD_SSH=" want; next } { print }' "$MIRROR_ENV" > "$new"
    chmod 600 "$new" && mv "$new" "$MIRROR_ENV"
    [ "$(env_of "$MIRROR_ENV" PROD_SSH)" = "$want" ] || refuse 'Источник копии' 'настройка не записалась'
    ok 'Источник копии' "$([ "$1" = own ] && echo 'сам узел' || echo 'снова старый прод')"
}

# Копия и проба восстановления — прежними командами, вместе с их сообщениями владельцу
job_copy_own() {
    local started last
    started=$(now_epoch)
    ! copy_busy || refuse 'Ночное задание не мешает' 'копия снимается прямо сейчас — подождать конца'
    [ "$(env_of "$MIRROR_ENV" PROD_SSH)" = local ] || refuse 'Источник копии' 'всё ещё старый прод'
    # Код возврата не решает: сбой отправки в бакет тоже даёт ошибку. Решает сам архив
    "$KIT/host/mirror.sh" nightly >> "$ROOT/var/log/april-mirror.log" 2>&1 || note 'ночной цикл завершился с ошибкой'
    last=$(last_snapshot db)
    if [ -n "$last" ] && [ "${last%% *}" -ge "$started" ]; then ok 'Первая копия с узла снята' "$(msk_time "${last%% *}") МСК"; else refuse 'Первая копия с узла снята' 'в архиве её нет, причина — в журнале копий на узле'; fi
    check_offsite "$started"
    if "$KIT/host/mirror.sh" verify >> "$ROOT/var/log/april-mirror.log" 2>&1; then
        ok 'Проба восстановления' "$(cat "$ROOT/var/lib/april-mirror/verify-last" 2>/dev/null || true)"
    else
        bad 'Проба восстановления' "$(cat "$ROOT/var/lib/april-mirror/verify-last" 2>/dev/null || echo 'не прошла')"
    fi
}

check_first_copy() {
    local last
    if [ "$(env_of "$MIRROR_ENV" PROD_SSH)" = local ]; then ok 'Ночная копия снимается с самого узла'; else bad 'Ночная копия снимается с самого узла' 'всё ещё со старого прода'; fi
    last=$(last_snapshot db)
    if [ -n "$last" ] && [ $(($(now_epoch) - ${last%% *})) -le 86400 ]; then ok 'Копия с узла в архиве' "$(msk_time "${last%% *}") МСК"; else bad 'Копия с узла в архиве' 'свежей нет'; fi
}

# Итог отправки в бакет пишет backup-offsite.sh: и удачу («в бакете N снимков»), и причину сбоя
check_offsite() { # <секунды, раньше которых итог — прошлый>
    local file="$ROOT/var/lib/april-mirror/offsite-last" said
    said=$(cat "$file" 2>/dev/null || true)
    if [ -n "$said" ] && [ "$(stat -c %Y "$file")" -ge "$1" ] && [[ "$said" == 'в бакете '* ]]; then
        ok 'Копия ушла в облако' "$said"
    else
        bad 'Копия ушла в облако' "не ушла: ${said:-итога нет}"
    fi
}

# ---------- путь назад: копия данных с узлов ----------
job_back_export() {
    local since dir dump_options tables rows files
    check_idle any
    check_apps_stopped
    [ "$FAILED" = 0 ] || exit 1
    since=$(cat "$ACTIVATED" 2>/dev/null || true)
    [ -n "$since" ] || refuse 'Копия данных с узлов' 'этот узел в работу не включали — забирать нечего'
    [ "$(free_gb)" -ge 10 ] || refuse 'Место под копию' "свободно $(free_gb) ГБ, нужно 10"
    dir="$STATE/rollback/$(date +%Y%m%d-%H%M%S)"; mkdir -p "$dir"
    open_db
    [ "$(db_query "SELECT member_state FROM performance_schema.replication_group_members WHERE member_id = @@server_uuid")" = ONLINE ] || refuse 'База узла в строю' 'нет — копия была бы неполной'
    note 'снимаю базу'
    # Как backup-export.sh; скрытый ключ, добавленный при загрузке, старой базе не нужен
    dump_options=(--single-transaction --quick --routines --triggers --events --hex-blob
        --set-gtid-purged=OFF --no-tablespaces --skip-generated-invisible-primary-key)
    MYSQL_PWD="$DB_PASSWORD" docker exec -e MYSQL_PWD "$MYSQL_CONTAINER" mysqldump -uroot "${dump_options[@]}" \
        --databases "$SCHEMA" </dev/null | gzip -6 > "$dir/$SCHEMA.sql.gz"
    case "$(gunzip -c "$dir/$SCHEMA.sql.gz" | tail -n 1)" in
        '-- Dump completed'*) ;;
        *) refuse 'База узлов сохранена' 'копия оборвана на середине' ;;
    esac
    count_tables db_shell > "$dir/counts.tsv"
    tables=$(grep -c . "$dir/counts.tsv" || true)
    rows=$(awk -F'\t' '{ s += $2 } END { printf "%.0f", s }' "$dir/counts.tsv")
    ok 'База узлов сохранена' "таблиц $tables, строк $rows"
    note 'собираю файлы, появившиеся после переезда'
    (cd "$BACK" && find storage -type f -newermt "@$since" ! -path 'storage/.st*' ! -name '.syncthing.*' ! -name '.~lock.*' | sort) > "$dir/new-files.txt"
    files=$(grep -c . "$dir/new-files.txt" || true)
    tar -C "$BACK" -czf "$dir/new-files.tar.gz" -T "$dir/new-files.txt"
    ok 'Новые файлы собраны' "файлов $files"
    val back_dir "${dir#"$ROOT"}"
    ok 'Где лежит' "${dir#"$ROOT"} на этом узле: база, список новых файлов и архив с ними"
}
check_back_copy() {
    local dir
    # Папки ещё нет — find отвечает ошибкой; это «копии нет», а не обрыв проверки
    dir=$(find "$STATE/rollback" -mindepth 1 -maxdepth 1 -type d 2>/dev/null | sort | tail -n 1 || true)
    if [ -n "$dir" ] && [ -s "$dir/$SCHEMA.sql.gz" ] && [ -e "$dir/new-files.tar.gz" ]; then
        ok 'Копия данных с узлов на месте' "${dir#"$ROOT"}"
    else
        bad 'Копия данных с узлов на месте' 'её нет — сначала предыдущий шаг'
    fi
}
