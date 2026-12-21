# @lib/dadata

Клиент DaData (dadata.ru, suggestions API 4_1): реквизиты организации/ИП по ИНН или ОГРН,
банк по БИК, подсказки организаций по названию. Только сервисы, без контроллеров.
В приложения пока не подключён.

## Ключ

Ключ задаётся в админке: «Настройки приложения» → группа «DaData» → `DADATA_API_KEY`
(`DADATA_SECRET_KEY` нужен только стандартизации; текущие методы клиента его не используют, он читается про запас). Запасной путь — env с теми же именами.
Хранится зашифрованным в `vendor_settings` (миграция не нужна). Нет ключа — `DadataKeyNotConfiguredError`
(«Ключ DaData не настроен»). Бесплатно до 10 000 запросов в сутки, 30 запросов/с с IP.

## Использование

```ts
// imports: [DadataModule]
constructor(private readonly dadata: DadataClient) {}

const orgs = await this.dadata.findPartyByInn('7719402047'); // OrganizationRequisites[]
const ip = await this.dadata.findPartyByInn('784806113663', { type: DADATA_ORG_TYPES.individual });
const bank = await this.dadata.findBankByBic('044525225'); // BankRequisites | null
```

У юрлица может быть несколько записей (головная и филиалы, фильтр — `kpp`). Даты — ISO (`YYYY-MM-DD`).

За редиректами клиент не идёт (`maxRedirects: 0`): ответ 3xx — `DadataRequestError`. Непустой ответ, где не осталось ни одной годной записи, — `DadataBadResponseError` (смена формата), пустой список означает «не найдено».

## Ошибки (`dadata.errors.ts`)

`DadataValidationError` (плохой ИНН/КПП/БИК, запрос не отправлялся), `DadataKeyNotConfiguredError`,
`DadataAuthError` (401/403), `DadataRateLimitError` (429), `DadataRequestError` (прочие HTTP),
`DadataNetworkError` (сеть/таймаут 10 с, поле `timeout`, в `cause` только текст и код исходной ошибки, без заголовков запроса и ключа),
`DadataBadResponseError` (ответ 2xx без массива `suggestions`; отдельные записи без ИНН/типа или БИК молча пропускаются).

ИНН проверяется по формату (10/12 цифр) и контрольной сумме (`isValidInn` из
`@lib/portal-lib/pbx-duplicate/lib/normalize.util`), до запроса. КПП — 9 знаков, 5-й и 6-й могут быть
заглавными латинскими буквами. `count` — целая часть в пределах 1..300 (2.5 даёт 2); не число, NaN и ±Infinity дают 10.

У организации приходит разбор адреса `addressParts` (индекс, регион, район, город, населённый пункт,
улица, дом, корпус, офис/квартира; значения с типом: «д 42», «к 5»); строка `address` остаётся.
У банка — `registrationNumber`.
