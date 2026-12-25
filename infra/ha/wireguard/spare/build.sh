#!/usr/bin/env bash
# Собрать AmneziaWG из официального кода в /opt/april/awg на сервере с Docker (сервер мониторинга).
# Без модуля ядра: обычная программа не ломается от обновлений ядра. Версии закреплены по коммиту.
#   ssh april-panel 'bash -s' < infra/ha/wireguard/spare/build.sh
set -euo pipefail
GO_COMMIT=08fe3d33bbb116be09a6183d02609311b8b0c9e8    # amneziawg-go v3.1.20261116
TOOLS_COMMIT=ee0f0a9aa34ff0a0da4b3433b9512781cfe02843 # amneziawg-tools v3.1.20260812
WORK="${AWG_BUILD_DIR:-/root/awg-build}"
mkdir -p "$WORK" /opt/april/awg
cd "$WORK"
fetch() {
    [ -d "$1" ] || git clone -q "https://github.com/amnezia-vpn/$1.git"
    git -C "$1" fetch -q --tags
    git -C "$1" checkout -q "$2"
}
fetch amneziawg-go "$GO_COMMIT"
fetch amneziawg-tools "$TOOLS_COMMIT"
docker run --rm --cpus 2 -m 1600m -v "$WORK/amneziawg-go:/src" -w /src -e CGO_ENABLED=0 -e GOFLAGS=-buildvcs=false \
    mirror.gcr.io/library/golang:1.25 sh -c 'go mod download && go mod verify && go build -trimpath -ldflags "-s -w" -o out/amneziawg-go .'
docker run --rm --cpus 2 -m 1000m -v "$WORK/amneziawg-tools:/src" -w /src/src \
    mirror.gcr.io/library/alpine:3.21 sh -c 'apk add -q --no-cache build-base linux-headers && make LDFLAGS=-static && mkdir -p ../out && cp wg ../out/awg'
install -m 755 amneziawg-go/out/amneziawg-go amneziawg-tools/out/awg /opt/april/awg/
sha256sum /opt/april/awg/*
