#!/usr/bin/env bash
# Создать маскировку запасного туннеля: порт и параметры AmneziaWG. Один раз — на всех серверах она одинаковая.
# Уже есть — не трогает. Новая: удалить /etc/april-tunnel/spare.env и повторить tunnel.sh install.
set -euo pipefail
FILE=/etc/april-tunnel/spare.env
[ ! -s "$FILE" ] || { echo "маскировка уже есть: $FILE"; exit 0; }
between() { shuf --random-source=/dev/urandom -n 1 -i "$1-$2"; }
umask 077
install -d -m 700 /etc/april-tunnel
{
    echo "PORT=$(between 20000 48000)"
    # Мусорные пакеты перед рукопожатием: сколько и какого размера
    echo "AWG_Jc=$(between 4 8)"
    echo "AWG_Jmin=$(between 50 90)"
    echo "AWG_Jmax=$(between 600 1000)"
    # Добавка к пакетам: рукопожатие, ответ, cookie, данные. Не меньше 12 — иначе не работает защита заголовков;
    # диапазоны такие, чтобы виды пакетов не совпали по длине
    echo "AWG_S1=$(between 20 60)"
    echo "AWG_S2=$(between 20 60)"
    echo "AWG_S3=$(between 14 44)"
    echo "AWG_S4=16"
    # Вместо постоянных 1, 2, 3, 4 в начале пакета
    echo "AWG_H1=$(between 100000000 900000000)"
    echo "AWG_H2=$(between 1000000000 1900000000)"
    echo "AWG_H3=$(between 2000000000 2900000000)"
    echo "AWG_H4=$(between 3000000000 4200000000)"
    echo "AWG_HeaderProtectionKey=$(/opt/april/awg/awg genkey)"
} >"$FILE.new"
mv "$FILE.new" "$FILE"
echo "маскировка создана: $FILE"
