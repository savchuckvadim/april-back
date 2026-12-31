#!/usr/bin/env bash
# Общие функции скриптов infra/ha/nginx. Подключается через «. lib.sh», сам ничего не делает.

APRIL_NGINX_DIR="${APRIL_NGINX_DIR:-/opt/april/nginx}"
SITES_DIR="$APRIL_NGINX_DIR/sites.d"        # таблицы *.sites (в репозитории — infra/ha/nginx/sites/)
SPECIAL_DIR="$APRIL_NGINX_DIR/special"      # шаблоны для вида special (в репозитории — infra/ha/nginx/special/)
NODE_ENV="$APRIL_NGINX_DIR/node.env"        # настройки узла: PEERS="адрес адрес"
PROXY_INC="$APRIL_NGINX_DIR/proxy.inc"      # общий набор proxy_* для трафика через группы серверов
PROXY_BASE_INC="$APRIL_NGINX_DIR/proxy-base.inc"  # то же без повторов на соседей (для проверки готовности)
PROXY_FILES_INC="$APRIL_NGINX_DIR/proxy-files.inc"  # для адресов файлов storage: сосед спрашивается и при 404
YANDEX_ENV="$APRIL_NGINX_DIR/yandex.env"
CERT_DIR="$APRIL_NGINX_DIR/certs"
CERT_FULLCHAIN="$CERT_DIR/fullchain.pem"
CERT_KEY="$CERT_DIR/privkey.pem"

log() { printf '\n== %s\n' "$*"; }
warn() { printf '!! %s\n' "$*" >&2; }
die() { printf 'ОШИБКА: %s\n' "$*" >&2; exit 1; }

require_root() { [ "$(id -u)" -eq 0 ] || die "запускать от root"; }

DOMAIN_RE='^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
KINDS="api, api-all, front, special, upstream"

# Читает все таблицы $SITES_DIR/*.sites (по алфавиту) и проверяет их.
# Заполняет параллельные массивы по сайтам (не upstream):
#   S_NAME, S_KIND, S_TARGET (порт или файл шаблона), S_BODY, S_TIMEOUT, S_WS (1/0), S_ALIAS (через пробел);
# UP_PORTS — порты, для которых нужна группа серверов (без повторов);
# CERT_NAMES — все имена для сертификата (имена и alias=).
# При любой ошибке — сообщение «файл:строка: …» и выход: лучше не применить ничего, чем половину.
load_sites() {
    [ -d "$SITES_DIR" ] || die "нет каталога $SITES_DIR — таблицы лежат в infra/ha/nginx/sites/, install.sh кладёт их сюда"
    local LC_COLLATE=C
    local files=("$SITES_DIR"/*.sites)
    [ -e "${files[0]}" ] || die "в $SITES_DIR нет ни одного файла *.sites"
    S_NAME=(); S_KIND=(); S_TARGET=(); S_BODY=(); S_TIMEOUT=(); S_WS=(); S_ALIAS=()
    UP_PORTS=(); CERT_NAMES=()
    local seen=" " file base n line where name kind target m v body to ws aliases a p
    local -a f
    for file in "${files[@]}"; do
        base="$(basename "$file")"; n=0
        while IFS= read -r line || [ -n "$line" ]; do
            n=$((n + 1)); line="${line//$'\r'/}"; line="${line%%#*}"
            read -ra f <<<"$line" || true
            [ "${#f[@]}" -gt 0 ] || continue
            where="$base:$n"
            [ "${#f[@]}" -ge 3 ] || die "$where: нужны три колонки «имя вид порт-или-файл [пометки]»"
            name="${f[0]}"; kind="${f[1]}"; target="${f[2]}"
            case "$kind" in
                api | api-all | front | special | upstream) ;;
                *) die "$where: неизвестный вид «$kind» (бывает: $KINDS)" ;;
            esac

            if [ "$kind" = upstream ]; then
                [ "$name" = "-" ] || die "$where: у вида upstream в колонке имени ставится «-», а не «$name»"
            else
                [ "$name" != "-" ] || die "$where: «-» в колонке имени бывает только у вида upstream"
                [[ "$name" =~ $DOMAIN_RE ]] \
                    || die "$where: «$name» не похоже на домен (маленькие буквы, без «*» и без http://)"
                case "$seen" in *" $name "*) die "$where: имя $name уже есть в таблицах выше" ;; esac
                seen="$seen$name "
            fi

            if [ "$kind" = special ]; then
                [[ "$target" =~ ^[A-Za-z0-9._-]+$ ]] || die "$where: «$target» не похоже на имя файла шаблона"
                [ -f "$SPECIAL_DIR/$target" ] || die "$where: нет файла шаблона $SPECIAL_DIR/$target"
            else
                [[ "$target" =~ ^[0-9]+$ ]] && [ "$((10#$target))" -ge 1 ] && [ "$((10#$target))" -le 65535 ] \
                    || die "$where: порт «$target» должен быть числом 1–65535"
                target=$((10#$target))
            fi

            body="50m"; to="120s"; ws=0; aliases=""
            for m in "${f[@]:3}"; do
                if [ "$kind" = upstream ]; then die "$where: у вида upstream пометок не бывает («$m»)"; fi
                case "$m" in
                    body=*)
                        v="${m#body=}"
                        [[ "$v" =~ ^[0-9]+[kKmMgG]?$ ]] || die "$where: размер «$v» в body= — число с k, m или g, например 50m"
                        body="$v" ;;
                    timeout=*)
                        [ "$kind" != special ] || die "$where: timeout= не применим к special — таймауты в шаблоне"
                        v="${m#timeout=}"
                        [[ "$v" =~ ^[0-9]+s$ ]] || die "$where: «$v» в timeout= — секунды вида 120s"
                        to="$v" ;;
                    ws-long)
                        [ "$kind" != special ] || die "$where: ws-long не применим к special — WebSocket в шаблоне"
                        ws=1 ;;
                    alias=*)
                        v="${m#alias=}"
                        [[ "$v" =~ $DOMAIN_RE ]] || die "$where: alias «$v» не похож на домен"
                        case "$seen" in *" $v "*) die "$where: имя $v уже есть в таблицах" ;; esac
                        seen="$seen$v "
                        aliases="${aliases:+$aliases }$v" ;;
                    guest)
                        # nginx строку не различает; пометку читает проверка сайтов переезда (migrate/node/web.sh)
                        [ "$kind" != special ] || die "$where: guest не применим к special — у шаблона нет одного порта, по которому видно, запущено ли приложение" ;;
                    *) die "$where: неизвестная пометка «$m» (бывает: body=<размер>, timeout=<N>s, ws-long, alias=<имя>, guest)" ;;
                esac
            done

            if [ "$kind" = upstream ]; then
                add_port "$target"
                continue
            fi
            [ "$kind" = special ] || add_port "$target"
            S_NAME+=("$name"); S_KIND+=("$kind"); S_TARGET+=("$target"); S_BODY+=("$body")
            S_TIMEOUT+=("$to"); S_WS+=("$ws"); S_ALIAS+=("$aliases")
            CERT_NAMES+=("$name")
            for a in $aliases; do CERT_NAMES+=("$a"); done
        done < "$file"
    done
    [ "${#S_NAME[@]}" -gt 0 ] || die "в таблицах $SITES_DIR нет ни одного сайта"

    # Шаблон special может ссылаться только на группы, объявленные строкой «-  upstream  <порт>»
    local i tmpl
    for i in "${!S_NAME[@]}"; do
        [ "${S_KIND[$i]}" = special ] || continue
        tmpl="$SPECIAL_DIR/${S_TARGET[$i]}"
        while IFS= read -r p; do
            p="${p#april_p}"
            in_ports "$p" || die "шаблон ${S_TARGET[$i]} (сайт ${S_NAME[$i]}) ссылается на группу april_p$p — добавьте строку «-  upstream  $p»"
        done < <(grep -o 'april_p[0-9]*' "$tmpl" | sort -u)
    done
}

add_port() { in_ports "$1" || UP_PORTS+=("$1"); }
in_ports() { local p; for p in ${UP_PORTS[@]+"${UP_PORTS[@]}"}; do [ "$p" = "$1" ] && return 0; done; return 1; }

# Читает PEERS из node.env: адреса соседей по закрытой сети. Заполняет массив PEER_LIST.
# Нет файла или PEERS пуст — соседей нет: это не ошибка, но предупреждаем.
load_peers() {
    PEER_LIST=()
    local peers="" p o
    if [ -f "$NODE_ENV" ]; then
        peers="$(PEERS=""; . "$NODE_ENV"; printf '%s' "${PEERS:-}")"
    fi
    for p in $peers; do
        [[ "$p" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] || die "$NODE_ENV: PEERS — «$p» не похоже на адрес IPv4"
        for o in ${p//./ }; do [ "$((10#$o))" -le 255 ] || die "$NODE_ENV: PEERS — «$p» не адрес IPv4 (число больше 255)"; done
        PEER_LIST+=("$p")
    done
    if [ "${#PEER_LIST[@]}" -eq 0 ]; then
        warn "PEERS не задан (файл $NODE_ENV) — запасных соседей нет: пока приложение на этом узле перезапускается, клиенты увидят ошибку"
    fi
}

cert_ready() { [ -s "$CERT_FULLCHAIN" ] && [ -s "$CERT_KEY" ]; }
