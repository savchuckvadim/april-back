# @lib/april-connect — клиент сервера оплат СБП (april-garant.ru)

Сервер оплат («Сервер 2», april-garant.ru, FastAPI) по счёту выдаёт
постоянную ссылку на оплату через СБП (ЮKassa), а после оплаты присылает нам
вебхук `payment.succeeded`. Эта библиотека — единственное место, которое
ходит к нему; потребители подключают её, а не пишут свои запросы.

## Подключение

```ts
import { AprilConnectModule, PayLinksClient } from '@lib/april-connect';

@Module({ imports: [AprilConnectModule] })
export class SomeModule {}

// в сервисе
const link = await this.payLinks.createPayLink({
    external_id: 'inv-2026-000145', // повтор с тем же id вернёт ту же ссылку
    site_key: 'april', // 'april' | 'kavkaz' | 'ip' (ИП Савчук А.В.)
    invoice_number: 'АПР-145/26',
    amount: 15400,
    customer_email: 'buh@client-company.ru',
    description: 'Информационно-правовое обслуживание ГАРАНТ за декабрь 2026',
    deal_id: '48219', // необязательно
});
link.pay_url; // ссылка для клиента
```

Перед запросом счета проверяются по лимитам схемы сервера (сумма > 0 и ≤ 10 000 000, длины
`external_id` ≤ 128, `invoice_number` ≤ 64, `description` ≤ 255, `deal_id` ≤ 64, формат e-mail,
дубли `external_id` в списке): нарушение — `AprilConnectInvalidItemError` (номер счёта и поле),
в сеть ничего не уходит. Ответ сервера проверяется по форме; плохой — `AprilConnectBadResponseError`.

`createPayLinks(items)` — то же для списка; больше 50 счетов уходит частями
по 50, ссылки возвращаются в порядке счетов.

## Настройки (админка → «Сервер оплат СБП (april-garant.ru)»)

| Ключ | Что |
|---|---|
| `APRIL_CONNECT_PAY_API_KEY` | ключ `X-API-Key` от разработчика сервера оплат, секрет |
| `APRIL_CONNECT_PAY_BASE_URL` | адрес сервера, по умолчанию `https://april-garant.ru`; только `https:` (http допустим для `localhost` / `127.0.0.1`), проверяется и значение из админки, и из env |

Env с теми же именами — запасной путь (локально, приложения без
VendorSettingsModule). Правка в админке действует без перезапуска.

## Ошибки

`april-connect.errors.ts`: ключ не задан, ключ отклонён (401/403), сервер не
принял данные счёта (422, с перечнем полей; мусор в `detail` разбирается устойчиво),
счёт не прошёл проверку до запроса, небезопасный адрес сервера (`AprilConnectInsecureBaseUrlError`),
прочий HTTP, ответ не по контракту, сеть/таймаут (в `cause` только текст и код исходной ошибки, без заголовков и ключа). За редиректами клиент не идёт (`maxRedirects: 0`), ответ 3xx — `AprilConnectRequestError`; строковый `detail` ответов 400/409 сохраняется в ошибке. Пробелы по краям e-mail обрезаются.

### Повторы и терпимый разбор

Сервер идемпотентен по `external_id` (описание `POST /api/pay/links/batch` в `openapi/pay.openapi.json`),
поэтому транспорт повторяет запрос при сетевом сбое, таймауте, HTTP 5xx и 429 (всего 3 попытки,
таймаут попытки 8 с, общий бюджет ~15 с, `Retry-After` не дольше 2 с, паузы ~300 и ~900 мс).
400/401/403/404/422, редиректы и ответ не по контракту повторов не вызывают. Каждый повтор пишет
одну строку warn без ключа и тела; итоговая ошибка того же класса.

Ответ разбирается терпимо: обязательны только `external_id` и `pay_url`. `token` может быть `null`,
`qr_url` неверного типа даёт `null`, неизвестный `status` даёт `'unknown'` (warn один раз на ответ).
Запись без `external_id` или `pay_url` пропускается с warn; `AprilConnectBadResponseError` только если
нет `items` или в непустом списке нет ни одной годной записи.

## Проверка здоровья сервера

`AprilConnectHealthClient.check()` опрашивает параллельно `GET /api/health` (жив и принял ключ,
без БД и ЮKassa) и `GET /api/ready` (настройки магазина, БД, ЮKassa для домена) с тем же
`X-API-Key` и возвращает плоский отчёт `AprilConnectHealthReport`. Метод никогда не бросает:
сбой — `ok: false` и причина по-русски. Ключа нет — запросов нет, `configured: false`.

- Истина — HTTP-код. `/api/ready` отвечает 503 с тем же телом, если упала любая проверка: это
  законный ответ, тело разбирается, повтора нет. 401/403 — «сервер не принял ключ».
- Повторы: до 3 попыток на сеть, таймаут, 5xx и 429. Попытка health до 5 с (всего ~12 с),
  ready до 10 с (всего ~22 с).
- Тело разбирается терпимо (`src/health.response.ts`): `checks` — словарь или список, у проверки
  имя, флаг `ok` (или статус строкой) и пояснение `detail`/`error`/`message` до 200 знаков; без
  поля `checks` проверки ищутся на верхнем уровне. Мусор даёт пустой список.
- В отчёте только хост сервера; ключ, присланный сервером эхом, заменяется на `***`. Вычистка
  (`src/april-connect-redact.ts`) идёт по сырому тексту до любого обреза: и при разборе тела, и в
  транспорте (`detail` ошибок, `msg` и `loc` ответа 422), иначе начало ключа на границе обреза
  ушло бы наружу.

Потребители: кнопка в админке (`POST admin/vendor-settings/april-connect/check`) и крон
конструктора `konstructor-april-connect-health` (раз в день в 09:00 МСК, при сбое — тревога в
Telegram). Типы ответов сервера пока ручные (`src/health.types.ts`): пути уже в выборке
контракта, после `npm run april-connect:contract` сверить разбор со сгенерированными типами.

## Контракт и обновление типов

- `openapi/pay.openapi.json` — копия нужной части схемы сервера
  (`POST /api/pay/links/batch`, вебхук `payment.succeeded`; `GET /api/health` и `GET /api/ready`
  берутся, если описаны в схеме сервера). Полная схема:
  `https://april-garant.ru/openapi.json` — закрыта фильтром по IP (Tailscale
  Exit Node `april-garant-beget`) и Basic Auth, поэтому в сборке не участвует.
- `src/generated/pay-api.generated.ts` — типы из неё, руками не править.
- `src/pay.types.ts` — понятные имена поверх сгенерированного. Расхождение: в схеме
  `PaymentSucceededWebhookPayload.event` необязателен (по умолчанию `payment.succeeded`), а в
  сгенерированном типе обязательный; `PaymentSucceededPayload` сделан по схеме (`event?`).
- `src/pay.contract-check.ts` — сверка констант с контрактом на этапе компиляции, в публичный API не входит.

### Обновить копию контракта командой

```
npm run april-connect:contract            # скачать, записать, перегенерировать типы
npm run april-connect:contract -- --check # только сравнить (код выхода 1, если копия устарела)
```

Скрипт `tools/fetch-contract.ts` берёт `${APRIL_CONNECT_PAY_BASE_URL}/openapi.json`
(только https, по умолчанию `https://april-garant.ru`), оставляет нужную часть
(путь `/api/pay/links/batch`, вебхук `payment.succeeded`, все схемы по `$ref`
рекурсивно, `info`; схемы по алфавиту, чтобы дифф был читаемым), печатает сводку
отличий от прежней копии, пишет `openapi/pay.openapi.json` и запускает
`april-connect:types`. Логика выделения и сравнения — чистые функции в
`tools/contract.ts` с тестами.

Что нужно: сеть Tailscale (выходной узел `april-garant-beget`) и переменные
`APRIL_CONNECT_DOCS_USER` / `APRIL_CONNECT_DOCS_PASSWORD` (Basic Auth документации;
из окружения или из `.env` в корне, значения не печатаются). Адрес берётся из env,
настройки из админки скрипт не читает. Редиректы не выполняются.
Ошибки: 401 — неверный логин или пароль документации; 403 и сеть — документация
доступна только из Tailscale.

Запасной способ: положить свежую нужную часть схемы в `openapi/pay.openapi.json`
руками → `npm run april-connect:types` → `npm run typecheck` покажет все места,
которые надо поправить.

## Пока не сделано

Приём вебхука `payment.succeeded`: тип тела уже есть
(`PaymentSucceededPayload`), контроллер — в приложении-потребителе, когда
решим, куда его принимать (адрес нужно сообщить разработчику сервера оплат).
