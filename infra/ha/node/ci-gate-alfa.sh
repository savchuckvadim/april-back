#!/usr/bin/env bash
# Вход выкладки Alfacentr из GitHub на ЭТОТ узел. У Alfacentr свой ключ, отдельный от ключа April, и привязан
# он к этому скрипту в /root/.ssh/authorized_keys:
#   command="/opt/april/back/infra/ha/node/ci-gate-alfa.sh",restrict ssh-ed25519 … alfa-ci-deploy
# Оболочку или свою команду таким ключом не получить, приложения April им не обновить — только три действия:
#   ping           узел называет себя, версию файлов infra, отпечаток compose Alfacentr, версии образов и роль
#   api   <sha>    infra/ha/node/deploy-alfa.sh api <sha>
#   front <sha>    infra/ha/node/deploy-alfa.sh front <sha>
# <sha> — полный номер коммита Alfacentr (40 знаков), он же тег образа в GHCR.
#
# Образы узел берёт из GHCR по номеру коммита, а положить их туда может только сборка репозитория Alfacentr.
# Утёкший ключ поэтому разложит лишь уже собранную версию: свой код на узел им не занести. Файлы compose
# и настройки выкладка не трогает — их кладёт infra/ha/alfa/setup.sh с рабочей машины. ping отдаёт отпечаток
# compose, и выкладка отказывается, если на узле он не тот, что в коммите.
#
# Намеренно не общий файл с ci-gate.sh: это два независимых входа с разными ключами, правка одного
# не должна менять другой. Проверка без узла: infra/ha/node/ci-gate-alfa.test.sh
set -euo pipefail
umask 077

# Пути меняются только аргументом --root (для проверки). По ssh аргументов нет: команда клиента
# приходит в SSH_ORIGINAL_COMMAND, переменные окружения клиент задать не может.
ROOT=''
if [ "${1:-}" = --root ]; then ROOT="${2:?после --root нужен каталог}"; fi
HERE="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
INFRA_REF="$ROOT/opt/april/back/infra/.ref"
ALFA_HOME="$ROOT/var/www/html/alfacentr"
if [ -n "$ROOT" ]; then SCRIPTS="$ROOT/opt/april/back/infra/ha/node"; else SCRIPTS="$HERE"; fi

note() { logger -t alfa-ci-deploy -- "$*" 2>/dev/null || true; }
refuse() {
    printf 'ОТКАЗ: %s\n' "$*" >&2
    note "отказ: $*"
    exit 64
}

COMMAND="${SSH_ORIGINAL_COMMAND:-}"
unset SSH_ORIGINAL_COMMAND
[ -n "$COMMAND" ] || refuse 'нужна команда: ping, api <sha> или front <sha>'
[ "${#COMMAND}" -le 100 ] || refuse 'команда длиннее 100 знаков'
# Только строчные латинские буквы, цифры и пробел: ни кавычек, ни подстановок, ни путей, ни ключей
[[ "$COMMAND" =~ ^[a-z0-9\ ]+$ ]] || refuse 'в команде допустимы только строчные латинские буквы, цифры и пробел'
read -r -a WORDS <<<"$COMMAND"

# Значение из корневого .env Alfacentr; годится только то, что похоже на ожидаемое, иначе — запасное слово
env_value() { # <имя> <шаблон> <запасное слово>
    local value=''
    [ ! -f "$ALFA_HOME/.env" ] || value="$(sed -n "s/^$1=//p" "$ALFA_HOME/.env" | tail -n 1 | tr -d '\r')"
    if [[ "$value" =~ $2 ]]; then printf '%s' "$value"; else printf '%s' "$3"; fi
}

answer_ping() {
    local ref='' compose=none
    [ ! -s "$INFRA_REF" ] || ref="$(tr -cd '0-9a-f' <"$INFRA_REF" | cut -c1-40)"
    [ "${#ref}" -eq 40 ] || ref=unknown
    if [ -f "$ALFA_HOME/docker-compose.yml" ] && [ -f "$ALFA_HOME/docker-compose.ha.yml" ]; then
        compose="$(cat "$ALFA_HOME/docker-compose.yml" "$ALFA_HOME/docker-compose.ha.yml" | sha256sum | cut -c1-64)"
    fi
    printf 'ok %s infra=%s compose=%s api=%s front=%s role=%s\n' "$(hostname)" "$ref" "$compose" \
        "$(env_value API_TAG '^[0-9a-f]{40}$' none)" "$(env_value FRONT_TAG '^[0-9a-f]{40}$' none)" \
        "$(env_value APP_ROLE '^(active|standby)$' unknown)"
}

case "${WORDS[0]}" in
    ping)
        [ "${#WORDS[@]}" -eq 1 ] || refuse 'у ping нет аргументов'
        answer_ping
        ;;
    api | front)
        [ "${#WORDS[@]}" -eq 2 ] || refuse "${WORDS[0]}: нужен один аргумент — номер коммита"
        SHA="${WORDS[1]}"
        [[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || refuse 'номер коммита — 40 знаков 0-9a-f'
        SCRIPT="$SCRIPTS/deploy-alfa.sh"
        [ -f "$SCRIPT" ] || refuse "на узле нет $SCRIPT — разложить infra (provision.sh)"
        note "${WORDS[0]} $SHA"
        exec bash "$SCRIPT" "${WORDS[0]}" "$SHA"
        ;;
    *)
        refuse "неизвестное действие «${WORDS[0]}»"
        ;;
esac
