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

Виды метрик, когда какую брать, примеры продуктовых метрик и правила меток —
раздел «Свои метрики» выше.

⚠️ Главное правило: **в метки — только значения с малым числом вариантов**
(статус, тип, результат). Никогда не клади в метку id, домен, email — каждый
уникальный набор меток = отдельный временной ряд в памяти.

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
   имя сервиса compose (`back`, `admin`, `kpi-report-sales` …) или `localhost`.

Иначе — `404` с тем же телом, что у несуществующей ручки (`Cannot GET /api/metrics`);
в журнал уходит одна строка warn с причиной (внешний адрес / заголовок прокси
<имя> / Host <значение>) не чаще раза в минуту на пару «адрес + причина».
Общий фильтр ошибок такой 404 не разворачивает в многострочный блок.

### Почему три условия

Приложения публикуются только как `127.0.0.1:PORT:3000`, снаружи ходит nginx на
хосте через docker-proxy, поэтому адрес сокета у приложения — частный адрес
шлюза bridge (172.x), и одной проверки адреса мало. Отсекают заголовки прокси и
Host: nginx шлёт либо `$host` (публичный домен), либо по умолчанию
`$proxy_host` (`127.0.0.1:PORT`) — в обоих случаях в имени есть точки. Prometheus
ходит напрямую по именам сервисов (`back:3000`, `infra/prometheus/prometheus.yml`)
и проходит все три условия.

### Что нужно от nginx

- `proxy_set_header Host $host;` либо директива по умолчанию (`$proxy_host`) —
  в обоих случаях точка в имени; **не** подставлять в Host имя сервиса без точек;
- желательно ставить `X-Forwarded-For` / `X-Real-IP` (вторая линия защиты).

Конфигов nginx в репозитории нет — наличие этих заголовков не подтверждено,
держится на правиле Host. План «nginx внутри compose»: контейнер nginx обязан
ставить `Host $host` (или оставлять публичный домен), иначе защита пропадёт.

Цели с `host.docker.internal:PORT` (закомментированные в prometheus.yml) получат
404 — они только для локальной отладки (используйте имя сервиса).

### Проверка после выкладки

```bash
curl -s -o /dev/null -w '%{http_code}' https://api.kpi-sales.april-app.ru/api/metrics   # 404
```

и в Prometheus (Status → Targets) цели job `apps` — `up`.
