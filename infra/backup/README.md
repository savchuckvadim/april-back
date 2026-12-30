# Бэкап прода

Копию прода **забирает** другая машина — локальный компьютер владельца, зеркало. Прод никуда не ходит и
ключей от хранилищ не знает: взлом прода не даёт доступа к копиям. Каждая забирающая сторона работает
независимо, своим ключом.

Исключение — узел кластера (`infra/ha`): он снимает копию сам с себя, без SSH (`PROD_SSH=local`). Настройки,
переключение и что при этом теряется — в [infra/ha/backup](../ha/backup/README.md); ниже — про прод и SSH.

| Часть | Что | Как |
|---|---|---|
| `db` | дамп MySQL из `DATABASE_URL` прода | `mysqldump --single-transaction` из образа `mysql:8.0`, gzip, потоком |
| `files` | `.env`, `keys/`, `storage/` проекта | tar.gz потоком |

Redis, образы контейнеров и ClickHouse (журналы, метрики) не сохраняются: они пересобираются или
восстанавливаются не полностью.

Скрипт выгрузки умеет отдать и Redis, и журнал приложений, но ночная копия эти части не берёт — они для переезда на три узла
([infra/ha/migrate](../ha/migrate/README.md), раздел «Redis»):

| Часть | Что | Как |
|---|---|---|
| `redis` | всё содержимое Redis (контейнер `REDIS_CONTAINER`, по умолчанию `mono-redis`) | снимок RDB через `redis-cli --rdb`, gzip, потоком |
| `redis-ping` | `ok <ключей> <занято байт>`, если Redis отвечает | одна строка |
| `logs` | журнал приложений из ClickHouse (контейнер `LOGS_CONTAINER`, таблица `LOGS_TABLE`) | `SELECT … FORMAT Native`, gzip, потоком |
| `logs-ping` | `ok <строк> <первый день> <последний день>`, если ClickHouse отвечает | одна строка |

Копии лежат в архиве [restic](https://restic.net): шифрование паролем, без дублей повторяющихся данных,
хранение 7 дневных, 4 недельных и 6 месячных снимков, после каждого прогона — выборочная проверка архива.
Итог прогона — сообщение в Telegram, если заданы `TELEGRAM_*`.

## 1. Прод (один раз)

1. Скрипт выгрузки:
   ```bash
   mkdir -p /opt/april-backup /etc/april-backup
   cp infra/backup/server/backup-export.sh /opt/april-backup/ && chmod 700 /opt/april-backup/backup-export.sh
   printf 'PROD_DIR=/var/www/html/back-mono.april-app\n' > /etc/april-backup/backup.env && chmod 600 /etc/april-backup/backup.env
   docker pull mysql:8.0
   ```
2. Проверка на самом проде (вывод не печатать в терминал):
   ```bash
   /opt/april-backup/backup-export.sh ping
   /opt/april-backup/backup-export.sh db | gunzip | head -c 300
   /opt/april-backup/backup-export.sh files | tar -tzf - | head
   ```
3. Для каждой забирающей стороны — свой ключ в `/root/.ssh/authorized_keys`, только на выгрузку:
   ```
   command="/opt/april-backup/backup-export.sh",no-port-forwarding,no-X11-forwarding,no-agent-forwarding,no-pty ssh-ed25519 AAAA... april-backup-home
   ```
   Этот ключ не открывает консоль сервера: с ним доступны только `db`, `files`, `config`, `ping`, `redis`, `redis-ping`.

## 2. Локальная машина (Windows)

1. Ключ: `ssh-keygen -t ed25519 -f $HOME\.ssh\april_backup_ed25519 -N '""' -C april-backup-home`;
   открытую часть (`.pub`) — на прод по шагу 1.3.
2. [restic](https://github.com/restic/restic/releases) — `restic.exe` в `PATH` или путь в `RESTIC_EXE`.
3. Пароль архива — придумать, записать в менеджер паролей и в файл `RESTIC_PASSWORD_FILE`
   (папка доступна только своему пользователю).
4. Скопировать `infra/backup/pull/` в постоянную папку, `pull.env.example` → `pull.env`, заполнить.
5. Первый прогон руками: `powershell -ExecutionPolicy Bypass -File backup-pull.ps1`, журнал — `backup.log`.
6. Ночная задача: `powershell -ExecutionPolicy Bypass -File register-task.ps1` (04:00; выключенный
   компьютер догонит при включении).

## 3. Зеркало (Linux)

То же, что локально, но `backup-pull.sh`: файлы в `/opt/april-backup/`, настройки в
`/etc/april-backup/pull.env` (600), restic из пакета (`apt install restic`), cron
`0 4 * * * /opt/april-backup/backup-pull.sh >> /var/log/april-backup.log 2>&1`. Свой ключ, свой пароль
архива.

## 4. Восстановление и пробное восстановление (раз в месяц)

```bash
restic snapshots                                       # что есть
restic dump latest --tag db /mysql.sql.gz > mysql.sql.gz
restic dump latest --tag files /files.tar.gz > files.tar.gz
```

Проба на локальном docker, не на проде:

```bash
docker run -d --name restore-check -e MYSQL_ROOT_PASSWORD=check -p 33306:3306 mysql:8.0
gunzip -c mysql.sql.gz | docker exec -i -e MYSQL_PWD=check restore-check mysql -uroot
docker exec -e MYSQL_PWD=check restore-check mysql -uroot -e \
  "SELECT table_schema, COUNT(*) tables, SUM(table_rows) approx_rows FROM information_schema.tables \
   WHERE table_schema NOT IN ('mysql','sys','performance_schema','information_schema') GROUP BY table_schema"
docker rm -f restore-check
```

На Linux то же самое делает `pull/backup-verify.sh` (настройки — те же, что у `backup-pull.sh`).

Числа таблиц и строк сверить с админкой («Журналы» / статистика). Копия, которую ни разу не
восстанавливали, — не копия.

## Что не делать

- Не давать проду доступ к хранилищам копий (push-схема) — смысл схемы в обратном.
- Не класть пароль архива рядом с архивом и в репозиторий.
- Не запускать дамп в 07:30–08:30 МСК — пик нагрузки прода.
