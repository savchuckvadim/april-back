#!/usr/bin/env bash
# Разложить Alfacentr на узел: /var/www/html/alfacentr/{docker-compose.yml, docker-compose.ha.yml, .env, apps/back/.env}.
# Запускается с рабочей машины, на узле ничего не запускает и не перезапускает. Значения настроек на экран
# не выводит.
#
#   infra/ha/alfa/setup.sh <ssh-хост узла> <каталог репозитория Alfacentr> <файл .env бэка | keep> [<sha бэка> <sha фронта>]
#
#   первый раз:        setup.sh april-one ../../Alfacentr ./alfacentr.back.env <sha образа бэка> <sha образа фронта>
#   обновить compose:  setup.sh april-one ../../Alfacentr keep
#
# Файлы compose берутся из origin/main репозитория Alfacentr (перед этим делается git fetch).
# keep вместо файла — apps/back/.env на узле остаётся прежним.
# Корневой .env узла создаётся один раз, в режиме ожидания (APP_ROLE=standby), и больше не трогается: в нём
# роль узла и версии образов, которые меняют role.sh и выкладка (node/deploy-alfa.sh). Для первого раза
# нужны оба sha — полные номера коммитов, для которых в GHCR есть образы.
#
# Дальше: на узле `cd /var/www/html/alfacentr && docker compose pull && docker compose up -d`, проверка
# /api/health/ready на порту 8240, затем role.sh <узел> active — только когда старый бэк Alfacentr остановлен.
# После смены compose в репозитории Alfacentr этот скрипт запускают заново на каждом узле: выкладка сверяет
# отпечаток compose узла (node/ci-gate-alfa.sh, ping) с коммитом и отказывается, если он устарел.
set -euo pipefail

[ $# -eq 3 ] || [ $# -eq 5 ] || { sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'; exit 1; }
HOST="$1"; REPO="$2"; BACK_ENV="$3"; API_TAG="${4:-}"; FRONT_TAG="${5:-}"
HERE="$(cd "$(dirname "$0")" && pwd)"
die() { printf 'ОШИБКА: %s\n' "$*" >&2; exit 1; }
on() { ssh -o BatchMode=yes -o ConnectTimeout=20 "$HOST" "$@"; }

for tag in "$API_TAG" "$FRONT_TAG"; do
    [ -z "$tag" ] || [[ "$tag" =~ ^[0-9a-f]{40}$ ]] || die "версия образа — полный sha (40 знаков), получено «$tag»"
done
if [ "$BACK_ENV" != keep ]; then
    [ -s "$BACK_ENV" ] || die "нет файла $BACK_ENV"
    [ "$(tr -cd '\r' <"$BACK_ENV" | wc -c)" -eq 0 ] || die "в $BACK_ENV переводы строк Windows — нужен LF"
fi
git -C "$REPO" rev-parse --git-dir >/dev/null 2>&1 || die "$REPO — не репозиторий git"
git -C "$REPO" fetch --quiet origin main || die "не удалось обновить origin/main в $REPO"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/alfa-setup/apps/back"
for file in docker-compose.yml docker-compose.ha.yml; do
    # git show, а не файл из рабочей копии: там может быть незакоммиченное; tr — на случай autocrlf
    (cd "$REPO" && MSYS_NO_PATHCONV=1 git show "origin/main:$file") | tr -d '\r' >"$TMP/alfa-setup/$file"
    [ -s "$TMP/alfa-setup/$file" ] || die "в origin/main Alfacentr нет $file"
done
git -C "$REPO" rev-parse origin/main >"$TMP/alfa-setup/.compose-ref"
[ "$BACK_ENV" = keep ] || cp "$BACK_ENV" "$TMP/alfa-setup/apps/back/.env"

echo "== $HOST: compose Alfacentr из origin/main $(cut -c1-8 "$TMP/alfa-setup/.compose-ref")"
tar -C "$TMP" -czf - alfa-setup | on 'rm -rf /root/alfa-setup && umask 077 && tar -xzf - -C /root'
on "bash -s -- /root/alfa-setup ${API_TAG:-none} ${FRONT_TAG:-none}" <"$HERE/setup.node.sh"
