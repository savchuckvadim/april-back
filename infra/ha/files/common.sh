# Общее для скриптов infra/ha/files: пути и обращение к Syncthing на этом узле. Подключается через source.
FILES_HOME=/var/lib/april-files
FILES_STORAGE=/opt/april/back/storage
FILES_TRASH=/opt/april/back/storage-trash
FILES_FOLDER=april-storage
FILES_GUI=http://127.0.0.1:8384

files_api() { # <путь> [параметры curl…]
    local path="$1"; shift
    local key
    key="$(sed -n 's#.*<apikey>\(.*\)</apikey>.*#\1#p' "$FILES_HOME/config.xml")"
    curl -sS -m 20 -H "X-API-Key: $key" -H 'Content-Type: application/json' "$@" "$FILES_GUI$path"
}

files_wait_api() { # ждать, пока Syncthing ответит (до минуты)
    local i
    for i in $(seq 1 30); do
        files_api /rest/system/ping >/dev/null 2>&1 && return 0
        sleep 2
    done
    echo "Syncthing не ответил за минуту — journalctl -u april-files" >&2
    return 1
}
