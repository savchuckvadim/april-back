#!/usr/bin/env bash
# Проверки скриптов переезда на заглушках: настоящих узлов, docker и ssh не касаются.
#   infra/ha/migrate/tests/run.sh            все
#   infra/ha/migrate/tests/run.sh rollback   один файл из cases/
# Нужны bash и node; работает в Git Bash и на Linux.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
export STUBS="$HERE/stubs" NODE_STEP="$HERE/../node-step.sh"
REAL_SLEEP=$(command -v sleep); export REAL_SLEEP
chmod +x "$STUBS"/make-dump "$STUBS"/*/* 2>/dev/null || true
# Чего нет в Git Bash — подставляем «узлам»; самому migrate.sh не подставляем: без flock он обходится сам
NODE_EXTRA=""
for tool in flock rsync; do command -v "$tool" >/dev/null || NODE_EXTRA="$NODE_EXTRA$STUBS/only-$tool:"; done
export NODE_EXTRA
unset SSH_ORIGINAL_COMMAND MIGRATE_NODE_ROOT MIGRATE_BY
BASE=$(mktemp -d); trap '[ -n "${KEEP:-}" ] && echo "песочница: $BASE" || rm -rf "$BASE"' EXIT
REAL_PATH="$PATH"
export PATH="$STUBS/host:$REAL_PATH"
. "$HERE/lib.sh"

for file in "$HERE"/cases/${1:-*}.sh; do
    CASE=$(basename "$file" .sh)
    printf '\n%s\n' "$CASE"
    . "$file"
done
printf '\nпрошло: %s, не прошло: %s\n' "$PASSED" "${#FAILED_NAMES[@]}"
[ "${#FAILED_NAMES[@]}" = 0 ] || { printf '  %s\n' "${FAILED_NAMES[@]}"; exit 1; }
