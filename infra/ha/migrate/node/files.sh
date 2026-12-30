# shellcheck shell=bash
# Файлы и настройки старого прода на узле: storage, keys, .env бэка и фронта.
#   storage — кладётся на узел с копией, на остальные её довозит Syncthing (infra/ha/files);
#   keys и .env — Syncthing их не носит, раскладываются на каждый узел.
# Файл, которого нет в копии, не удаляется никогда: на узле он мог появиться сам. Заменённые файлы
# сохраняются: storage и keys — в storage-trash, настройки — в каталоге состояния узла.

SETTINGS_LIST=(back/.env 'back/apps/*/.env' front/.env 'front/apps/*/.env')

# shellcheck source=/dev/null
. "$HERE/../files/common.sh"
FILES_HOME="$ROOT$FILES_HOME"

# Числовое поле ответа Syncthing
api_number() { sed -n "s/.*\"$1\": *\([0-9]\{1,\}\).*/\1/p" <<<"$2" | head -n 1; }

# Отпечаток списка файлов: имя, размер, время. Syncthing переносит время, поэтому на сошедшихся узлах он один
files_sum() {
    (cd "$BACK/storage" && find . \( -path './.st*' -o -name '.syncthing.*' -o -name '.~lock.*' \) -prune -o -type f -printf '%P %s %T@\n') |
        sed 's/\.[0-9]*$//' | LC_ALL=C sort | sha256sum | cut -c1-16
}

check_files() {
    local status links peers state need errors
    status=$(files_api "/rest/db/status?folder=$FILES_FOLDER" 2>/dev/null || true)
    links=$(files_api /rest/system/connections 2>/dev/null || true)
    if [ -z "$status" ]; then bad 'Общая папка файлов' 'служба не отвечает'; return 0; fi
    peers=$(grep -o '"connected": *true' <<<"$links" | grep -c . || true)
    state=$(sed -n 's/.*"state": *"\([a-z-]*\)".*/\1/p' <<<"$status" | head -n 1)
    need=$(api_number needFiles "$status"); errors=$(api_number pullErrors "$status")
    val files_sum "$(files_sum)"
    if [ "$peers" = 2 ] && [ "$state" = idle ] && [ "$need" = 0 ] && [ "${errors:-0}" = 0 ]; then
        ok 'Общая папка файлов: узлы сошлись' "файлов $(api_number localFiles "$status")"
    else
        bad 'Общая папка файлов: узлы сошлись' "соседей на связи $peers из 2, ждут загрузки: ${need:-?}, ошибок: ${errors:-0}"
    fi
}
# Перечитать папку: Syncthing узнаёт о новых файлах сразу, а не через минуту
act_files_scan() {
    files_api "/rest/db/scan?folder=$FILES_FOLDER" -m 600 -X POST >&2 || refuse 'Общая папка файлов' 'служба не отвечает'
    ok 'Общая папка перечитана'
}

# Имена с буквой из двух знаков (так пишет macOS: «и» + «кратка») — к обычной записи. Syncthing другую не принимает:
# рядом с уже исправленным именем он видит второй такой же файл и держит ошибку на всей папке (проба 30.12.2026)
plain_names() { # <папка>
    perl -MUnicode::Normalize -MEncode -MFile::Find -MFile::Compare -e '
        finddepth({ no_chdir => 1, wanted => sub {
            my ($dir, $old) = m{^(.*)/([^/]+)$} or return;
            my $name = eval { decode("UTF-8", my $copy = $old, 1) } // return;
            my $new = encode("UTF-8", NFC($name));
            return if $new eq $old;
            if (-e "$dir/$new") {
                -f "$dir/$old" && -f "$dir/$new" && compare("$dir/$old", "$dir/$new") == 0 or die "два разных файла с одним именем: $dir/$new\n";
                unlink "$dir/$old" or die "$dir/$old: $!\n";
            } else { rename "$dir/$old", "$dir/$new" or die "$dir/$old: $!\n" }
            print "имя приведено к обычной записи: $new\n";
        } }, $ARGV[0])' "$1"
}

# На старом сервере ключи открыты на чтение всем. С его правами не переносим: на узле их читает только root
KEYS_MODE=--chmod=go-rwx

# Разложить storage и keys из копии на этом узле
job_files_place() {
    local stage="$ROOT/var/tmp/april-migrate-files" trash="$BACK/storage-trash" id left extra
    id=$(env_of "$COPY_DIR/info" files_id)
    [ -n "$id" ] || refuse 'Файлы из копии' 'проверенной копии нет — сначала шаг «Свежая копия»'
    [ "$(free_gb "$ROOT/var/tmp")" -ge 10 ] || refuse 'Место на диске' 'для распаковки файлов нужно 10 ГБ'
    rm -rf "$stage"; mkdir -p "$stage"
    # shellcheck disable=SC2064
    trap "rm -rf '$stage'" EXIT
    note 'распаковываю файлы копии'
    archive dump "$id" /files.tar | tar -x -C "$stage"
    [ -d "$stage/storage" ] && [ -n "$(ls -A "$stage/keys" 2>/dev/null)" ] || refuse 'Файлы из копии' 'в копии нет папки файлов или ключей — ничего не тронуто'

    plain_names "$stage/storage" >&2 || refuse 'Имена файлов в копии' 'привести к одной записи не получилось, причина — в журнале'

    note 'раскладываю'
    mkdir -p "$trash/.incoming"
    # --checksum: по размеру и времени rsync счёл бы разные файлы одинаковыми и пропустил
    rsync -a --checksum --backup --backup-dir="$trash/before-migrate" --temp-dir="$trash/.incoming" \
        --exclude=/.stfolder --exclude=/.stignore "$stage/storage/" "$BACK/storage/" >&2
    rsync -a --checksum "$KEYS_MODE" --backup --backup-dir="$trash/before-migrate-keys" "$stage/keys/" "$BACK/keys/" >&2
    rmdir "$trash/.incoming" 2>/dev/null || true
    (cd "$stage/keys" && find . -type f | sort | while read -r file; do printf '%s\t%s\n' "keys/${file#./}" "$(sha_of "$file")"; done) > "$COPY_DIR/keys.tsv"

    # Сверка тем же rsync без записи: что отличается от копии и чего в копии нет
    # Строки «send имя» и «del. имя»; у папок в конце косая черта
    rsync -an --checksum --delete --out-format='%o %n' --exclude=/.stfolder --exclude=/.stignore "$stage/storage/" "$BACK/storage/" > "$stage/differs" ||
        refuse 'Файлы старого прода разложены' 'сверить с копией не получилось, причина — в журнале'
    left=$(grep '^send ' "$stage/differs" | grep -cv '/$' || true)
    extra=$(grep '^del\. ' "$stage/differs" | grep -cv '/$' || true)
    if [ "$left" = 0 ]; then
        ok 'Файлы старого прода разложены' "$([ "$extra" = 0 ] || echo "на узле есть ещё $extra, которых в копии нет: они оставлены")"
    else
        bad 'Файлы старого прода разложены' "не совпадает файлов: $left"
    fi
}

sha_of() { sha256sum "$1" | cut -c1-16; }

# ---------- передача на другие узлы: архив в stdout, приём из stdin ----------
act_keys_export() { tar -C "$BACK" -cf - keys; }
act_settings_export() {
    local stage
    [ -s "$COPY_DIR/config.tar.gz" ] || { echo 'нет проверенной копии' >&2; exit 1; }
    stage=$(mktemp -d "$STATE/export.XXXXXX")
    # shellcheck disable=SC2064
    trap "rm -rf '$stage'" EXIT
    tar -xzf "$COPY_DIR/config.tar.gz" -C "$stage"
    # shellcheck disable=SC2046 # маски раскрывает оболочка
    (cd "$stage" && tar -cf - $(settings_files))
}
settings_files() { local pattern; for pattern in "${SETTINGS_LIST[@]}"; do compgen -G "$pattern" || true; done; }

# Берём из присланного только то, что ждём, и только обычные файлы
receive() { # <папка>
    mkdir -p "$1"
    tar -x --no-same-owner -C "$1"
}
act_keys_import() {
    local stage
    stage=$(mktemp -d "$STATE/import.XXXXXX")
    # shellcheck disable=SC2064
    trap "rm -rf '$stage'" EXIT
    receive "$stage"
    [ -n "$(find "$stage/keys" -type f 2>/dev/null | head -n 1)" ] || refuse 'Ключи приложений' 'пришли пустыми — ничего не тронуто'
    mkdir -p "$BACK/keys" "$BACK/storage-trash"
    rsync -a --checksum "$KEYS_MODE" --no-links --backup --backup-dir="$BACK/storage-trash/before-migrate-keys" "$stage/keys/" "$BACK/keys/" >&2
    ok 'Ключи приложений разложены'
}
act_settings_import() {
    local stage saved file count=0
    stage=$(mktemp -d "$STATE/import.XXXXXX")
    saved="$STATE/settings-before/$(date +%Y%m%d-%H%M%S)"
    # shellcheck disable=SC2064
    trap "rm -rf '$stage'" EXIT
    receive "$stage"
    [ -s "$stage/back/.env" ] && [ -s "$stage/front/.env" ] || refuse 'Настройки приложений' 'пришли неполными — ничего не тронуто'
    while read -r file; do
        [ -f "$stage/$file" ] && [ ! -L "$stage/$file" ] || continue
        cmp -s "$stage/$file" "$ROOT/opt/april/$file" && continue
        if [ -e "$ROOT/opt/april/$file" ]; then
            mkdir -p "$saved/$(dirname "$file")"
            cp -p "$ROOT/opt/april/$file" "$saved/$file"
        fi
        mkdir -p "$(dirname "$ROOT/opt/april/$file")"
        install -m 600 "$stage/$file" "$ROOT/opt/april/$file.new"
        mv "$ROOT/opt/april/$file.new" "$ROOT/opt/april/$file"
        count=$((count + 1))
    done < <(cd "$stage" && settings_files)
    # Файл настроек с ошибкой лучше увидеть сейчас, а не при запуске приложений
    back_compose config -q >&2 </dev/null || refuse 'Настройки приложений' 'не читаются; прежние сохранены на узле'
    ok 'Настройки приложений разложены' "обновлено файлов: $count"
}

# Отпечатки файлов: что должно лежать на каждом узле и что лежит. Содержимое не выводится.
act_expected_files() {
    local stage file
    stage=$(mktemp -d "$STATE/export.XXXXXX")
    # shellcheck disable=SC2064
    trap "rm -rf '$stage'" EXIT
    tar -xzf "$COPY_DIR/config.tar.gz" -C "$stage"
    (cd "$stage" && settings_files | while read -r file; do row "$file" "$(sha_of "$file")"; done)
    while IFS=$'\t' read -r file sum; do row "back/$file" "$sum"; done < "$COPY_DIR/keys.tsv"
}
act_placed_files() {
    local file
    (cd "$ROOT/opt/april" && { settings_files; find back/keys -type f; } | while read -r file; do row "$file" "$(sha_of "$file")"; done)
}
