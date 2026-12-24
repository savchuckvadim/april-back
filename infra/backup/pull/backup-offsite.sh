#!/usr/bin/env bash
# Отправляет снимки из местного архива restic во второй архив вне наших серверов
# (Yandex Object Storage). Пропадёт сервер с местным архивом — копии останутся в бакете.
#
# Архив в бакете — отдельный архив restic со своим паролем (OFFSITE_PASSWORD_FILE).
# Пароль лежит на сервере и у владельца в менеджере паролей: без него копию из бакета не открыть.
# restic copy отправляет только снимки, которых в бакете ещё нет, и только новые куски данных.
#
# В бакете хранить не меньше снимков, чем в местном архиве (OFFSITE_KEEP шире RESTIC_KEEP):
# снимок, удалённый из бакета, но живой в местном архиве, restic copy отправит заново.
# У бакета включено версионирование: удалённое restic'ом остаётся старой версией объекта,
# такие версии убирает правило жизненного цикла бакета.
#
#   backup-offsite.sh             отправить новые снимки, удалить старые, проверить архив в бакете
#   backup-offsite.sh snapshots   снимки в бакете
#
# Настройки — /etc/april-mirror/offsite.env (600), образец — offsite.env.example.
# Местный архив — RESTIC_REPOSITORY и RESTIC_PASSWORD_FILE из окружения (их выставляет mirror.sh)
# или OFFSITE_FROM_REPOSITORY / OFFSITE_FROM_PASSWORD_FILE в offsite.env.
# Итог одной фразой — последней строкой вывода и в файл OFFSITE_SUMMARY_FILE, если задан
# (оттуда его берёт mirror.sh в сообщение Telegram).
set -Eeuo pipefail

SUMMARY="${OFFSITE_SUMMARY_FILE:-}"
[ -z "$SUMMARY" ] || rm -f "$SUMMARY"
say() { echo "$1"; [ -z "$SUMMARY" ] || echo "$1" > "$SUMMARY"; }

ENV_FILE="${BACKUP_OFFSITE_ENV:-/etc/april-mirror/offsite.env}"
[ -f "$ENV_FILE" ] || { say "нет $ENV_FILE — копия вне серверов не настроена"; exit 3; }
FROM_REPO="${RESTIC_REPOSITORY:-}" FROM_PASS="${RESTIC_PASSWORD_FILE:-}"
# shellcheck disable=SC1090
set -a; source "$ENV_FILE"; set +a
FROM_REPO="${OFFSITE_FROM_REPOSITORY:-$FROM_REPO}"
FROM_PASS="${OFFSITE_FROM_PASSWORD_FILE:-$FROM_PASS}"
: "${OFFSITE_REPOSITORY:?}" "${OFFSITE_PASSWORD_FILE:?}" "${AWS_ACCESS_KEY_ID:?}" "${AWS_SECRET_ACCESS_KEY:?}"
: "${FROM_REPO:?нет местного архива (RESTIC_REPOSITORY)}" "${FROM_PASS:?нет пароля местного архива (RESTIC_PASSWORD_FILE)}"
KEEP="${OFFSITE_KEEP:---keep-daily 7 --keep-weekly 4 --keep-monthly 12}"
# У службы systemd нет HOME — без явного каталога restic работает без кэша и каждый раз качает индексы.
export RESTIC_CACHE_DIR="${RESTIC_CACHE_DIR:-/var/cache/restic}"

STEP="?"
trap 'say "ошибка на шаге «${STEP}»"' ERR

# restic против архива в бакете; местный архив — только источником для copy и init.
off() { RESTIC_REPOSITORY="$OFFSITE_REPOSITORY" RESTIC_PASSWORD_FILE="$OFFSITE_PASSWORD_FILE" restic "$@"; }
FROM=(--from-repo "$FROM_REPO" --from-password-file "$FROM_PASS")

snapshot_count() { off snapshots --json | { grep -o '"short_id"' || true; } | wc -l; }

cmd_send() {
    local started took
    started=$(date +%s)
    # init отказывает, если архив уже есть, — сбой сети на cat config архив не испортит.
    STEP="доступ к бакету"
    if ! off cat config >/dev/null 2>&1; then
        STEP="создание архива в бакете"; off init --copy-chunker-params "${FROM[@]}"
    fi
    STEP="отправка снимков"; off copy "${FROM[@]}"
    # shellcheck disable=SC2086
    STEP="удаление старых";  off forget --prune $KEEP
    STEP="проверка архива";  off check
    took=$(( $(date +%s) - started ))
    STEP="подсчёт снимков"; local count; count=$(snapshot_count)
    say "в бакете ${count} снимков, ${took} с"
}

case "${1:-send}" in
    send) cmd_send ;;
    snapshots) off snapshots ;;
    *) sed -n '2,21p' "$0"; exit 2 ;;
esac
