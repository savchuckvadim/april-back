# shellcheck shell=bash
# Общее для migrate.sh (машина, с которой ведут переезд) и node-step.sh (узел).
export LC_ALL=C.UTF-8

now_epoch() { printf '%(%s)T' -1; }

# Время по Москве для человека: <секунды с 1970>. Не через имя пояса: Git Bash его не знает.
msk_time() { TZ=UTC printf '%(%d.%m %H:%M)T' "$(($1 + 10800))"; }

# Отпечаток скриптов: узел отказывается работать, если его скрипты не те, что у запустившей машины.
scripts_version() { # <папка migrate>
    local sum
    sum=$(cd "$1" && cat migrate.sh node-step.sh lib/*.sh node/*.sh steps/*.sh | tr -d '\r' | sha256sum)
    printf '%s' "${sum:0:12}"
}

# Последняя защита журнала: пароли и ключи в нём не должны появляться вовсе, но вывод чужих
# программ (docker, restic) мы не контролируем.
redact() {
    sed -uE -e 's#://[^/@[:space:]]+@#://***@#g' \
        -e 's/([A-Za-z_]*(PASSWORD|PASSWD|SECRET|TOKEN|_KEY|PWD))=[^[:space:]]+/\1=***/g'
}

# Отвечает ли старый прод. Адрес подставляем сами: DNS к этому времени может показывать куда угодно.
# -k: просроченный сертификат не должен выглядеть как «прод молчит».
probe_code() { # <имя> <адрес>
    curl -k -s -o /dev/null -m 10 -w '%{http_code}' --resolve "$1:443:$2" "https://$1/api/health" </dev/null || true
}

# Строки «probe <что> <код ответа>»: сначала контрольный адрес — есть ли отсюда интернет вообще.
probe_old() { # <адреса через запятую> <имена через запятую> <контрольный сайт>
    local address name code
    code=$(curl -s -o /dev/null -m 10 -w '%{http_code}' "https://$3/" </dev/null || true)
    printf 'probe\tcontrol\t%s\n' "${code:-000}"
    for address in ${1//,/ }; do
        for name in ${2//,/ }; do
            { code=$(probe_code "$name" "$address"); printf 'probe\t%s\t%s\n' "$name" "${code:-000}"; } &
        done
    done
    wait
}
