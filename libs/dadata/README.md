# @lib/dadata

Клиент DaData (dadata.ru, suggestions API 4_1): реквизиты организации/ИП по ИНН или ОГРН,
банк по БИК, подсказки организаций по названию. Только сервисы, без контроллеров.
В приложения пока не подключён.

## Ключ

Ключ задаётся в админке: «Настройки приложения» → группа «DaData» → `DADATA_API_KEY`
(`DADATA_SECRET_KEY` нужен только стандартизации, поиску не нужен). Запасной путь — env с теми же именами.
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

## Ошибки (`dadata.errors.ts`)

`DadataValidationError` (плохой ИНН/БИК, запрос не отправлялся), `DadataKeyNotConfiguredError`,
`DadataAuthError` (401/403), `DadataRateLimitError` (429), `DadataRequestError` (прочие HTTP),
`DadataNetworkError` (сеть/таймаут 10 с, поле `timeout`).

ИНН проверяется по формату (10/12 цифр), контрольная сумма не проверяется: готовых утилит ИНН
в `libs/portal-lib/pbx/inn` нет.
