#!/usr/bin/env bash
# Вход выкладки из GitHub на ЭТОТ узел. Ключ выкладки привязан к этому скрипту в /root/.ssh/authorized_keys:
#   command="/opt/april/back/infra/ha/node/ci-gate.sh",restrict ssh-ed25519 … april-ci-deploy
# Оболочку или свою команду таким ключом не получить — только три действия:
#   ping                          узел называет себя, версию файлов infra и отпечаток compose фронта
#   back  <sha> <приложение …>    infra/ha/node/deploy-back.sh
#   front <sha> <приложение …>    infra/ha/node/deploy-front.sh
# <sha> — полный номер коммита (40 знаков); приложения — имена через пробел или all.
#
# Образы узел берёт из GHCR по номеру коммита, а положить их туда может только сборка репозитория.
# Утёкший ключ поэтому разложит лишь уже собранную версию (в том числе старую): свой код на узел им
# не занести. Файлы infra и настройки фронта выкладка не трогает — их кладут provision.sh и
# front/setup.sh с рабочей машины. ping отдаёт их версии, и выкладка отказывается, если они устарели.
#
# Проверка без узла: infra/ha/node/ci-gate.test.sh
set -euo pipefail
umask 077

# Пути меняются только аргументом --root (для проверки). По ssh аргументов нет: команда клиента
# приходит в SSH_ORIGINAL_COMMAND, переменные окружения клиент задать не может.
ROOT=''
if [ "${1:-}" = --root ]; then ROOT="${2:?после --root нужен каталог}"; fi
HERE="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
INFRA_REF="$ROOT/opt/april/back/infra/.ref"
FRONT_COMPOSE="$ROOT/opt/april/front/docker-compose.prod.yml"
if [ -n "$ROOT" ]; then SCRIPTS="$ROOT/opt/april/back/infra/ha/node"; else SCRIPTS="$HERE"; fi

note() { logger -t april-ci-deploy -- "$*" 2>/dev/null || true; }
refuse() {
    printf 'ОТКАЗ: %s\n' "$*" >&2
    note "отказ: $*"
    exit 64
}

COMMAND="${SSH_ORIGINAL_COMMAND:-}"
unset SSH_ORIGINAL_COMMAND
[ -n "$COMMAND" ] || refuse 'нужна команда: ping, back <sha> <приложения> или front <sha> <приложения>'
[ "${#COMMAND}" -le 400 ] || refuse 'команда длиннее 400 знаков'
# Только строчные латинские буквы, цифры, дефис и пробел: ни кавычек, ни подстановок, ни путей
[[ "$COMMAND" =~ ^[a-z0-9\ -]+$ ]] || refuse 'в команде допустимы только строчные латинские буквы, цифры, дефис и пробел'
read -r -a WORDS <<<"$COMMAND"

answer_ping() {
    local ref='' front=none
    [ ! -s "$INFRA_REF" ] || ref="$(tr -cd '0-9a-f' <"$INFRA_REF" | cut -c1-40)"
    [ "${#ref}" -eq 40 ] || ref=unknown
    [ ! -f "$FRONT_COMPOSE" ] || front="$(sha256sum "$FRONT_COMPOSE" | cut -c1-64)"
    printf 'ok %s infra=%s front=%s\n' "$(hostname)" "$ref" "$front"
}

case "${WORDS[0]}" in
    ping)
        [ "${#WORDS[@]}" -eq 1 ] || refuse 'у ping нет аргументов'
        answer_ping
        ;;
    back | front)
        [ "${#WORDS[@]}" -ge 3 ] || refuse "${WORDS[0]}: нужны номер коммита и приложения"
        SHA="${WORDS[1]}"
        [[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || refuse 'номер коммита — 40 знаков 0-9a-f'
        APPS=("${WORDS[@]:2}")
        [ "${#APPS[@]}" -le 20 ] || refuse 'приложений больше двадцати'
        for app in "${APPS[@]}"; do
            [[ "$app" =~ ^[a-z][a-z0-9-]{0,39}$ ]] || refuse "имя приложения «$app» не подходит"
        done
        SCRIPT="$SCRIPTS/deploy-${WORDS[0]}.sh"
        [ -f "$SCRIPT" ] || refuse "на узле нет $SCRIPT — разложить infra (provision.sh)"
        note "${WORDS[0]} $SHA ${APPS[*]}"
        exec bash "$SCRIPT" "$SHA" "${APPS[@]}"
        ;;
    *)
        refuse "неизвестное действие «${WORDS[0]}»"
        ;;
esac
