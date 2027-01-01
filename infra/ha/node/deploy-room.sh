#!/usr/bin/env bash
# Место на диске узла под новую версию образов. Подключается (source) скриптами deploy-back.sh и
# deploy-front.sh; порядок у обоих один: чистка старых версий → проверка свободного места → скачивание.
#
#   deploy_make_room <бэк|фронт>   перед первым скачиванием и до любых изменений на узле
#   deploy_clean_images            в конце выкладки
#
# DEPLOY_MIN_FREE_GB — сколько гигабайт должно остаться свободными на разделе Docker после чистки
# (по умолчанию 25): полный выпуск бэка занимает до 14 ГБ, фронта — до 16 ГБ (замер 01.01.2027).
# Места меньше — выкладка завершается с ошибкой, узел не тронут: задание в GitHub становится красным,
# следующие узлы не обновляются. Диск, забитый наполовину скачанными образами, останавливает базу и
# приложения узла — отказ от выкладки дешевле.

DEPLOY_MIN_FREE_GB="${DEPLOY_MIN_FREE_GB:-25}"

# Старые версии образов: свой скрипт узла (ставит bootstrap.sh), без него — только безымянные слои
deploy_clean_images() {
    if command -v april-image-clean >/dev/null; then april-image-clean || true; else docker image prune -f >/dev/null || true; fi
}

# Свободно на разделе, где Docker держит образы, в целых гигабайтах; пусто — узнать не удалось
deploy_free_gb() {
    local root
    root="$(docker info --format '{{.DockerRootDir}}' 2>/dev/null)" || root=""
    df --output=avail -BG "${root:-/}" 2>/dev/null | tail -n 1 | tr -dc '0-9'
}

deploy_make_room() { # <что выкладываем: бэк|фронт>
    local what="$1" free
    [[ "$DEPLOY_MIN_FREE_GB" =~ ^[0-9]+$ ]] || {
        echo "ОШИБКА: DEPLOY_MIN_FREE_GB — целое число гигабайт, получено «$DEPLOY_MIN_FREE_GB» — узел не тронут ($what)" >&2
        return 1
    }
    deploy_clean_images
    free="$(deploy_free_gb)"
    [ -n "$free" ] || {
        echo "ОШИБКА: не удалось узнать свободное место на диске — узел не тронут ($what)" >&2
        return 1
    }
    if [ "$free" -lt "$DEPLOY_MIN_FREE_GB" ]; then
        echo "ОШИБКА: свободно $free ГБ, нужно не меньше $DEPLOY_MIN_FREE_GB — узел не тронут ($what). На узле: df -h и docker system df" >&2
        return 1
    fi
    echo "место на диске: свободно $free ГБ, нужно не меньше $DEPLOY_MIN_FREE_GB"
}
