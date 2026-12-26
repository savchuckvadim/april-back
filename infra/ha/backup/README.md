# infra/ha/backup — ночная копия из кластера

После переезда старого прода нет, и копию снимает с себя сам узел — тот, где раньше стояло зеркало
(`/opt/april-mirror`, `MIRROR_MODE=backup-only`). Скрипты, архив restic, бакет и ночной таймер — те же,
что и до переезда ([infra/backup](../../backup/README.md), [infra/mirror-host](../../mirror-host/README.md)),
меняется только источник.

Проверено на узле Beget 26.12.2026 во временном архиве, настоящий архив и ночное задание не трогались:
дамп 172 МБ (1,4 ГБ несжатый) за 40 с, пароль базы в списке процессов не виден; полный цикл
`backup-pull.sh` — 153 с; проба восстановления — 65 с, 130 таблиц из 130, строк столько же, сколько
на узле. Оборванный дамп и целый дамп с испорченной командой проба не приняла и назвала причину.
Через `mirror.sh` (сообщения в Telegram, настоящий архив и бакет) не проверено — это шаг «Подготовить узел».

| Часть | Откуда | Как |
|---|---|---|
| `db` | база `online` из MySQL этого узла | `mysqldump --single-transaction` внутри контейнера `cluster-mysql-1` |
| `files` | `/opt/april/back/{keys,storage}` | tar |
| `config` | список `CONFIG_PATHS`: `.env` бэка и фронта, `node.env`, пароли кластера, nginx | tar |

- Узел не `ONLINE` в кластере — копия не снимается: догоняющий узел отдал бы устаревшие данные.
  Проверка идёт до записи в архив, итог — сообщение ❌ в Telegram.
- `DATABASE_URL` в `/opt/april/back/.env` узла указывает на **старую** управляемую базу. При
  `DB_SOURCE=cluster` скрипт его не читает.
- Настройки бэка и фронта лежат в архиве под `back/…` и `front/…`, как и у прежнего прода: по этим путям их
  берут `infra/ha/back/make-env.sh` и `infra/ha/front/setup.sh`. Остальное — полным путём (`opt/april/…`).

## Подготовить узел — до переезда

С рабочей машины: `infra/ha/provision.sh <узел>` и `infra/mirror-host/provision.sh --kit-only <узел>`.
Затем на узле:

```bash
install -d -m 700 /opt/april-backup /etc/april-backup
install -m 700 /opt/april/back/infra/backup/server/backup-export.sh /opt/april-backup/backup-export.sh
install -m 600 /opt/april/back/infra/ha/backup/backup.env.example /etc/april-backup/backup.env
```

Вторую команду повторять после каждой правки `backup-export.sh`. Проверка, в архив ничего не пишет:

```bash
E=/opt/april-backup/backup-export.sh
$E ping                          # ok — узел в строю, пароль базы подошёл
$E db | gunzip | tail -n 1       # -- Dump completed on …
$E config | tar -tzf -           # только имена файлов
$E files | tar -tzf - | tail -n 3
```

## День переезда

1. Последняя копия со старого прода — `mirror fetch`, затем `make-env.sh` и `front/setup.sh`: они берут
   настройки из **последней** копии, а после шага 2 последней станет копия самого узла.
2. Когда приложения уже пишут в кластер, — переключить источник, одна строка в `mirror.env`:

   ```bash
   sed -i 's/^PROD_SSH=.*/PROD_SSH=local/' /etc/april-mirror/mirror.env
   ```
3. Не ждать ночи: `mirror nightly`, затем `mirror verify`. Не в 07:30–08:30 МСК.

`PROD_SSH_KEY` можно не трогать, он больше не читается. Вернуть прежний источник — та же строка со старым
значением. Снимки старого прода остаются в том же архиве и уходят по общему сроку хранения.

## Проба восстановления

`mirror verify` поднимает последнюю копию базы во временной MySQL (контейнер без сети, 1 ядро, 2 ГБ памяти,
данные в `/var/tmp`) и сверяет с базой узла: таблиц столько же, строк — с допуском 5 %, считаются точно.
За собой всё удаляет, итог — в Telegram. Пределы и допуск меняются переменными `VERIFY_*` в `mirror.env`
(список — `infra/backup/pull/pull.env.example`).

Честное расхождение бывает, если после копии прошла миграция с новой таблицей или массовое удаление:
повторить после следующей ночной копии.

Запускать раз в неделю. Служба и таймер:

```ini
# /etc/systemd/system/april-backup-verify.service
[Unit]
Description=April: проба восстановления базы из ночной копии
# если ночной цикл ещё идёт — дождаться его: чистка архива не терпит соседей
After=docker.service april-mirror-nightly.service

[Service]
Type=oneshot
ExecStart=/bin/bash -c '/opt/april-mirror/kit/host/mirror.sh verify >> /var/log/april-mirror.log 2>&1'
TimeoutStartSec=2h
```

```ini
# /etc/systemd/system/april-backup-verify.timer
[Unit]
Description=April: проба восстановления, воскресенье 03:00

[Timer]
# Без Persistent: пропущенный запуск не догонять, иначе он может попасть на утреннюю нагрузку
OnCalendar=Sun *-*-* 03:00:00

[Install]
WantedBy=timers.target
```

```bash
systemctl daemon-reload && systemctl enable --now april-backup-verify.timer
```

## Чего здесь нет

- **Второго узла, снимающего копию.** Откажет этот — новых копий не будет, останутся прежние в бакете.
  Настроить второй узел — следующий шаг.
- **Отката на минуту.** Архив журнала binlog есть только в лаборатории (`lab.sh test-pitr`); здесь
  восстановление — на момент ночной копии.
- **Защиты от взлома самого узла.** Архив и ключ бакета лежат на нём же; остаются старые версии объектов
  в бакете (30 дней).
- **Настроек двух других узлов** (`node.env`, `PEERS`) и ключей WireGuard: они создаются заново —
  [«Новый узел с нуля»](../README.md#новый-узел-с-нуля).
- **Ключа Яндекса для сертификатов** (`/opt/april/nginx/yandex.env` и закрытый ключ рядом): хранится
  у владельца, на новом узле его кладут заново.
- **Отмены неудачного снимка.** Дамп, оборвавшийся на середине, остаётся в архиве последним до следующей
  ночи. Ночной цикл сообщит об ошибке, `mirror verify` такую копию не примет.
