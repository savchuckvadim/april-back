# infra/ha — отказоустойчивая схема April

Три равноправных узла у разных хостеров в одном городе. На каждом узле три Compose-проекта:
`cluster` (MySQL InnoDB Cluster, MySQL Router, Redis, Sentinel), `back`, `front`.
Здесь пока только `cluster` и локальная лаборатория; `back`, `front`, nginx, WireGuard и
`provision.sh` — следующими шагами.

Документы:
- план перехода — https://claude.ai/artifact/SYETXpeiwKUPgAAnZRo84w
- ТЗ схемы (сеть, health, матрица отказов) — https://claude.ai/artifact/BcvMJKiagkf52ehLqLumJV
- репликация с нуля, с разбором настроек — https://claude.ai/artifact/B7BgUsPqqwEUUYeziEBxEU

```
cluster/
  compose.yml                 узел: mysql, mysql-router, redis, sentinel
  mysql/node.cnf              общие настройки узла MySQL
  redis/redis-entrypoint.sh   конфиг Redis при первом запуске
  redis/sentinel-entrypoint.sh
  bootstrap-router.sh         один раз: подключить Router к кластеру
  .env.example
lab/
  compose.yml                 три узла на одном компьютере
  lab.sh                      поднять, сломать, проверить
```

## Локальная лаборатория

Нужен Docker (Docker Desktop на Windows), около 3 ГБ свободной памяти. Наружу публикуется
только Router на `127.0.0.1:16446`.

```bash
infra/ha/lab/lab.sh up               # собрать кластер, подключить Router
infra/ha/lab/lab.sh status
infra/ha/lab/lab.sh test-failover    # убить главный под записью — потерь быть не должно
infra/ha/lab/lab.sh test-partition   # отрезать главный сетью — он должен перестать писать
infra/ha/lab/lab.sh down             # удалить всё вместе с данными
```

Особенности лаборатории:
- узлы MySQL собираются из небольшого образа с `node.cnf` внутри: файл, смонтированный
  с Windows, MySQL видит «доступным всем на запись» и игнорирует;
- если Docker Hub отвечает медленно, базовый образ берётся из `mirror.gcr.io`.

### Замеры 12.12.2026 (Docker Desktop, один компьютер)

Писатель вставляет строку через Router каждые 0,1 с (Redis — ключ через Sentinel); итог сверяется
на всех узлах. «Падение» — `docker kill` (SIGKILL). Внимание: `docker stop`, даже `-t 0`, успевает
передать SIGTERM, и MySQL **корректно выходит из группы** — это плановая остановка, а не авария
(первые прогоны так и были «мягкими»; `lab.sh stop N` оставлен для плановой остановки).

| Сценарий (`lab.sh …`) | Пауза записи | Потеряно подтверждённых | Итог |
|---|---|---|---|
| главный упал (`test-failover`) | 15,4 с | 0 | новый главный выбран сам; вернувшийся догнал группу |
| главный отрезан сетью (`test-partition`), expelTimeout 5 | 34,1 с | 0 | раздвоения нет: отрезанный узел не принял ни одной записи |
| то же, expelTimeout 0 | 15,6 с | 0 | |
| два узла упали (`test-two-down`) | до ручного шага | 0 | выживший не пишет (нет большинства); `forceQuorumUsingPartitionOf` — 55 с, запись пошла через 2 с; упавшие вернулись сами |
| два узла остановлены планово | 0 | 0 | вышли из группы корректно, один оставшийся законно продолжает писать |
| главный Redis упал (`test-redis-failover`) | 6,4 с | 0 | Sentinel сменил главного за ~4 с; вернувшийся старый главный ~9 с считал себя главным, затем стал репликой |
| все узлы остановлены → `lab.sh up` | — | 0 | `rebootClusterFromCompleteOutage` вернул все три (дважды) |

Выводы:
- пауза MySQL — в основном переключение Router и клиента (≈ 10 с), обнаружение падения ≈ 5 с;
  по умолчанию `expelTimeout: 0`, перепроверить на сети между хостерами;
- **запись может сохраниться, хотя клиент получил ошибку** (в разрыве сети: 300 строк при
  299 подтверждённых). Повтор после ошибки в приложениях должен быть безопасным;
- отрезанный или оставшийся без большинства узел сам не знает об этом (`ONLINE`,
  `super_read_only=0` в своей картине мира), но записать ничего не может. Проверка готовности —
  по составу группы (нет `UNREACHABLE`, ONLINE ≥ 2), а не по флагу;
- вернувшийся старый главный Redis несколько секунд считает себя главным. Клиенты туда не пишут,
  потому что спрашивают Sentinel, — подключаться к Redis напрямую по адресу нельзя;
- `forceQuorumUsingPartitionOf` — только когда точно известно, что остальные узлы мертвы:
  иначе получится раздвоение.

## Узел: первый запуск

На каждом из трёх серверов (WireGuard уже настроен, `10.10.0.1–3`):

```bash
docker network create april                   # общая сеть с compose back
cp .env.example .env && chmod 600 .env        # заполнить NODE_ID, WG_IP, пароли
docker compose -p cluster up -d mysql redis sentinel
```

Подготовить каждый узел (создаёт пользователя `clusteradmin`):

```bash
docker compose -p cluster exec mysql mysqlsh --js --uri root@127.0.0.1:3306 \
  -e "dba.configureInstance('root@127.0.0.1:3306', {clusterAdmin: 'clusteradmin', clusterAdminPassword: '<CLUSTER_ADMIN_PASSWORD>', restart: false})"
```

Собрать кластер — один раз, на узле 1. До этого в узел 1 загружается дамп текущей базы.

```bash
docker compose -p cluster exec mysql mysqlsh --js --uri clusteradmin@10.10.0.1:3306 -e "
  var c = dba.createCluster('april', {consistency: 'BEFORE_ON_PRIMARY_FAILOVER',
          expelTimeout: 0, autoRejoinTries: 3, exitStateAction: 'OFFLINE_MODE'});
  c.addInstance('clusteradmin@10.10.0.2:3306', {recoveryMethod: 'clone'});
  c.addInstance('clusteradmin@10.10.0.3:3306', {recoveryMethod: 'clone'});
  print(c.status());"
```

Router — на каждом узле, один раз:

```bash
./bootstrap-router.sh
```

## Перед переездом базы

Group Replication требует первичный ключ у каждой таблицы и только InnoDB.
Проверка 12.12.2026 на копии прода: 117 таблиц, все InnoDB; без первичного ключа одна —
`password_resets` (таблица Laravel). Решить при отключении Laravel: удалить или добавить ключ.
Внешних ключей с CASCADE — 76: в режиме одного главного это работает.
Кодировка всех таблиц — utf8mb4 / utf8mb4_unicode_ci, как в `node.cnf`. Часовой пояс сервера
Selectel не проверен: перед переездом `SELECT @@global.time_zone, @@system_time_zone` и та же
настройка `default_time_zone` в `node.cnf`.

## Регламенты (кратко)

| Ситуация | Что делать |
|---|---|
| Все узлы останавливались разом | `dba.rebootClusterFromCompleteOutage('april')` на любом узле — Shell выберет узел с самыми свежими данными |
| Два узла умерли, запись встала | на выжившем: `dba.getCluster().forceQuorumUsingPartitionOf('clusteradmin@<его адрес>:3306')` |
| Узел вернулся, но не в группе | `dba.getCluster().rejoinInstance('clusteradmin@<адрес>:3306')` |
| Заменить узел | новый сервер → WireGuard → compose cluster → `configureInstance` → `c.removeInstance(старый, {force: true})` → `c.addInstance(новый, {recoveryMethod: 'clone'})` → `bootstrap-router.sh` |
