# Доступ к записи шаблонов

Запись шаблонов закрыта входом: чьим — зависит от того, кто шаблон правит. Чтение Word и счетов открыто, его зовут фрейм
и старая версия конструктора.

| Шаблоны | Кто правит | Пометка | Сейчас |
| --- | --- | --- | --- |
| договоры (`contract-templates`), отчёты о поставке (`supply-report-templates`), PDF-шаблоны КП (`offer-templates`, `offer-template-*`) | админка | `@SuperUserOnly()` на контроллере, чтение тоже закрыто | без входа 401 |
| Word (`word-templates`, `word-templates-tags`), счета (`invoice-templates`), выбор сотрудника (`user-selected-templates`) | сотрудники в конструкторе, админка, старая версия конструктора | `@TemplateEditorProtected()` на каждой пишущей ручке | режим `PORTAL_SESSION_GUARD_MODE` |

- `@SuperUserOnly()` подчиняется общему выключателю `AUTH_ENABLED`, как публичные ссылки.
- `@TemplateEditorProtected()` принимает сессию портала (её шлёт новый конструктор) и вход админки. В режиме `report`
  запрос без токена проходит и оставляет в журнале строку `portal-session (report): missing_token — PUT /api/word-templates/…`.
- Старая версия конструктора токен не шлёт и правит шаблоны до своего отключения. После него: дождаться, пока такие
  строки исчезнут из журнала, и поставить `PORTAL_SESSION_GUARD_MODE=enforce`. Режим общий с остальными ручками фрейма.
- `GET word-templates/:id/archive` и `/unarchive` меняют данные (их зовёт старая версия), поэтому помечены вместе с пишущими.
- Осталось сделать до `enforce`: сверку портала. Сейчас годится сессия любого портала, чей шаблон правят, не проверяется.

Новую пишущую ручку без пометки ловит `src/__tests__/template-write-access.spec.ts`.

## Поставщики и счётчики номеров

Ручки живут в `libs/portal-lib/konstructor`, конструктор их только подключает. Админка правит те же данные через свои
приложения (`admin`, `pbx-install`), там вход стоит на всём приложении.

| Ручки | Кто зовёт | Доступ |
| --- | --- | --- |
| `POST provider`, `PATCH provider/rq/:id`, `DELETE provider/:id` | никто из фронтов | `@SuperUserOnly()`: без входа 401 |
| `document-counter/admin/*`, `PUT document-counter/current/…` | админка (через `pbx-install`) | `@SuperUserOnly()`: без входа 401 |
| `GET document-counter/next/…` | конструктор и его старая версия; выдаёт номер, то есть меняет счётчик | сессия портала или админка, режим `PORTAL_SESSION_GUARD_MODE` |
| `GET provider/…`, `GET document-counter/peek/…`, `preview/…` | конструктор | чтение, открыто |

Полный список с доступом каждой ручки: `src/__tests__/provider-counter-access.spec.ts`.
