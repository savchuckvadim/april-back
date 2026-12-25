#!/usr/bin/env bash
# Остановить идущий прогон: k6 подведёт итог по тому, что успел, load-test.sh его запишет.
set -euo pipefail

# Прогон мог только начаться, и контейнер ещё не поднялся
for _ in 1 2 3 4 5 6; do
    ! docker kill --signal=INT april-load-test >/dev/null 2>&1 || exit 0
    sleep 0.5
done
echo "прогон не идёт" >&2
exit 1
