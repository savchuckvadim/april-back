# @lib/metrics — метрики приложений (Prometheus)

Общая библиотека метрик для всех приложений `apps/*`. Одна строка в корневом
модуле — и приложение отдаёт `GET /api/metrics` в формате Prometheus:
системные метрики Node.js + HTTP-метрики всех запросов (автоматически, через
глобальный интерсептор).

Логи — отдельная система:
[@lib/logger](../logger/README.md) / [docs/LOGGING.md](../../docs/LOGGING.md).

## Подключение

```ts
import { MetricsModule } from '@lib/metrics';

@Module({
    imports: [
        ConfigModule.forRoot({ ... }),
        MetricsModule.forRoot({ appName: '<app>' }), // метка app на всех метриках
        ...
    ],
})
```

Все 12 приложений уже подключены. Больше ничего не требуется — интерсептор
регистрируется глобально сам (APP_INTERCEPTOR).

## Что даёт из коробки

| Метрика | Метки | Что показывает |
|---|---|---|
| `http_requests_total` | `method, route, status` (+`app, env`) | счётчик всех HTTP-запросов |
| `http_requests_errors_total` | `method, route` | счётчик запросов, завершившихся исключением |
| `http_request_duration_seconds` | `method, route` | гистограмма длительности (p50/p95/p99) |
| `http_portal_requests_total` | `domain, status_class` | запросы по порталам клиентов: 2xx / 4xx / 5xx |
| `http_portal_request_duration_seconds` | `domain` | время ответа по порталам |
| `nodejs_*`, `process_*` | | heap, event loop lag, CPU, дескрипторы (defaultMetrics prom-client) |

Особенности:

- **В метку идёт шаблон роута** (`/api/deal/:id`), а не реальный URL — иначе
  каждый id создавал бы новый временной ряд и раздувал память Prometheus
  (кардинальность). Это сделано в [metrics.interceptor.ts](src/metrics.interceptor.ts).
- **`/api/metrics` помечен `@Public()`** (мимо JWT), но читать его можно только
  изнутри docker-сети — см. раздел «Кто может читать» ниже. Сам эндпоинт в
  метриках не учитывается.
- Метки `app`/`env` вешаются на все метрики (defaultLabels) — в Prometheus
  приложения не смешиваются.
- Память процесса не растёт: метрики — это фиксированный набор счётчиков
  в памяти (сотни чисел), не накопление событий.

## Свои метрики в приложении

Регистр prom-client общий, поэтому достаточно провайдера в своём модуле:

```ts
// в providers модуля фичи:
import { makeCounterProvider } from '@willsoto/nestjs-prometheus';

makeCounterProvider({
    name: 'deals_processed_total',
    help: 'Обработанные сделки',
    labelNames: ['result'],   // мало значений! ok|failed, НЕ dealId
}),
```

```ts
// в сервисе:
import { InjectMetric } from '@willsoto/nestjs-prometheus';
import { Counter } from 'prom-client';

constructor(
    @InjectMetric('deals_processed_total')
    private readonly dealsProcessed: Counter<string>,
) {}

this.dealsProcessed.labels('ok').inc();
```

⚠️ Главное правило: **в метки — только значения с малым числом вариантов**
(статус, тип, результат). Никогда не клади в метку id, имя, email, адрес
страницы — каждый уникальный набор меток = отдельный временной ряд в памяти.

### Портал в метке — только через ограничитель

- `PortalLabel` (`labels/portal-label.ts`) приводит домен к одному виду
  (регистр, схема, порт) и пропускает первые 30 порталов, остальные — `other`,
  не домен — `unknown`. `admit` — портал подтверждён и занимает место, `peek` —
  ещё нет (задача упала).
- У гистограммы «портал × разрез» нужен второй потолок —
  `capPortalCombination`: каждое сочетание — это десяток рядов.
- Прочие значения не из кода — через `BoundedLabel`.
- Прежде чем добавить метку, посчитай ряды: сочетания × (границы + 3).
  Prometheus хранит 2 ГБ на все приложения.

### Запросы по порталам

`http_portal_requests_total` считает запросы, в которых есть домен портала:
сессия портала, `domain` в теле, строке запроса или пути, `auth.domain` у хуков
Битрикса. Запрос без домена не считается.

Домену из тела верить нельзя, поэтому свою метку получает только портал,
который приложение уже открыло (`PBXService.init` → `knownPortals.admit`), или
домен из проверенной сессии. Остальные — `other`. Дашборд — «Клиенты: запросы и
ошибки по порталам».

### Метрики вне DI

Там, где код создаётся через `new` (расчёты отчётов), — функции на общем
реестре: `getOrCreateCounter/Gauge/Histogram` и `quietly` из
`registry/metric-registry.util.ts`. Библиотеки подключают их по подпути
(`@lib/metrics/registry/…`), чтобы не тянуть контроллер и авторизацию.
**Запись метрики не должна ронять работу** — всегда через `quietly`.

## Замер первой загрузки с фронта

`POST /api/telemetry/first-load` (`first-load/`) принимает от фронта один замер
на открытие страницы: сколько прошло до первых цифр, чем кончилось, какие стадии
пройдены. Ручка открытая и всегда отвечает 204; тело — JSON или тот же JSON в
`text/plain` (`navigator.sendBeacon`). Поля и значения — `first-load.const.ts`,
описание — в Swagger приложения.

- Портал берётся **только из токена сессии** (Bearer); без него — `unknown`.
- Незнакомое значение — `other`, лишние поля отбрасываются, секунды — не больше
  600. Личного (id, имена, адреса страниц) не принимаем и не пишем.
- Частота: 120 замеров в минуту с портала, 30 — с адреса без сессии. Адрес
  берётся из `X-Real-IP` / `X-Forwarded-For` от nginx.

Подключение — `FirstLoadMetricsHttpModule` в корневом модуле приложения, чей
фронт шлёт замеры (`kpi-report-sales`, `konstructor`); только сервис без ручки —
`FirstLoadMetricsModule`.

| Метрика | Метки | Что показывает |
|---|---|---|
| `front_first_load_seconds` | `front, page, domain, tab` | от открытия до первых цифр (только показанные) |
| `front_first_load_stage_seconds` | `front, stage, tab` | от открытия до конца стадии |
| `front_first_load_total` | `front, page, result, delivery, source, tab` | открытия: чем кончились, как и откуда пришли цифры |
| `front_first_load_rejected_total` | `reason` | незаписанные замеры: предел частоты, нечитаемое тело |

`tab` — вкладка во время загрузки: `visible` — перед глазами, `hidden` — хоть миг
в фоне, `none` — старый фронт не прислал. Стадия `scripts-loaded` — файлы
приложения загружены: до неё ждали сеть, после — страницу Битрикса.

Метрики очередей (`queue_*`) — `QueueMetricsModule` в `@lib/queue`; отчёта и
дайджеста (`kpi_*`) — `apps/kpi-report-sales/src/shared/metrics`, ворот
хранилища и дочитки (`kpi_day_store_*`) — `…/src/day-store/metrics`.

## Тесты

```bash
npx jest libs/metrics
```

Покрыто: учёт запросов с шаблоном роута, ограничение кардинальности, 404 без
роута, исключения (HttpException/generic), пропуск `/metrics` и не-HTTP
контекстов, замер длительности.

## Кто может читать /api/metrics

В метках метрик лежат домены клиентских порталов, поэтому ручка закрыта
(`metrics-access.ts`, `MetricsController`). Метрики отдаются, только если
выполнены **все три условия**:

1. адрес **сокета** запроса — loopback или частная сеть (127/8, ::1, 10/8,
   172.16/12, 192.168/16, в т.ч. `::ffff:172.18.0.5`);
2. в запросе нет заголовков прокси (`x-forwarded-for`, `x-real-ip`,
   `forwarded`, `x-forwarded-host`, `x-forwarded-proto`);
3. `Host` — **одна DNS-метка без точек** (порт отбрасывается, регистр не важен):
   имя сервиса compose (`back`, `admin`, `kpi-report-sales` …). `localhost`
   **не** разрешён; порт — число 1–65535 без ведущих нулей (`back:3000` можно,
   `back:0`, `back:065535`, `back:65536` — нет).

Иначе — `404` с тем же телом, что у несуществующей ручки (`Cannot GET /api/metrics`);
в журнал уходит одна строка warn с причиной (внешний адрес / заголовок прокси
<имя> / Host <значение>) не чаще раза в минуту на пару «адрес + причина».
Общий фильтр ошибок такой 404 не разворачивает в многострочный блок.

### Почему три условия

Приложения публикуются только как `127.0.0.1:PORT:3000`, снаружи ходит nginx на
хосте через docker-proxy, поэтому адрес сокета у приложения — частный адрес
шлюза bridge (172.x), и одной проверки адреса мало. Отсекают заголовки прокси и
Host. Если nginx шлёт `$host` (публичный домен) или `$proxy_host` при
`proxy_pass http://127.0.0.1:PORT` — в имени есть точки, 404. Но при
`proxy_pass http://localhost:PORT` или `proxy_pass http://имя_upstream`
`$proxy_host` даёт метку без точек, и тогда держатся ТОЛЬКО заголовки прокси.
Prometheus
ходит напрямую по именам сервисов (`back:3000`, `infra/prometheus/prometheus.yml`)
и проходит все три условия.

### Что нужно от nginx

- **обязательно** ставить `X-Forwarded-For` и `X-Real-IP` (`$remote_addr`) — это
  главная защита; в `proxy_pass` писать IP (`127.0.0.1:PORT`), не `localhost` и
  не имя upstream;
- `$host` и `$http_host` берутся от клиента, если запрос попал на
  `default_server`: клиент может прислать `Host: back`. `default_server` не должен
  проксировать на приложения (`return 444`);
- не подставлять в Host имя сервиса без точек.

Конфигов nginx в репозитории нет — наличие этих заголовков не подтверждено.
До выкладки на проде: `grep -rn 'proxy_pass\|proxy_set_header\|default_server' /etc/nginx`. План «nginx внутри compose»: контейнер nginx обязан
ставить `Host $host` (или оставлять публичный домен), иначе защита пропадёт.

Локальный скрейп (сценарий base, приложения запущены через `nest start`, а
Prometheus — в контейнере): `host.docker.internal:PORT` получит 404 (точки в
Host). Рабочий вариант — псевдоним без точек: у `prometheus` в
`infra/compose/docker-compose.base.yml` есть `extra_hosts: apps-host:host-gateway`,
а в `infra/prometheus/prometheus.yml` раскомментируйте job `apps-local` с целью
`apps-host:PORT` (порт — `defaultPort` из `apps/<app>/src/main.ts`).

### Прочитать вручную / внешним Prometheus

С хоста: `curl -H 'Host: back' http://127.0.0.1:PORT/api/metrics` (сокет — шлюз
172.x, заголовков прокси нет). Цель вида `IP:PORT` у внешнего Prometheus (сервер
мониторинга HA) получит 404 — нужен Host без точек (`relabel`/`params` не
поможет; сервер мониторинга должен быть в docker-сети или ходить через прокси,
ставящий `Host: <имя_сервиса>` без заголовков прокси).

### Проверка после выкладки

1. Каждый публичный API-домен бэка (12 приложений, `api.<short>.april-app.ru`; источник — `server_name` в nginx прода, перед проверкой сверить список командой
   `grep -rhoE 'server_name[^;]+' /etc/nginx/sites-enabled/`, как в `infra/mirror-host/host/mirror.sh`) — ждём `404`:

```bash
for d in back kpi-sales install kpi-service admin event-sales event-service \
         konstructor rq pbx bot cabinet; do
  printf '%s ' "api.$d"
  curl -s -o /dev/null -w '%{http_code}\n' "https://api.$d.april-app.ru/api/metrics"
done
```

2. Сервер nginx по умолчанию (запрос на домен прода с подменённым Host) — ждём
   `404` или не метрики (`default_server` должен отвечать `444`/ошибкой):

```bash
curl -sk https://api.kpi-sales.april-app.ru/api/metrics -H 'Host: back'
curl -s  http://api.kpi-sales.april-app.ru/api/metrics -H 'Host: back'
```

3. Цели job `apps` в Prometheus — `up` (их 12, включая `cabinet`).
   UI Prometheus на проде наружу не опубликован, поэтому читать из контейнера
   (или в Grafana Explore):

```bash
docker exec mono-prometheus wget -qO- 'http://localhost:9090/api/v1/query?query=up{job="apps"}'
```
