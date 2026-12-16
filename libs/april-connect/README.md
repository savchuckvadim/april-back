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
    site_key: 'april', // 'april' | 'kavkaz'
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

## Контракт и обновление типов

- `openapi/pay.openapi.json` — копия нужной части схемы сервера
  (`POST /api/pay/links/batch` и вебхук `payment.succeeded`). Полная схема:
  `https://april-garant.ru/openapi.json` — закрыта фильтром по IP (Tailscale
  Exit Node `april-garant-beget`) и Basic Auth, поэтому в сборке не участвует.
- `src/generated/pay-api.generated.ts` — типы из неё, руками не править.
- `src/pay.types.ts` — понятные имена поверх сгенерированного. Расхождение: в схеме
  `PaymentSucceededWebhookPayload.event` необязателен (по умолчанию `payment.succeeded`), а в
  сгенерированном типе обязательный; `PaymentSucceededPayload` сделан по схеме (`event?`).
- `src/pay.contract-check.ts` — сверка констант с контрактом на этапе компиляции, в публичный API не входит.

Сервер поменял API → положить свежую нужную часть схемы в
`openapi/pay.openapi.json` → `npm run april-connect:types` → `npm run typecheck`
покажет все места, которые надо поправить.

## Пока не сделано

Приём вебхука `payment.succeeded`: тип тела уже есть
(`PaymentSucceededPayload`), контроллер — в приложении-потребителе, когда
решим, куда его принимать (адрес нужно сообщить разработчику сервера оплат).
