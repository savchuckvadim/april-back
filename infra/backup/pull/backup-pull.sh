#!/usr/bin/env bash
# Забирает копию прода в зашифрованный архив restic — для зеркала и любой Linux-машины.
# Прод сам никуда не ходит: копию забирает эта машина своим ключом (backup-export.sh на проде).
# PROD_SSH=local — источник эта же машина (узел кластера, infra/ha/backup): backup-export.sh
# запускается прямо здесь, без SSH и ключа.
#
# В архив кладётся несжатый поток (gunzip): restic сам сжимает и хранит только
# изменившиеся куски, а сжатый gzip каждую ночь был бы целиком новым.
# Cron (раз в ночь):
#   0 4 * * * /opt/april-backup/backup-pull.sh >> /var/log/april-backup.log 2>&1
# Настройки — /etc/april-backup/pull.env (600), шаблон — pull.env.example.
set -euo pipefail

ENV_FILE="${BACKUP_PULL_ENV:-/etc/april-backup/pull.env}"
# shellcheck disable=SC1090
[ -f "$ENV_FILE" ] && { set -a; source "$ENV_FILE"; set +a; }

: "${PROD_SSH:?PROD_SSH не задан (root@<адрес прода> или local)}" \
  "${RESTIC_REPOSITORY:?}" "${RESTIC_PASSWORD_FILE:?}"
[ "$PROD_SSH" = local ] || : "${PROD_SSH_KEY:?}"
EXPORT_SCRIPT="${BACKUP_EXPORT_SCRIPT:-/opt/april-backup/backup-export.sh}"
export RESTIC_REPOSITORY RESTIC_PASSWORD_FILE
HOST_TAG="${BACKUP_HOST_TAG:-$(hostname)}"
KEEP="${RESTIC_KEEP:---keep-daily 7 --keep-weekly 4 --keep-monthly 6}"

ssh_prod() {
    ssh -i "$PROD_SSH_KEY" -o BatchMode=yes -o ConnectTimeout=20 \
        -o StrictHostKeyChecking=accept-new -o ServerAliveInterval=30 "$PROD_SSH" "$1"
}

# С чистым окружением, как по SSH: настройки забирающей стороны (FRONT_DIR и другие) не должны
# подменить настройки выгрузки, а SSH_ORIGINAL_COMMAND — запрошенную часть.
export_here() {
    env -i PATH="$PATH" HOME="${HOME:-/root}" BACKUP_ENV="${BACKUP_ENV:-}" "$EXPORT_SCRIPT" "$1"
}

# Одна часть копии потоком: ping, db, files, config
fetch_part() { if [ "$PROD_SSH" = local ]; then export_here "$1"; else ssh_prod "$1"; fi; }

notify() {
    [ -n "${TELEGRAM_BOT_TOKEN:-}" ] && [ -n "${TELEGRAM_CHAT_ID:-}" ] || return 0
    curl -sS -m 20 -o /dev/null "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage" \
        --data-urlencode "chat_id=${TELEGRAM_CHAT_ID}" --data-urlencode "text=$1" || true
}

on_error() { notify "❌ Бэкап прода (${HOST_TAG}) не удался: шаг «${STEP:-?}». Смотри журнал."; }
trap on_error ERR

started=$(date +%s)
STEP="доступ к проду";   [ "$(fetch_part ping)" = ok ]
STEP="архив restic";     restic cat config >/dev/null 2>&1 || restic init
# pipefail: если дамп оборвётся, restic получит неполный поток, но шаг упадёт и снимок будет помечен ошибкой.
STEP="база";             fetch_part db    | gunzip | restic backup --stdin --stdin-filename mysql.sql --tag db --host "$HOST_TAG"
STEP="файлы";            fetch_part files | gunzip | restic backup --stdin --stdin-filename files.tar --tag files --host "$HOST_TAG"
STEP="настройки";        fetch_part config | restic backup --stdin --stdin-filename config.tar.gz --tag config --host "$HOST_TAG"
STEP="чистка старых";    # shellcheck disable=SC2086
restic forget --prune $KEEP --host "$HOST_TAG"
STEP="проверка архива";  restic check --read-data-subset=2%

size=$(restic stats latest --json --host "$HOST_TAG" 2>/dev/null | grep -o '"total_size":[0-9]*' | head -n1 | cut -d: -f2)
took=$(( $(date +%s) - started ))
echo "$(date '+%F %T') бэкап готов за ${took} с, последний снимок ~$(( ${size:-0} / 1048576 )) МБ"
notify "✅ Бэкап прода (${HOST_TAG}) готов за ${took} с, ~$(( ${size:-0} / 1048576 )) МБ"
