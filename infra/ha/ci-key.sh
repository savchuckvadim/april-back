#!/usr/bin/env bash
# Ключ, которым выкладка из GitHub входит на узлы, и секреты выкладки в репозиториях.
# Запускает владелец с рабочей машины: нужны вход по ssh на узлы и gh с правом на репозитории.
#
#   infra/ha/ci-key.sh check <каталог фронта> <ssh-хост узла 1> <узла 2> <узла 3>   ничего не меняет
#   infra/ha/ci-key.sh apply <каталог фронта> <ssh-хост узла 1> <узла 2> <узла 3>
#
# Ключей два, и они независимы — у каждого свой вход на узле и свой набор репозиториев:
#   check | apply             April: репозитории бэка и фронта, вход node/ci-gate.sh
#   alfa-check | alfa-apply   Alfacentr: его репозиторий (вместо каталога фронта — каталог Alfacentr),
#                             вход node/ci-gate-alfa.sh; ключом Alfacentr приложения April не обновить
#
# apply по порядку:
#   1. создаёт новый ключ ed25519 во временном каталоге — на экран и в репозиторий он не попадает;
#   2. на каждом узле вписывает открытый ключ в /root/.ssh/authorized_keys с привязкой к своему входу:
#      прежняя строка этого ключа заменяется, остальные ключи не трогаются, копия файла остаётся рядом
#      (authorized_keys.before-ci-key);
#   3. проверяет вход новым ключом на каждый узел (ping) — до этого GitHub не трогается;
#   4. кладёт в репозитории секреты HA_DEPLOY_SSH_KEY, HA_NODE<N>_HOST, HA_NODE<N>_HOST_KEY;
#   5. удаляет закрытый ключ с рабочей машины.
# Повторный apply — замена ключа: прежний перестаёт работать сразу.
# Адреса узлов скрипт на экран не выводит. Переменные репозитория HA_DEPLOY и OLD_PROD_DEPLOY он не
# трогает — куда раскладывать, переключают отдельно (README, «Выкладка на узлы»).
set -euo pipefail

MODE="${1:-}"
TARGET=april
case "$MODE" in
    check | apply) ;;
    alfa-check | alfa-apply) TARGET=alfa; MODE="${MODE#alfa-}" ;;
    *) sed -n '2,23p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
[ $# -eq 5 ] || { echo "нужны: $1 <каталог репозитория> и три ssh-хоста узлов по порядку" >&2; exit 1; }
OTHER_DIR="$2"
NODES=("$3" "$4" "$5")
HERE="$(cd "$(dirname "$0")" && pwd)"
if [ "$TARGET" = april ]; then
    GATE=/opt/april/back/infra/ha/node/ci-gate.sh
    MARK=april-ci-deploy
else
    GATE=/opt/april/back/infra/ha/node/ci-gate-alfa.sh
    MARK=alfa-ci-deploy
fi
SECRETS=(HA_DEPLOY_SSH_KEY HA_NODE1_HOST HA_NODE1_HOST_KEY HA_NODE2_HOST HA_NODE2_HOST_KEY HA_NODE3_HOST HA_NODE3_HOST_KEY)

die() { printf 'ОШИБКА: %s\n' "$*" >&2; exit 1; }
on() { local host="$1"; shift; ssh -o BatchMode=yes -o ConnectTimeout=20 "$host" "$@"; }

command -v gh >/dev/null || die 'нет gh (GitHub CLI)'
BACK_REPO="$(cd "$HERE" && gh repo view --json nameWithOwner --jq .nameWithOwner)" || die 'gh не видит репозиторий бэка'
OTHER_REPO="$(cd "$OTHER_DIR" && gh repo view --json nameWithOwner --jq .nameWithOwner)" || die "gh не видит репозиторий в $OTHER_DIR"
[ "$BACK_REPO" != "$OTHER_REPO" ] || die "каталог $OTHER_DIR указывает на репозиторий бэка"
if [ "$TARGET" = april ]; then
    REPOS=("$BACK_REPO" "$OTHER_REPO")
    echo "репозитории: бэк $BACK_REPO, фронт $OTHER_REPO"
else
    REPOS=("$OTHER_REPO")
    echo "репозиторий Alfacentr: $OTHER_REPO"
fi

# ---------- что есть сейчас ----------
ready=yes
EXTRA=''
[ "$TARGET" = april ] || EXTRA="[ -s /var/www/html/alfacentr/.env ] && echo 'Alfacentr на узле разложен' || echo 'НЕТ /var/www/html/alfacentr/.env — сначала разложить Alfacentr (infra/ha/alfa/setup.sh)'"
for i in 0 1 2; do
    host="${NODES[$i]}"
    state="$(on "$host" "
        [ -f $GATE ] && echo 'вход выкладки на узле есть' || echo 'НЕТ $GATE — сначала разложить infra (provision.sh)'
        [ -s /opt/april/back/infra/.ref ] && echo \"версия infra \$(cut -c1-8 /opt/april/back/infra/.ref)\" || echo 'НЕТ отметки версии infra — разложить infra (provision.sh)'
        $EXTRA
        echo \"строк ключа выкладки \$(grep -c ' $MARK\$' /root/.ssh/authorized_keys || true)\"
    " </dev/null | paste -sd';' - | sed 's/;/; /g')" || die "узел $host не отвечает по ssh"
    echo "узел $((i + 1)) ($host): $state"
    case "$state" in *НЕТ*) ready=no ;; esac
done
for repo in "${REPOS[@]}"; do
    have="$(gh secret list --repo "$repo" --json name --jq '[.[].name] | join(" ")')"
    missing=''
    for name in "${SECRETS[@]}"; do case " $have " in *" $name "*) ;; *) missing+=" $name" ;; esac; done
    if [ -n "$missing" ]; then secrets_state="секретов выкладки нет:$missing"; else secrets_state='секреты выкладки все на месте'; fi
    if [ "$TARGET" = april ]; then
        echo "$repo: $secrets_state; переменные: $(gh variable list --repo "$repo" --json name,value --jq '[.[] | select(.name == "HA_DEPLOY" or .name == "OLD_PROD_DEPLOY") | "\(.name)=\(.value)"] | join(" ")' | sed 's/^$/не заданы/')"
    else
        echo "$repo: $secrets_state"
    fi
done
[ "$MODE" = apply ] || exit 0
[ "$ready" = yes ] || die 'узлы не готовы (строки «НЕТ» выше) — ничего не менял'

# ---------- новый ключ ----------
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
ssh-keygen -q -t ed25519 -N '' -C "$MARK" -f "$WORK/key"
LINE="command=\"$GATE\",restrict $(cat "$WORK/key.pub")"

# Выполняется на узле. Строка ключа приходит на вход; прежние ключи пересчитываются до и после:
# не сошлось или новый файл не читается — прежний остаётся как был. @GATE@ и @MARK@ подставляются
# ниже из постоянных этого скрипта: строку другого ключа выкладки узел при этом не трогает.
INSTALL='set -euo pipefail; umask 077
f=/root/.ssh/authorized_keys
IFS= read -r line
case "$line" in "command=\"@GATE@\",restrict ssh-ed25519 "*" @MARK@") ;; *) echo "строка ключа не та — файл не тронут" >&2; exit 1 ;; esac
[ -s "$f" ] || { echo "нет $f" >&2; exit 1; }
before=$(grep -c -v " @MARK@\$" "$f" || true)
tmp=$(mktemp "$f.XXXXXX")
grep -v " @MARK@\$" "$f" > "$tmp" || true
printf "%s\n" "$line" >> "$tmp"
after=$(grep -c -v " @MARK@\$" "$tmp" || true)
if [ "$before" -lt 1 ] || [ "$before" -ne "$after" ] || ! ssh-keygen -l -f "$tmp" >/dev/null 2>&1; then
    rm -f "$tmp"; echo "новый файл ключей не сошёлся с прежним — прежний не тронут" >&2; exit 1
fi
cp -p "$f" "$f.before-ci-key"
chmod 600 "$tmp"; mv "$tmp" "$f"
echo "$(hostname): ключ выкладки вписан, остальных строк $before"'
INSTALL="${INSTALL//@GATE@/$GATE}"
INSTALL="${INSTALL//@MARK@/$MARK}"

for host in "${NODES[@]}"; do
    printf '%s\n' "$LINE" | on "$host" "$INSTALL"
    # Свой вход после правки файла ключей — в новом соединении
    on "$host" true </dev/null || die "после правки ключей на $host вход не прошёл — вернуть /root/.ssh/authorized_keys.before-ci-key с консоли хостера"
done

# ---------- вход новым ключом и секреты ----------
: >"$WORK/known_hosts"
for i in 0 1 2; do
    host="${NODES[$i]}"
    address="$(ssh -G "$host" | awk '$1 == "hostname" { print $2 }')"
    [ -n "$address" ] || die "не узнал адрес узла $host из настроек ssh"
    hostkey="$(on "$host" 'cat /etc/ssh/ssh_host_ed25519_key.pub' </dev/null | awk '{ print $1, $2 }')"
    [[ "$hostkey" == ssh-ed25519\ * ]] || die "узел $host не отдал свой ключ сервера"
    printf '%s\n' "$address" >"$WORK/host$((i + 1))"
    printf '%s %s\n' "$address" "$hostkey" >"$WORK/hostkey$((i + 1))"
    cat "$WORK/hostkey$((i + 1))" >>"$WORK/known_hosts"
    answer="$(ssh -F /dev/null -i "$WORK/key" -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=20 \
        -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$WORK/known_hosts" "root@$address" ping </dev/null)" ||
        die "новым ключом на $host войти не удалось — GitHub не тронут"
    case "$answer" in ok\ *) echo "узел $((i + 1)) ($host): вход новым ключом работает, ${answer#ok }" ;; *) die "узел $host ответил не так: $answer" ;; esac
    # Оболочку ключ давать не должен
    if ssh -F /dev/null -i "$WORK/key" -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=20 \
        -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$WORK/known_hosts" "root@$address" 'id' </dev/null >/dev/null 2>&1; then
        die "ключ выкладки на $host выполнил постороннюю команду — привязка к $(basename "$GATE") не работает, GitHub не тронут"
    fi
done

for repo in "${REPOS[@]}"; do
    gh secret set HA_DEPLOY_SSH_KEY --repo "$repo" <"$WORK/key" >/dev/null
    for n in 1 2 3; do
        # без перевода строки в конце: адрес подставляется в настройки ssh как есть
        tr -d '\n' <"$WORK/host$n" | gh secret set "HA_NODE${n}_HOST" --repo "$repo" >/dev/null
        gh secret set "HA_NODE${n}_HOST_KEY" --repo "$repo" <"$WORK/hostkey$n" >/dev/null
    done
    echo "$repo: секреты выкладки записаны (${#SECRETS[@]})"
done
rm -rf "$WORK"
echo 'готово: закрытый ключ с этой машины удалён, он остался только в секретах GitHub'
