# @lib/vendor-settings — контракт и реестр настроек вендора

Лист-библиотека без Nest-модуля (как `@lib/ai-presets`): токен DI
`VENDOR_SETTINGS_READER`, интерфейс `VendorSettingsReader` и реестр
`VENDOR_SETTINGS` — какие настройки уровня April можно задать в админке,
их русские названия, описания, инструкции «где взять» и проверки.

Ключ настройки = имя переменной окружения, которую она перекрывает:
значение из админки (таблица `vendor_settings`) важнее env, пусто — действует
env. Секреты хранятся зашифрованными и наружу отдаются маской.

| Группа | Ключи |
|---|---|
| Исходящий прокси за рубеж | `EGRESS_PROXY_URL`, `EGRESS_PROXY_TOKEN` (секрет), `EGRESS_PROXY_HOSTS` |
| Ключи AI-сервисов приложения | `GROQ_API_KEY`, `CLOUDRU_API_KEY` (секреты), `CLOUDRU_MODEL` (модель Cloud.ru запасного поставщика; по умолчанию — `CLOUDRU_DEFAULT_MODEL` из `@lib/ai-presets`) |
| Модуль поддержки | `ANTHROPIC_API_KEY` (секрет; подключение модуля — следующий шаг) |
| Конструктор КП: цены | `KONSTRUKTOR_RABS_VAT_COEFFICIENT` — множитель НДС рабса региона, по умолчанию 1.22; читает `RabsVatService` из `@lib/garant` |
| DaData: реквизиты | `DADATA_API_KEY`, `DADATA_SECRET_KEY` (секреты; поиск организации по ИНН/ОГРН и банка по БИК, читает `@lib/dadata`; имена ключей экспортируются как `DADATA_API_KEY_KEY`, `DADATA_SECRET_KEY_KEY`) |
| Сервер оплат СБП | `APRIL_CONNECT_PAY_API_KEY` (секрет), `APRIL_CONNECT_PAY_BASE_URL` (по умолчанию `https://april-garant.ru`; допустим только `https:`, для `localhost` / `127.0.0.1` — и `http:`; проверка `validateHttpsUrl`, читает `@lib/april-connect`) |
| Почта | `MAIL_HOST`, `MAIL_PORT`, `MAIL_LOGIN`, `MAIL_PASSWORD` (секрет), `SMTP_FROM` (пусто — адрес ящика); сохраняются только целиком через `admin/mail-settings` («Настройки → Почта»), общая ручка `PUT admin/vendor-settings/:key` их не принимает; ключи — `MAIL_SETTING_KEYS`, читает `@lib/mail` (`MailSettingsService`). Окружение — запасное |

Реализация читателя (БД + env + кэш в минуту + шифрование) и админ-роуты —
в `libs/portal-lib/store/vendor-settings` (`VendorSettingsModule` глобальный,
`VendorSettingsAdminModule` только в apps/admin). Потребители
(`EgressProxyService`, `LlmEndpointResolverService`, Whisper-сервис, чек-лист
админки) инжектят читатель через `@Optional() @Inject(VENDOR_SETTINGS_READER)`
и без него работают по env, как раньше (`envOnlyReader`).

Добавить настройку = строка в `VENDOR_SETTINGS` (+ чтение её в потребителе);
миграций не нужно.
